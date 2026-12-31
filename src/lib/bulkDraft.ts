import type { BulkItem, BulkMode } from "../bulk/types";
import { canonicalPair, type LangCode, type LangPair } from "./languages";
import {
  ANSWER_DISPLAY_JOIN,
  expandAcceptedAnswers,
  splitAnswerList,
} from "./forms";
import type { AcceptedAnswer } from "../types";

export const BULK_DRAFT_STORAGE_KEY = "slowka-bulk-import-v1";

export type BulkDraftPhase = "input" | "running" | "review" | "summary";

export type BulkRowEdit = {
  lemma: string;
  /** Joined display of translationAnswers, kept for older drafts and tests. */
  translation: string;
  selected: boolean;
  lemmaAnswers?: AcceptedAnswer[];
  translationAnswers?: AcceptedAnswer[];
};

export type BulkImportDraft = {
  pair: LangPair;
  source: LangCode;
  mode: BulkMode;
  text: string;
  items: BulkItem[];
  edits: Record<string, BulkRowEdit>;
  memoryExhausted: boolean;
  phase: BulkDraftPhase;
  progress: { done: number; total: number } | null;
  summary: { added: number; duplicates: number; incomplete: number } | null;
  updatedAt: string;
};

export class StorageQuotaError extends Error {
  constructor(message = "This browser is out of storage space for saved words and drafts.") {
    super(message);
    this.name = "StorageQuotaError";
  }
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name: unknown }).name) : "";
  const code = "code" in error ? Number((error as { code: unknown }).code) : NaN;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014;
}

function browserStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function draftKey(pair: LangPair): string {
  return `${pair[0]}-${pair[1]}`;
}

function parseAnswers(value: unknown): AcceptedAnswer[] | null {
  if (!Array.isArray(value)) return null;
  const rows: AcceptedAnswer[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const text = (item as { text?: unknown }).text;
    if (typeof text !== "string") continue;
    const context = (item as { context?: unknown }).context;
    rows.push(typeof context === "string" && context.trim() ? { text, context } : { text });
  }
  return rows;
}

export function joinAnswerTexts(answers: AcceptedAnswer[]): string {
  return answers
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join(ANSWER_DISPLAY_JOIN);
}

function answersFromJoinedOrForm(
  typed: string,
  formAnswers: AcceptedAnswer[] | undefined,
  formText: string | undefined,
): AcceptedAnswer[] {
  const trimmed = typed.trim();
  if (formAnswers && formAnswers.length > 0) {
    const joined = joinAnswerTexts(formAnswers);
    if (!trimmed || trimmed === joined || trimmed === (formText ?? "").trim()) {
      return formAnswers.map((item) => ({ ...item }));
    }
  }
  const split = splitAnswerList(trimmed);
  if (split.length > 0) return split;
  return trimmed ? [{ text: trimmed }] : [{ text: "" }];
}

function parseEdit(value: unknown, item: BulkItem | undefined, source: LangCode, target: LangCode): BulkRowEdit | null {
  if (!value || typeof value !== "object") return null;
  const edit = value as Partial<BulkRowEdit>;
  const lemma = typeof edit.lemma === "string" ? edit.lemma : "";
  const translation = typeof edit.translation === "string" ? edit.translation : "";
  const selected = Boolean(edit.selected);
  const lemmaAnswers =
    parseAnswers(edit.lemmaAnswers) ??
    answersFromJoinedOrForm(lemma, item?.forms[source]?.accepted, item?.forms[source]?.text);
  const translationAnswers =
    parseAnswers(edit.translationAnswers) ??
    answersFromJoinedOrForm(
      translation,
      item?.forms[target]?.accepted,
      item?.forms[target]?.text,
    );
  return {
    lemma: lemma || lemmaAnswers[0]?.text || "",
    translation: translation || joinAnswerTexts(translationAnswers),
    selected,
    lemmaAnswers: lemmaAnswers.length > 0 ? lemmaAnswers : [{ text: lemma }],
    translationAnswers: translationAnswers.length > 0 ? translationAnswers : [{ text: translation }],
  };
}

function parseDraft(value: unknown): BulkImportDraft | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<BulkImportDraft>;
  const pair = Array.isArray(record.pair) ? canonicalPair(record.pair[0] as LangCode, record.pair[1] as LangCode) : null;
  if (!pair) return null;
  if (record.source !== pair[0] && record.source !== pair[1]) return null;
  if (record.mode !== "list" && record.mode !== "passage") return null;
  if (typeof record.text !== "string") return null;
  if (!Array.isArray(record.items)) return null;
  const phase =
    record.phase === "input" || record.phase === "running" || record.phase === "review" || record.phase === "summary"
      ? record.phase
      : "input";
  // Finished jobs are not resumed — start a fresh paste next visit.
  if (phase === "summary") return null;
  const items = record.items as BulkItem[];
  const source = record.source;
  const target = pair[0] === source ? pair[1] : pair[0];
  const byKey = new Map(items.map((item) => [item.key, item]));
  const edits: Record<string, BulkRowEdit> = {};
  if (record.edits && typeof record.edits === "object") {
    for (const [key, edit] of Object.entries(record.edits)) {
      const parsed = parseEdit(edit, byKey.get(key), source, target);
      if (parsed) edits[key] = parsed;
    }
  }
  return {
    pair,
    source: record.source,
    mode: record.mode,
    text: record.text,
    items,
    edits,
    memoryExhausted: Boolean(record.memoryExhausted),
    phase: phase === "running" ? "review" : phase,
    progress: null,
    summary: null,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

export function emptyBulkDraft(pair: LangPair, source: LangCode): BulkImportDraft {
  const canonical = canonicalPair(pair[0], pair[1])!;
  const src = source === canonical[0] || source === canonical[1] ? source : canonical[0];
  return {
    pair: canonical,
    source: src,
    mode: "list",
    text: "",
    items: [],
    edits: {},
    memoryExhausted: false,
    phase: "input",
    progress: null,
    summary: null,
    updatedAt: new Date().toISOString(),
  };
}

export function readBulkDraft(
  pair: LangPair,
  storage: Pick<Storage, "getItem"> | null = browserStorage(),
): BulkImportDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(BULK_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const map =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    if (!map) return null;
    const canonical = canonicalPair(pair[0], pair[1]);
    if (!canonical) return null;
    return parseDraft(map[draftKey(canonical)]);
  } catch {
    return null;
  }
}

