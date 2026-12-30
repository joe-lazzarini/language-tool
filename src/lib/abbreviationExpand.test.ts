import { afterEach, describe, expect, it } from "vitest";
import { loadLemmaIndex, resetLemmaIndexCache } from "./lemma";
import { lookupWord } from "./translate";
import {
  parseAbbreviationExpansion,
  parseLangEntry,
  siUnitExpansionCandidates,
} from "./wiktionary";

/**
 * Captured shape of en.wiktionary "dag": Translingual SI abbreviation, plus
 * many language sections (English "shred", Dutch/Danish "day", …) and — critically —
 * no Polish section. Without SI expansion, Add-a-word falls through to MyMemory,
 * which invents "day" from the Germanic sense.
 */
const DAG_PAGE = `{{also|Appendix:Variations of "dag"}}
==Translingual==

===Symbol===
{{mul-symbol}}

# {{SI-unit-abb|deca|gram|[[mass]]}}
# {{ISO 639|3}}

===See also===
* {{langcat}}

==English==

===Noun===
{{en-noun}}

# A hanging [[end]] or [[shred]]

==Dutch==

===Noun===
{{nl-noun|m}}

# [[day]]
`;

/** Captured Polish section of en.wiktionary "dekagram". */
const DEKAGRAM_PAGE = `
==English==

===Noun===
{{en-noun}}

# {{SI-unit|en|deca|gram|mass}}

==Polish==

===Noun===
{{pl-noun|m-in}}

# {{lb|pl|metrology}} [[decagram]]
`;

/** kg is Translingual-only on en.wiktionary (no English section). */
const KG_PAGE = `
==Translingual==

===Symbol===
{{mul-symbol}}

# {{SI-unit-abb|kilo|gram|[[mass]]}}
`;

const KILOGRAM_PAGE = `
==English==

===Noun===
{{en-noun}}

# The base unit of mass in the International System of Units

====Translations====
{{trans-top|unit of mass}}
* Polish: {{t+|pl|kilogram|m-in}}
* German: {{t+|de|Kilogramm|n}}
{{trans-bottom}}
`;

function pagesFetch(
  pages: Record<string, string>,
  calls: string[],
  memoryTranslation = "day",
): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname.includes("mymemory")) {
      calls.push(`mymemory:${url.searchParams.get("q")}`);
      return {
        ok: true,
        json: async () => ({
          responseData: { translatedText: memoryTranslation },
          matches: [{ translation: memoryTranslation, match: 0.95, quality: 80 }],
        }),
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

describe("Translingual SI abbreviation expansion", () => {
  it("builds deka/deca and gram/gramme/gramm title candidates from SI-unit-abb", () => {
    const forms = siUnitExpansionCandidates("{{SI-unit-abb|deca|gram|[[mass]]}}");
    expect(forms[0]).toBe("decagram");
    expect(forms).toContain("dekagram");
    expect(forms).toContain("decagramme");
    expect(forms).toContain("dekagramm");
  });

  it("exposes expansion only when the requested language section is missing", () => {
    expect(parseAbbreviationExpansion(DAG_PAGE, "pl")?.candidates[0]).toBe("decagram");
    expect(parseAbbreviationExpansion(DAG_PAGE, "en")).toBeNull();
    expect(parseLangEntry(DAG_PAGE, "pl")).toBeNull();
    expect(parseLangEntry(DAG_PAGE, "nl")?.glosses[0]?.text).toBe("day");
  });

  it("reads abbreviation-of templates as form-of lemmas", () => {
    expect(
      parseLangEntry(
        "==English==\n===Noun===\n# {{abbreviation of|en|decagram}}\n",
        "en",
      )?.formOfLemma,
    ).toBe("decagram");
    expect(
      parseLangEntry("==Polish==\n===Noun===\n# {{abbr of|pl|dekagram}}\n", "pl")?.formOfLemma,
    ).toBe("dekagram");
  });
});

describe("lookupWord Polish dag → dekagram", () => {
  afterEach(() => {
    resetLemmaIndexCache();
  });

  it("canonicalizes dag to dekagram and translates to decagram, never MyMemory day", async () => {
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const calls: string[] = [];
    const draft = await lookupWord(
      "dag",
      "pl",
      [],
      pagesFetch(
        {
          dag: DAG_PAGE,
          decagram: "==English==\n===Noun===\n# A unit of mass\n",
          dekagram: DEKAGRAM_PAGE,
        },
        calls,
        "day",
      ),
      ["pl", "en"],
    );

    expect(draft.forms.pl?.text).toBe("dekagram");
    expect(draft.lemma).toEqual({
      canonical: "dekagram",
      original: "dag",
      source: "wiktionary",
    });
    expect(draft.forms.en?.accepted.some((item) => item.text === "decagram")).toBe(true);
    expect(draft.forms.en?.accepted.some((item) => item.text === "day")).toBe(false);
    expect(draft.notes.join(" ")).toMatch(/Saved as “dekagram” \(from “dag”\)/);
    expect(calls.some((call) => call.startsWith("mymemory:"))).toBe(false);
    expect(calls).toContain("dag");
    expect(calls).toContain("dekagram");
  });

  it("does not ask MyMemory when an SI abbrev has no source-language page", async () => {
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const calls: string[] = [];
    const draft = await lookupWord(
      "dag",
      "pl",
      [],
      pagesFetch({ dag: DAG_PAGE }, calls, "day"),
      ["pl", "en"],
    );

    expect(draft.forms.pl?.text).toBe("dag");
    expect(draft.forms.en).toBeUndefined();
    expect(draft.notes.join(" ")).toMatch(/abbreviation/i);
    expect(calls.some((call) => call.startsWith("mymemory:"))).toBe(false);
  });

  it("expands Translingual-only kg to kilogram for English", async () => {
    await loadLemmaIndex(async () => ({ version: 1, words: {} }));
    const calls: string[] = [];
    const draft = await lookupWord(
      "kg",
      "en",
      [],
      pagesFetch({ kg: KG_PAGE, kilogram: KILOGRAM_PAGE }, calls, "keg"),
      ["en", "pl"],
    );

    expect(draft.forms.en?.text).toBe("kilogram");
    expect(draft.lemma?.canonical).toBe("kilogram");
    expect(draft.forms.pl?.accepted[0]?.text).toBe("kilogram");
    expect(calls.some((call) => call.startsWith("mymemory:"))).toBe(false);
  });
});
