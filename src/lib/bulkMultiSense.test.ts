import { afterEach, describe, expect, it } from "vitest";
import { runBulkImport } from "../bulk/run";
import { resetLemmaIndexCache } from "./lemma";
import { lookupWord } from "./translate";
import { customWordFromLookup } from "./cardFromLookup";
import { commitBulkSelection } from "./bulkCommit";
import { defaultEditForItem, mergeEditsForItems } from "./bulkDraft";
import { isCorrectAnswer } from "./match";
import { toEntry, type CustomWord } from "./customWords";
import { acceptedFor, expectedFor } from "./deck";
import type { LangCode, LangPair } from "./languages";

const PAIR: LangPair = ["en", "pl"];

/** Wiktionary-shaped pages: chłodzić glosses three English senses; prawo has two. */
const PAGES: Record<string, string> = {
  chłodzić: `==Polish==
===Verb===
{{pl-verb|impf}}
# to [[cool]], to [[chill]], to [[refrigerate]]
`,
  prawo: `==Polish==
===Noun===
{{pl-noun|n}}
# [[law]], [[right]]
`,
  cool: `==English==
===Verb===
# to make cooler
====Translations====
{{trans-top|to make cooler}}
* Polish: {{t+|pl|chłodzić}}, {{t|pl|ochładzać}}, {{t|pl|studzić}}
{{trans-bottom}}
`,
  right: `==English==
===Noun===
# a moral or legal entitlement
====Translations====
{{trans-top|entitlement}}
* Polish: {{t+|pl|prawo}}, {{t|pl|racja}}
{{trans-bottom}}
`,
};

function wikiFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname.includes("mymemory")) {
      return {
        ok: true,
        json: async () => ({
          responseStatus: 200,
          responseData: { translatedText: "" },
          matches: [],
        }),
      } as Response;
    }
    if (url.searchParams.get("action") === "query") {
      const titles = (url.searchParams.get("titles") || "").split("|").filter(Boolean);
      const pages = titles.map((title) => {
        const wikitext = PAGES[title];
        if (!wikitext) return { title, missing: true };
        return { title, revisions: [{ slots: { main: { content: wikitext } } }] };
      });
      return { ok: true, json: async () => ({ query: { pages } }) } as Response;
    }
    const page = url.searchParams.get("page") || "";
    const wikitext = PAGES[page];
    if (!wikitext) {
      return { ok: true, json: async () => ({ error: { code: "missingtitle" } }) } as Response;
    }
    return {
      ok: true,
      json: async () => ({ parse: { title: page, wikitext: { "*": wikitext } } }),
    } as Response;
  }) as typeof fetch;
}

function comparable(word: CustomWord) {
  return { pos: word.pos, pair: word.pair, forms: word.forms };
}

async function bulkCard(surface: string, source: LangCode, fetchImpl: typeof fetch, now: string) {
  const result = await runBulkImport({
    text: surface,
    mode: "list",
    source,
    pair: PAIR,
    deck: [],
    myWords: [],
    fetchImpl,
  });
  const item = result.items[0];
  expect(item).toBeTruthy();
  const target = source === "pl" ? "en" : "pl";
  const edits = mergeEditsForItems(result.items, source, target);
  const committed = commitBulkSelection({
    items: result.items,
    edits,
    source,
    pair: PAIR,
    customWords: [],
    now,
  });
  expect(committed.added).toBe(1);
  return { item: item!, edit: edits[item!.key]!, word: committed.words[0]! };
}

