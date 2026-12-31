import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runBulkImport } from "../bulk/run";
import { loadLemmaIndex, resetLemmaIndexCache } from "./lemma";
import { lookupWord } from "./translate";
import { parseLangEntry } from "./wiktionary";
import type { LangCode } from "../types";

const pages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/wiktionary-pages.json"), "utf8"),
) as Record<string, string>;

type Case = {
  word: string;
  lang: LangCode;
  /** At least one of these English glosses must appear. */
  english: string[];
  lemma?: string;
  pos?: string;
};

/** Common lemmas and inflections covering the kruchy / nested-gloss / homograph class. */
const CASES: Case[] = [
  { word: "kruchy", lang: "pl", english: ["brittle", "fragile"], pos: "adjective" },
  { word: "bok", lang: "pl", english: ["side", "flank"], pos: "noun" },
  { word: "kruche", lang: "pl", english: ["brittle", "fragile"], lemma: "kruchy", pos: "adjective" },
  { word: "ciepły", lang: "pl", english: ["warm"], pos: "adjective" },
  { word: "młody", lang: "pl", english: ["young"], pos: "adjective" },
  { word: "chłodzić", lang: "pl", english: ["to cool", "to chill", "cool", "chill"], pos: "verb" },
  { word: "dom", lang: "pl", english: ["house"], pos: "noun" },
  { word: "domu", lang: "pl", english: ["house"], lemma: "dom", pos: "noun" },
  { word: "kot", lang: "pl", english: ["cat"], pos: "noun" },
  { word: "pies", lang: "pl", english: ["dog"], pos: "noun" },
  { word: "woda", lang: "pl", english: ["water"], pos: "noun" },
  { word: "chleb", lang: "pl", english: ["bread"], pos: "noun" },
  { word: "dobry", lang: "pl", english: ["good"], pos: "adjective" },
  { word: "iść", lang: "pl", english: ["to go", "to walk", "go", "walk"], pos: "verb" },
  { word: "kobieta", lang: "pl", english: ["woman"], pos: "noun" },
  { word: "dziecko", lang: "pl", english: ["child"], pos: "noun" },
  { word: "człowiek", lang: "pl", english: ["man", "human", "person"], pos: "noun" },
  { word: "stary", lang: "pl", english: ["old"], pos: "adjective" },
  { word: "nowy", lang: "pl", english: ["new"], pos: "adjective" },
  { word: "duży", lang: "pl", english: ["big", "large"], pos: "adjective" },
  { word: "mały", lang: "pl", english: ["small", "little"], pos: "adjective" },
  { word: "być", lang: "pl", english: ["to be", "be"], pos: "verb" },
  { word: "mieć", lang: "pl", english: ["to have", "have"], pos: "verb" },
  { word: "Haus", lang: "de", english: ["house"], pos: "noun" },
  { word: "Häuser", lang: "de", english: ["house"], lemma: "Haus", pos: "noun" },
  { word: "klein", lang: "de", english: ["small", "little"], pos: "adjective" },
  { word: "gehen", lang: "de", english: ["to go", "to walk", "go"], pos: "verb" },
  { word: "casa", lang: "es", english: ["house"], pos: "noun" },
  { word: "bueno", lang: "es", english: ["good"], pos: "adjective" },
  { word: "buenos", lang: "es", english: ["good"], lemma: "bueno", pos: "adjective" },
  { word: "hablar", lang: "es", english: ["to talk", "to speak", "talk", "speak"], pos: "verb" },
];

const FORBIDDEN = ["fragili", "hundredweight", "young boy", "little man", "shirt", "kruch", "mieść", "iścić", "casar"];
/** Wrong altform t= gloss that must never appear for bok. */
const BOK_FORBIDDEN = ["child"];

function wikiFixtureFetch(calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname.includes("mymemory")) {
      const q = url.searchParams.get("q") || "";
      calls.push(`mymemory:${q}`);
      // Reproduce the live pl|en hit that stored “fragili” for kruchy.
      const translated = q === "kruchy" || q === "kruche" ? "fragili" : "MEMORY_FALLBACK";
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          responseStatus: 200,
          responseData: { translatedText: translated },
          matches: [{ translation: translated, match: 1 }],
        }),
      } as Response;
    }

    if (url.searchParams.get("action") === "query") {
      const titles = (url.searchParams.get("titles") || "").split("|").filter(Boolean);
      calls.push(`query:${titles.join("|")}`);
      const resultPages = titles.map((title) => {
        const wikitext = pages[title];
        if (!wikitext) return { title, missing: true };
        return { title, revisions: [{ slots: { main: { content: wikitext } } }] };
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ query: { pages: resultPages } }),
      } as Response;
    }

    const page = url.searchParams.get("page") || "";
    calls.push(page);
    const wikitext = pages[page];
    if (!wikitext) {
      return { ok: true, json: async () => ({ error: { code: "missingtitle" } }) } as Response;
    }
    return {
      ok: true,
      json: async () => ({ parse: { title: page, wikitext: { "*": wikitext } } }),
    } as Response;
  }) as typeof fetch;
}

