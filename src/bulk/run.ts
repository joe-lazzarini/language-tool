import { lookupWord, type LookupDraft } from "../lib/translate";
import { normalizeAnswer } from "../lib/match";
import { languageByCode } from "../lib/languages";
import { createMemoryGate } from "./memoryGate";
import { buildKnownSet, isKnownSurface } from "./known";
import { previewBulkInput } from "./preview";
import { isShortHiraganaFragment } from "./tokenize";
import { createWikiBatchFetch } from "./wikiBatch";
import type { BulkItem, BulkRunInput, BulkRunResult, BulkToken } from "./types";
import type { LangCode } from "../types";

const LOOKUP_CONCURRENCY = 50;

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === "function") setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

function targetOf(pair: readonly [LangCode, LangCode], source: LangCode): LangCode {
  return pair[0] === source ? pair[1] : pair[0];
}

function itemKey(lemma: string, source: LangCode): string {
  return normalizeAnswer(lemma, source) || lemma;
}

function isFinishedStatus(status: BulkItem["status"]): boolean {
  return status !== "failed";
}

function draftToStatus(
  draft: LookupDraft,
  source: LangCode,
  target: LangCode,
  asName: boolean,
): Pick<BulkItem, "status" | "reason"> {
  if (draft.wikiFailed) return { status: "failed", reason: "network" };
  if (asName) return { status: "check", reason: "name" };
  if (draft.fromMemory) return { status: "check", reason: "mymemory" };

  const hasSource = Boolean(draft.forms[source]?.accepted.some((row) => row.text.trim()));
  const hasTarget = Boolean(draft.forms[target]?.accepted.some((row) => row.text.trim()));

  if (draft.recognized && hasSource && hasTarget) return { status: "ready" };
  if (draft.recognized && hasSource && !hasTarget) return { status: "needs-translation" };
  if (!draft.recognized) return { status: "unrecognized" };
  return { status: "needs-translation" };
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runOne = async () => {
    for (;;) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await worker(items[index]!, index);
      await yieldEventLoop();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => runOne()));
}

/**
 * Translate, lemmatize, and de-duplicate a bulk word list / passage for one pair.
 * Reuses lookupWord with a batched Wiktionary fetch and a MyMemory circuit breaker.
 */
