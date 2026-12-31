import { afterEach, describe, expect, it, vi } from "vitest";
import { createCustomWord } from "../lib/customWords";
import { resetLemmaIndexCache } from "../lib/lemma";
import type { Entry } from "../types";
import { previewBulkInput } from "./preview";
import { runBulkImport } from "./run";

const deck: Entry[] = [
  {
    id: "pl-kot",
    pos: "noun",
    ranks: { pl: 1 },
    forms: {
      pl: { text: "kot", accepted: [{ text: "kot" }] },
      en: { text: "cat", accepted: [{ text: "cat" }] },
    },
  },
];

const WIKI: Record<string, string> = {
  koty: `==Polish==\n===Noun===\n# {{inflection of|pl|kot||nom|p}}\n`,
  kota: `==Polish==\n===Noun===\n# {{inflection of|pl|kot||gen|s}}\n`,
  kot: `==Polish==\n===Noun===\n{{pl-noun|m-anml}}\n# [[cat]]\n\n====Translations====\n{{trans-top|cat}}\n* English: {{t+|en|cat}}\n{{trans-bottom}}\n`,
  pies: `==Polish==\n===Noun===\n{{pl-noun|m-anml}}\n# [[dog]]\n\n====Translations====\n{{trans-top|dog}}\n* English: {{t+|en|dog}}\n{{trans-bottom}}\n`,
  "dog/translations": `==English==\n====Translations====\n{{trans-top|dog}}\n* Polish: {{t+|pl|pies}}\n{{trans-bottom}}\n`,
  dom: `==Polish==\n===Noun===\n{{pl-noun|m-in}}\n# [[house]]\n\n====Translations====\n{{trans-top|house}}\n* English: {{t+|en|house}}\n{{trans-bottom}}\n`,
  London: `==English==\n===Proper noun===\n# capital of [[England]]\n`,
};

function installWikiQueryFetch(options?: {
  failPages?: Set<string>;
  memory?: (q: string) => string;
  onQuery?: (titles: string[]) => void;
  inFlightProbe?: { max: number; current: number };
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname.includes("mymemory")) {
      const q = url.searchParams.get("q") || "";
      const text = options?.memory?.(q) ?? "x";
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          responseStatus: 200,
          responseData: { translatedText: text },
          matches: [{ translation: text, match: 1 }],
        }),
      } as Response;
    }

    if (url.searchParams.get("action") === "query") {
      const titles = (url.searchParams.get("titles") || "").split("|").filter(Boolean);
      options?.onQuery?.(titles);
      const probe = options?.inFlightProbe;
      if (probe) {
        probe.current += 1;
        probe.max = Math.max(probe.max, probe.current);
      }
      const pages = titles.map((title) => {
        if (options?.failPages?.has(title)) {
          throw new TypeError("Failed to fetch");
        }
        const wikitext = WIKI[title];
        if (!wikitext) return { title, missing: true };
        return {
          title,
          revisions: [{ slots: { main: { content: wikitext } } }],
        };
      });
      if (probe) probe.current -= 1;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ query: { pages } }),
      } as Response;
    }

    // Direct parse (should be rare with batching).
    const page = url.searchParams.get("page") || "";
    const wikitext = WIKI[page];
    if (!wikitext) {
      return {
        ok: true,
        json: async () => ({ error: { code: "missingtitle" } }),
      } as Response;
    }
    return {
      ok: true,
      json: async () => ({ parse: { title: page, wikitext: { "*": wikitext } } }),
    } as Response;
  }) as unknown as typeof fetch;
}

describe("previewBulkInput", () => {
  afterEach(() => resetLemmaIndexCache());

  it("reports known/unknown counts and caps", () => {
    const preview = previewBulkInput({
      text: "kot\npies\ndom\n" + Array.from({ length: 10 }, (_, i) => `word${String.fromCharCode(65 + i)}`).join("\n"),
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck,
      myWords: [],
    });
    expect(preview.knownCount).toBe(1);
    expect(preview.unknownCount).toBe(12);
    expect(preview.tokens.every((token) => token.text !== "kot")).toBe(true);
  });
});