function englishTexts(forms: { en?: { accepted: { text: string }[]; text: string } }): string[] {
  return forms.en?.accepted.map((row) => row.text) ?? [];
}

function hasAny(texts: string[], expected: string[]): boolean {
  const folded = texts.map((text) => text.toLocaleLowerCase("en-US"));
  return expected.some((item) => folded.includes(item.toLocaleLowerCase("en-US")));
}

describe("Wiktionary fixture translations", () => {
  afterEach(() => {
    resetLemmaIndexCache();
  });

  it("parses captured pages into citation glosses, not later homographs or form-of lemmas", () => {
    expect(parseLangEntry(pages.kruchy, "pl")).toMatchObject({
      pos: "adjective",
      glosses: [{ text: "brittle" }, { text: "fragile" }],
    });
    expect(parseLangEntry(pages.kruchy, "pl")?.formOfLemma).toBeUndefined();
    expect(parseLangEntry(pages.kruche, "pl")?.formOfLemma).toBe("kruchy");
    expect(parseLangEntry(pages.bok, "pl")?.glosses.map((row) => row.text)).toEqual([
      "side",
      "flank",
    ]);
    expect(parseLangEntry(pages.bok, "pl")?.formOfLemma).toBeUndefined();
    expect(parseLangEntry(pages.młody, "pl")?.glosses[0]?.text).toBe("young");
    expect(parseLangEntry(pages.pies, "pl")?.glosses[0]?.text).toBe("dog");
    expect(parseLangEntry(pages.pies, "pl")?.formOfLemma).toBeUndefined();
    expect(parseLangEntry(pages.casa, "es")?.glosses[0]?.text).toBe("house");
    expect(parseLangEntry(pages.casa, "es")?.formOfLemma).toBeUndefined();
    expect(parseLangEntry(pages.mieć, "pl")?.glosses[0]?.text).toBe("to have");
    expect(parseLangEntry(pages.iść, "pl")?.formOfLemma).toBeUndefined();
  });

  it("looks up sane English glosses for Add a word and never uses the fragili MyMemory hit", async () => {
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const calls: string[] = [];
    const fetchImpl = wikiFixtureFetch(calls);

    for (const item of CASES) {
      const draft = await lookupWord(item.word, item.lang, [], fetchImpl, [item.lang, "en"]);
      const english = englishTexts(draft.forms);
      expect(english.length, `${item.word} should have an English gloss`).toBeGreaterThan(0);
      expect(hasAny(english, item.english), `${item.word} → ${english.join(" / ")}`).toBe(true);
      for (const bad of FORBIDDEN) {
        expect(english.map((text) => text.toLocaleLowerCase("en-US"))).not.toContain(bad);
      }
      if (item.word === "bok") {
        for (const bad of BOK_FORBIDDEN) {
          expect(english.map((text) => text.toLocaleLowerCase("en-US"))).not.toContain(bad);
        }
      }
      if (item.lemma) {
        expect(draft.forms[item.lang]?.accepted[0]?.text).toBe(item.lemma);
      } else {
        expect(draft.forms[item.lang]?.accepted[0]?.text).toBe(item.word);
      }
      if (item.pos) expect(draft.pos).toBe(item.pos);
      expect(draft.fromMemory).toBeFalsy();
    }

    expect(calls.some((call) => call.startsWith("mymemory:"))).toBe(false);
    // English glosses stay as written — “fragile” is not stemmed or lemmatized.
    const kruchy = await lookupWord("kruchy", "pl", [], fetchImpl, ["pl", "en"]);
    expect(englishTexts(kruchy.forms)).toEqual(["brittle", "fragile"]);
    expect(kruchy.forms.pl?.text).toBe("kruchy");
  });

  it("gives bulk import the same English translations as Add a word", async () => {
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const fetchImpl = wikiFixtureFetch();

    const polish = CASES.filter((item) => item.lang === "pl");
    const add = new Map<string, string[]>();
    for (const item of polish) {
      const draft = await lookupWord(item.word, "pl", [], fetchImpl, ["pl", "en"]);
      add.set(item.lemma ?? item.word, englishTexts(draft.forms));
    }

    const bulk = await runBulkImport({
      text: polish.map((item) => item.word).join("\n"),
      mode: "list",
      source: "pl",
      pair: ["pl", "en"],
      deck: [],
      myWords: [],
      fetchImpl,
    });

    expect(bulk.items.length).toBeGreaterThan(0);
    for (const item of bulk.items) {
      const english = englishTexts(item.forms);
      const expected = add.get(item.lemma);
      expect(expected, `bulk lemma ${item.lemma}`).toBeDefined();
      expect(english, `bulk ${item.lemma}`).toEqual(expected);
      expect(hasAny(english, ["fragili", "hundredweight", "MEMORY_FALLBACK"])).toBe(false);
    }

    const kruchy = bulk.items.find((item) => item.lemma === "kruchy");
    expect(kruchy?.forms.en?.accepted.map((row) => row.text)).toEqual(["brittle", "fragile"]);
    expect(bulk.items.some((item) => item.lemma === "kruch")).toBe(false);
  });
});