describe("bulk import multi-sense cards", () => {
  afterEach(() => resetLemmaIndexCache());

  it("stores chłodzić and prawo like Add a word, in both pair directions", async () => {
    const { loadLemmaIndex } = await import("./lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const fetchImpl = wikiFetch();
    const now = "2026-04-01T00:00:00.000Z";

    const cases: { surface: string; source: LangCode; senses: string[] }[] = [
      { surface: "chłodzić", source: "pl", senses: ["to cool", "to chill", "to refrigerate"] },
      { surface: "prawo", source: "pl", senses: ["law", "right"] },
      { surface: "cool", source: "en", senses: ["chłodzić", "ochładzać", "studzić"] },
      { surface: "right", source: "en", senses: ["prawo", "racja"] },
    ];

    for (const row of cases) {
      const draft = await lookupWord(row.surface, row.source, [], fetchImpl, ["en", "pl"]);
      const single = customWordFromLookup(draft, PAIR, undefined, now);
      expect(single).toBeTruthy();
      const bulk = await bulkCard(row.surface, row.source, fetchImpl, now);
      const target: LangCode = row.source === "pl" ? "en" : "pl";

      expect(draft.forms[target]?.accepted.map((item) => item.text)).toEqual(row.senses);
      expect(comparable(bulk.word)).toEqual(comparable(single!));
      expect(bulk.word.forms[target]?.accepted.map((item) => item.text)).toEqual(row.senses);
      expect(bulk.edit.translationAnswers?.map((item) => item.text)).toEqual(row.senses);
    }
  });

  it("accepts each sense in the reverse quiz direction", async () => {
    const { loadLemmaIndex } = await import("./lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const fetchImpl = wikiFetch();
    const now = "2026-04-01T00:00:00.000Z";
    const bulk = await bulkCard("chłodzić", "pl", fetchImpl, now);
    const entry = toEntry(bulk.word);

    expect(isCorrectAnswer("chłodzić", expectedFor(entry, "pl"), acceptedFor(entry, "pl"), "pl")).toBe(
      true,
    );
    for (const sense of ["to cool", "cool", "to chill", "chill", "to refrigerate", "refrigerate"]) {
      expect(
        isCorrectAnswer(sense, expectedFor(entry, "en"), acceptedFor(entry, "en"), "en"),
        sense,
      ).toBe(true);
    }
    const reverse = await bulkCard("cool", "en", fetchImpl, now);
    const reverseEntry = toEntry(reverse.word);
    for (const sense of ["chłodzić", "ochładzać", "studzić"]) {
      expect(
        isCorrectAnswer(sense, expectedFor(reverseEntry, "pl"), acceptedFor(reverseEntry, "pl"), "pl"),
        sense,
      ).toBe(true);
    }
    expect(isCorrectAnswer("cool", expectedFor(reverseEntry, "en"), acceptedFor(reverseEntry, "en"), "en")).toBe(
      true,
    );
  });

  it("still treats a re-imported multi-sense lemma as a duplicate", async () => {
    const { loadLemmaIndex } = await import("./lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const fetchImpl = wikiFetch();
    const first = await bulkCard("chłodzić", "pl", fetchImpl, "2026-04-01T00:00:00.000Z");
    const result = await runBulkImport({
      text: "chłodzić",
      mode: "list",
      source: "pl",
      pair: PAIR,
      deck: [],
      myWords: [first.word],
      fetchImpl,
    });
    expect(result.items).toHaveLength(0);

    const edits = {
      [first.item.key]: defaultEditForItem(first.item, "pl", "en"),
    };
    edits[first.item.key]!.selected = true;
    const again = commitBulkSelection({
      items: [first.item],
      edits,
      source: "pl",
      pair: PAIR,
      customWords: [first.word],
    });
    expect(again.added).toBe(0);
    expect(again.duplicates).toBe(1);
  });

  it("splits a review edit on comma, semicolon, or slash into accepted answers", () => {
    const item = {
      key: "chłodzić",
      surfaces: ["chłodzić"],
      lemma: "chłodzić",
      pos: "verb",
      forms: {
        pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
        en: {
          text: "to cool / to chill",
          accepted: [{ text: "to cool" }, { text: "to chill" }],
        },
      },
      status: "ready" as const,
    };
    const committed = commitBulkSelection({
      items: [item],
      edits: {
        chłodzić: {
          lemma: "chłodzić",
          translation: "to cool, to chill; to refrigerate",
          selected: true,
        },
      },
      source: "pl",
      pair: PAIR,
      customWords: [],
      now: "2026-04-01T00:00:00.000Z",
    });
    expect(committed.words[0]?.forms.en?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to chill",
      "to refrigerate",
    ]);
  });
});