export async function runBulkImport(input: BulkRunInput): Promise<BulkRunResult> {
  const preview = previewBulkInput(input);
  const target = targetOf(input.pair, input.source);
  const known = buildKnownSet(input.deck, input.myWords, input.pair, input.source);
  const locale = languageByCode(input.source).locale;

  const resumed = new Map<string, BulkItem>();
  for (const item of input.resume ?? []) {
    if (isFinishedStatus(item.status)) resumed.set(item.key, item);
  }

  const workTokens: BulkToken[] = [];
  for (const token of preview.tokens) {
    if (isKnownSurface(known, token.text, input.source)) continue;
    workTokens.push(token);
  }

  const baseFetch = input.fetchImpl ?? fetch;
  const wikiFetch = createWikiBatchFetch({ fetchImpl: baseFetch });
  const memory = createMemoryGate({ fetchImpl: baseFetch });

  const combinedFetch = (async (request: RequestInfo | URL, init?: RequestInit) => {
    const nextInit: RequestInit = { ...init, signal: init?.signal ?? input.signal };
    const url = String(request);
    if (url.includes("mymemory.translated.net")) {
      if (memory.isExhausted()) {
        return {
          ok: true,
          json: async () => ({
            responseStatus: 429,
            responseData: { translatedText: "" },
            matches: [],
          }),
        } as Response;
      }
      const parsed = new URL(url);
      const q = parsed.searchParams.get("q") || "";
      const pair = parsed.searchParams.get("langpair") || "";
      const [from, to] = pair.split("|") as [LangCode, LangCode];
      const answers = await memory.fetchMemory(q, from, to, nextInit.signal ?? undefined);
      return {
        ok: true,
        json: async () => ({
          responseStatus: 200,
          responseData: { translatedText: answers[0]?.text ?? "" },
          matches: answers.map((item) => ({ translation: item.text, match: 1 })),
        }),
      } as Response;
    }
    return wikiFetch(request, nextInit);
  }) as typeof fetch;

  const byLemma = new Map<string, BulkItem>();
  const resumedBySurface = new Map<string, BulkItem>();
  for (const item of resumed.values()) {
    const copy = { ...item, surfaces: [...item.surfaces] };
    byLemma.set(item.key, copy);
    for (const surface of item.surfaces) {
      const key = normalizeAnswer(surface, input.source);
      if (key) resumedBySurface.set(key, copy);
    }
  }

  let done = 0;
  const total = workTokens.length;

  const report = (item?: BulkItem) => {
    input.onProgress?.({ done, total, item });
  };

  const lookupOne = async (surface: string): Promise<LookupDraft> =>
    lookupWord(surface, input.source, input.deck, combinedFetch, [input.source, target], {
      strictDiacritics: true,
      skipMemoryOnWikiFail: true,
    });

  try {
    await mapPool(workTokens, LOOKUP_CONCURRENCY, input.signal, async (token) => {
      if (input.signal?.aborted) throw new DOMException("Aborted", "AbortError");

      const dropIfEmptyJa = input.source === "ja" && isShortHiraganaFragment(token.text);
      const surfaceKey = normalizeAnswer(token.text, input.source);
      if (surfaceKey && resumedBySurface.has(surfaceKey)) {
        done += 1;
        report(resumedBySurface.get(surfaceKey));
        return;
      }

      try {
        let draft = await lookupOne(token.text);

        // Non-German mid-sentence capital: if the capital form is missing, try lowercase.
        if (
          token.midSentenceCapital &&
          input.source !== "de" &&
          !draft.recognized &&
          !draft.wikiFailed
        ) {
          const lower = token.text.toLocaleLowerCase(locale);
          if (lower !== token.text) {
            const lowerDraft = await lookupOne(lower);
            if (lowerDraft.recognized || lowerDraft.fromMemory) {
              draft = lowerDraft;
            }
          }
        }

        const lemma =
          draft.lemma?.canonical || draft.forms[input.source]?.accepted[0]?.text || token.text;

        if (isKnownSurface(known, lemma, input.source)) {
          done += 1;
          report();
          return;
        }

        if (dropIfEmptyJa && !draft.recognized && !draft.fromMemory && !draft.wikiFailed) {
          done += 1;
          report();
          return;
        }

        // Proper noun: wiki says so, or capital mid-sentence with no lowercase entry.
        const asName =
          Boolean(draft.properNoun) ||
          Boolean(
            token.midSentenceCapital &&
              input.source !== "de" &&
              !draft.wikiFailed &&
              !draft.recognized,
          );

        const { status, reason } = draftToStatus(draft, input.source, target, asName);

        const key = itemKey(lemma, input.source);
        const existing = byLemma.get(key);
        if (existing && isFinishedStatus(existing.status)) {
          if (!existing.surfaces.includes(token.text)) existing.surfaces.push(token.text);
          done += 1;
          report(existing);
          return;
        }

        const item: BulkItem = {
          key,
          surfaces: existing ? [...new Set([...existing.surfaces, token.text])] : [token.text],
          lemma,
          pos: draft.pos || "word",
          forms: draft.forms,
          status,
          reason,
        };
        byLemma.set(key, item);
        done += 1;
        report(item);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        const key = itemKey(token.text, input.source);
        if (!byLemma.has(key) || !isFinishedStatus(byLemma.get(key)!.status)) {
          const item: BulkItem = {
            key,
            surfaces: [token.text],
            lemma: token.text,
            pos: "word",
            forms: {},
            status: "failed",
            reason: "network",
          };
          byLemma.set(key, item);
          done += 1;
          report(item);
        } else {
          done += 1;
          report();
        }
      }
    });
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  }

  const items = [...byLemma.values()].filter((item) => item.status !== "skipped");
  return { items, memoryExhausted: memory.isExhausted() };
}