export function writeBulkDraft(
  draft: BulkImportDraft,
  storage: Pick<Storage, "getItem" | "setItem"> | null = browserStorage(),
): void {
  if (!storage) return;
  const canonical = canonicalPair(draft.pair[0], draft.pair[1]);
  if (!canonical) return;
  let map: Record<string, unknown> = {};
  try {
    const raw = storage.getItem(BULK_DRAFT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        map = { ...(parsed as Record<string, unknown>) };
      }
    }
  } catch {
    map = {};
  }
  const toStore: BulkImportDraft = {
    ...draft,
    pair: canonical,
    progress: null,
    phase: draft.phase === "running" ? "review" : draft.phase,
    updatedAt: new Date().toISOString(),
  };
  map[draftKey(canonical)] = toStore;
  try {
    storage.setItem(BULK_DRAFT_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    if (isQuotaExceededError(error)) throw new StorageQuotaError();
    throw error;
  }
}

export function clearBulkDraft(
  pair: LangPair,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = browserStorage(),
): void {
  if (!storage) return;
  const canonical = canonicalPair(pair[0], pair[1]);
  if (!canonical) return;
  try {
    const raw = storage.getItem(BULK_DRAFT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      storage.removeItem(BULK_DRAFT_STORAGE_KEY);
      return;
    }
    const map = { ...(parsed as Record<string, unknown>) };
    delete map[draftKey(canonical)];
    if (Object.keys(map).length === 0) storage.removeItem(BULK_DRAFT_STORAGE_KEY);
    else storage.setItem(BULK_DRAFT_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    if (isQuotaExceededError(error)) throw new StorageQuotaError();
  }
}

function citationOf(item: BulkItem, lang: LangCode): string {
  return (
    item.forms[lang]?.accepted[0]?.text?.trim() ||
    item.forms[lang]?.text?.trim() ||
    ""
  );
}

export function defaultEditForItem(
  item: BulkItem,
  source: LangCode,
  target: LangCode,
): BulkRowEdit {
  const lemmaAnswers =
    item.forms[source]?.accepted.filter((row) => row.text.trim()).map((row) => ({ ...row })) ?? [];
  const translationAnswers =
    item.forms[target]?.accepted.filter((row) => row.text.trim()).map((row) => ({ ...row })) ?? [];
  const lemma = citationOf(item, source) || item.lemma;
  const translation = joinAnswerTexts(translationAnswers) || item.forms[target]?.text?.trim() || "";
  const selected =
    item.status === "ready" && Boolean(lemma.trim()) && Boolean(translation.trim());
  return {
    lemma,
    translation,
    selected,
    lemmaAnswers: lemmaAnswers.length > 0 ? lemmaAnswers : [{ text: lemma }],
    translationAnswers: translationAnswers.length > 0 ? translationAnswers : [{ text: translation }],
  };
}

export function withTranslationAnswers(edit: BulkRowEdit, answers: AcceptedAnswer[]): BulkRowEdit {
  const translationAnswers = answers.length > 0 ? answers : [{ text: "" }];
  return {
    ...edit,
    translationAnswers,
    translation: joinAnswerTexts(translationAnswers),
  };
}

export function withLemmaAnswers(edit: BulkRowEdit, answers: AcceptedAnswer[]): BulkRowEdit {
  const lemmaAnswers = answers.length > 0 ? answers : [{ text: "" }];
  return {
    ...edit,
    lemmaAnswers,
    lemma: lemmaAnswers[0]?.text?.trim() || edit.lemma,
  };
}

/** Apply a typed translation, splitting comma/semicolon/slash lists into answers. */
export function editTranslationText(edit: BulkRowEdit, translation: string): BulkRowEdit {
  const split = expandAcceptedAnswers([{ text: translation }]);
  return withTranslationAnswers(edit, split.length > 0 ? split : [{ text: translation }]);
}

export function mergeEditsForItems(
  items: BulkItem[],
  source: LangCode,
  target: LangCode,
  previous: Record<string, BulkRowEdit> = {},
): Record<string, BulkRowEdit> {
  const next: Record<string, BulkRowEdit> = {};
  for (const item of items) {
    const prev = previous[item.key];
    next[item.key] = prev
      ? parseEdit(prev, item, source, target) ?? defaultEditForItem(item, source, target)
      : defaultEditForItem(item, source, target);
  }
  return next;
}