describe("runBulkImport", () => {
  afterEach(() => {
    resetLemmaIndexCache();
    vi.useRealTimers();
  });

  it("skips inflections that lemmatize to a deck word", async () => {
    const fetchImpl = installWikiQueryFetch();
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const result = await runBulkImport({
      text: "koty\nkota\npies\nkot",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck,
      myWords: [],
      fetchImpl,
    });

    // kot is in the pair deck: typed "kot" and koty/kota → kot are all omitted.
    expect(result.items.map((item) => item.lemma)).toEqual(["pies"]);
    expect(result.items[0]?.status).toBe("ready");
  });

  it("collapses inflections to one lemma when the base is unknown", async () => {
    const fetchImpl = installWikiQueryFetch();
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const result = await runBulkImport({
      text: "koty\nkota\npies",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });

    const kot = result.items.find((item) => item.lemma === "kot");
    expect(kot?.surfaces.sort()).toEqual(["kota", "koty"]);
    expect(result.items.map((item) => item.lemma).sort()).toEqual(["kot", "pies"]);
  });

  it("skips My words and marks MyMemory fills as check", async () => {
    const fetchImpl = installWikiQueryFetch({
      memory: () => "computer",
    });
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const mine = [
      createCustomWord({
        pos: "noun",
        pair: ["en", "pl"],
        forms: {
          pl: { text: "komputer", accepted: [{ text: "komputer" }] },
          en: { text: "computer", accepted: [{ text: "computer" }] },
        },
      }),
    ];

    const result = await runBulkImport({
      text: "komputer\nxyzzy",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck,
      myWords: mine,
      fetchImpl,
    });

    expect(result.items.every((item) => item.lemma !== "komputer")).toBe(true);
    const mystery = result.items.find((item) => item.surfaces.includes("xyzzy"));
    expect(mystery?.status).toBe("check");
    expect(mystery?.reason).toBe("mymemory");
  });

  it("marks network failures as failed and does not spend MyMemory", async () => {
    let memoryCalls = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname.includes("mymemory")) {
        memoryCalls += 1;
        return {
          ok: true,
          json: async () => ({
            responseData: { translatedText: "nope" },
            matches: [{ translation: "nope", match: 1 }],
          }),
        } as Response;
      }
      if (url.searchParams.get("action") === "query") {
        throw new TypeError("Failed to fetch");
      }
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const result = await runBulkImport({
      text: "abracadabra",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });

    expect(result.items[0]?.status).toBe("failed");
    expect(result.items[0]?.reason).toBe("network");
    expect(memoryCalls).toBe(0);
  });

  it("cancels promptly and returns finished items", async () => {
    const fetchImpl = installWikiQueryFetch();
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const controller = new AbortController();
    let progress = 0;
    const running = runBulkImport({
      text: "pies\ndom\n" + Array.from({ length: 40 }, (_, i) => `zz${i}`).join("\n"),
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
      signal: controller.signal,
      onProgress: () => {
        progress += 1;
        if (progress >= 1) controller.abort();
      },
    });

    const result = await running;
    expect(result.items.length).toBeGreaterThanOrEqual(1);
    expect(result.items.length).toBeLessThan(42);
  });

  it("resume skips items already finished", async () => {
    const fetchImpl = installWikiQueryFetch();
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const first = await runBulkImport({
      text: "pies",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });
    expect(first.items).toHaveLength(1);

    const callsBefore = (fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    const second = await runBulkImport({
      text: "pies\ndom",
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
      resume: first.items,
    });

    expect(second.items.map((item) => item.lemma).sort()).toEqual(["dom", "pies"]);
    // pies should not be looked up again — only dom triggers new wiki work.
    const callsAfter = (fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(callsAfter).toBeGreaterThan(callsBefore);
  });

  it("never exceeds 2 concurrent Wiktionary HTTP requests", async () => {
    const probe = { max: 0, current: 0 };
    const fetchImpl = installWikiQueryFetch({
      inFlightProbe: probe,
    });
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    // Letter-only surfaces so digit filtering does not drop them.
    const words = Array.from({ length: 80 }, (_, i) => {
      const a = String.fromCharCode(97 + (i % 26));
      const b = String.fromCharCode(97 + Math.floor(i / 26) % 26);
      return `qqword${a}${b}`;
    });
    await runBulkImport({
      text: words.join("\n"),
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });
    expect(probe.max).toBeLessThanOrEqual(2);
  });

  it("batches many direct hits into well under one request per word", async () => {
    const wordAt = (i: number) => `bulk${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26) % 26)}${String.fromCharCode(97 + Math.floor(i / 676) % 26)}`;
    const pages: Record<string, string> = {};
    const words = Array.from({ length: 1000 }, (_, i) => wordAt(i));
    // Ensure uniqueness for the base-26 scheme across 1000 ids.
    const unique = [...new Set(words)];
    expect(unique.length).toBe(1000);
    for (const word of unique) {
      pages[word] =
        `==Polish==\n===Noun===\n# [[thing]]\n\n====Translations====\n{{trans-top|t}}\n* English: {{t+|en|thing}}\n{{trans-bottom}}\n`;
    }
    let queryCount = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname.includes("mymemory")) {
        return {
          ok: true,
          json: async () => ({
            responseData: { translatedText: "x" },
            matches: [{ translation: "x", match: 0.1 }],
          }),
        } as Response;
      }
      if (url.searchParams.get("action") === "query") {
        queryCount += 1;
        const titles = (url.searchParams.get("titles") || "").split("|").filter(Boolean);
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            query: {
              pages: titles.map((title) => ({
                title,
                revisions: [{ slots: { main: { content: pages[title] || "" } } }],
              })),
            },
          }),
        } as Response;
      }
      return { ok: true, json: async () => ({ error: { code: "missingtitle" } }) } as Response;
    }) as unknown as typeof fetch;

    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const result = await runBulkImport({
      text: unique.join("\n"),
      mode: "list",
      source: "pl",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });

    expect(result.items.length).toBe(1000);
    // 1000 titles / 50 per query ⇒ ~20 requests when every page is a direct hit.
    expect(queryCount).toBeLessThan(100);
  });

  it("marks proper-noun-only pages as check/name", async () => {
    const fetchImpl = installWikiQueryFetch();
    const { loadLemmaIndex } = await import("../lib/lemma");
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));

    const result = await runBulkImport({
      text: "I visited London last year.",
      mode: "passage",
      source: "en",
      pair: ["en", "pl"],
      deck: [],
      myWords: [],
      fetchImpl,
    });

    const london = result.items.find((item) => /london/i.test(item.lemma));
    expect(london?.status).toBe("check");
    expect(london?.reason).toBe("name");
  });
});
