import { findDeckEntry } from "./findDeck";
import { buildForm, cloneForm } from "./forms";
import {
  foldLemmaKey,
  indexDeckCitations,
  loadLemmaIndex,
  resolveLemma,
  type LemmaIndex,
} from "./lemma";
import { lemmaCandidates } from "./lemmaRules";
import { pickMemoryTranslations, type MemoryPayload } from "./mymemory";
import {
  parseAbbreviationExpansion,
  parseLangEntry,
  parseZhSee,
  type LangParse,
} from "./wiktionary";
import { LANG_CODES, languageByCode, pivotLanguage } from "./languages";
import { normalizeAnswer } from "./match";
import type { AcceptedAnswer, Entry, Form, LangCode } from "../types";

export type LemmaChoice = {
  /** Citation form that will be saved by default. */
  canonical: string;
  /** What the user typed. */
  original: string;
  /** static grammar/morph/deck map, or Wiktionary form-of. */
  source: "static" | "wiktionary";
};

export type LookupDraft = {
  pos: string;
  forms: Partial<Record<LangCode, Form>>;
  notes: string[];
  /** Set when the source language was rewritten to a dictionary lemma. */
  lemma?: LemmaChoice;
  /** True when the surface was found in the deck, static map, or Wiktionary. */
  recognized?: boolean;
  /** Wiktionary entry is proper-noun-only (bulk may mark as check/name). */
  properNoun?: boolean;
  /** Wiktionary request failed with a network/HTTP error (retryable). */
  wikiFailed?: boolean;
  /** At least one target language was filled from MyMemory. */
  fromMemory?: boolean;
};

export type LookupOptions = {
  /**
   * Reject static lemma hits that only matched because foldLemmaKey merges
   * diacritics (schön/schon, ano/año, か/が). Bulk import uses this.
   */
  strictDiacritics?: boolean;
  /**
   * When Wiktionary fails with a network error, do not call MyMemory
   * (preserves quota; bulk marks the item failed).
   */
  skipMemoryOnWikiFail?: boolean;
};

/** Fold-only collision: same fold key, different accent-sensitive form. */
export function isFoldOnlyCollision(surface: string, lemma: string, lang: LangCode): boolean {
  return (
    foldLemmaKey(surface, lang) === foldLemmaKey(lemma, lang) &&
    normalizeAnswer(surface, lang) !== normalizeAnswer(lemma, lang)
  );
}

type WikiPage = {
  title: string;
  wikitext: string;
};

const WIKI_API = "https://en.wiktionary.org/w/api.php";
const MEMORY_API = "https://api.mymemory.translated.net/get";

function pageLemma(title: string): string {
  return title.split("/")[0].replace(/_/g, " ").trim();
}

async function fetchWikiPage(page: string, fetchImpl: typeof fetch): Promise<WikiPage | null> {
  const url = new URL(WIKI_API);
  url.searchParams.set("action", "parse");
  url.searchParams.set("page", page);
  url.searchParams.set("prop", "wikitext");
  url.searchParams.set("format", "json");
  url.searchParams.set("redirects", "1");
  // origin=* enables CORS from GitHub Pages / local preview.
  url.searchParams.set("origin", "*");
  const response = await fetchImpl(url.toString(), { headers: { Accept: "application/json" } });
  if (!response.ok) return null;
  let data: {
    error?: unknown;
    parse?: { title?: string; wikitext?: { "*"?: string } };
  };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    return null;
  }
  const wikitext = data.parse?.wikitext?.["*"];
  if (!wikitext || data.error) return null;
  return { title: data.parse?.title || page, wikitext };
}

async function fetchMemory(
  text: string,
  from: LangCode,
  to: LangCode,
  fetchImpl: typeof fetch,
): Promise<AcceptedAnswer[]> {
  const url = new URL(MEMORY_API);
  url.searchParams.set("q", text);
  url.searchParams.set("langpair", `${from}|${to}`);
  const response = await fetchImpl(url.toString(), { headers: { Accept: "application/json" } });
  if (!response.ok) return [];
  const payload = (await response.json()) as MemoryPayload;
  return pickMemoryTranslations(payload, text);
}

function answersFromParse(parsed: LangParse, source: LangCode, lemma: string): Partial<Record<LangCode, AcceptedAnswer[]>> {
  const forms: Partial<Record<LangCode, AcceptedAnswer[]>> = {
    [source]: [{ text: lemma }],
  };
  const pivot = pivotLanguage();
  if (pivot && source !== pivot && parsed.glosses.length > 0) forms[pivot] = parsed.glosses;
  for (const code of LANG_CODES) {
    if (code === source) continue;
    const translated = parsed.translations[code];
    if (translated && translated.length > 0) forms[code] = translated;
  }
  return forms;
}

function fillMissing(
  target: Partial<Record<LangCode, AcceptedAnswer[]>>,
  extra: Partial<Record<LangCode, AcceptedAnswer[]>>,
  source: LangCode,
): void {
  for (const code of LANG_CODES) {
    if (code === source || target[code]?.length) continue;
    if (extra[code]?.length) target[code] = extra[code];
  }
}

type WikiLookup = {
  pos: string;
  lemma: string;
  forms: Partial<Record<LangCode, AcceptedAnswer[]>>;
  /** True when Wiktionary (or a verified rule) rewrote the typed surface. */
  remapped: boolean;
  /**
   * When true, do not fill gaps from MyMemory using the typed surface.
   * Used for Translingual-only abbreviations (dag, kg, …) whose page has no
   * source-language section — MT often picks a different language's sense.
   */
  skipMemory?: boolean;
  properNoun?: boolean;
};

async function fetchWikiPageVariants(
  query: string,
  source: LangCode,
  fetchImpl: typeof fetch,
  options?: { allowCapitalize?: boolean },
): Promise<WikiPage | null> {
  let page = await fetchWikiPage(query, fetchImpl);
  if (page) return page;
  if (options?.allowCapitalize === false) return null;
  const sourceInfo = languageByCode(source);
  if (sourceInfo.capitalizeLookup) {
    const capitalized = query.charAt(0).toLocaleUpperCase(sourceInfo.locale) + query.slice(1);
    if (capitalized !== query) {
      page = await fetchWikiPage(capitalized, fetchImpl);
      if (page) return page;
    }
  }
  // German nouns are often titled with a capital even when the user typed lower-case.
  if (source === "de") {
    const capitalized = query.charAt(0).toLocaleUpperCase("de-DE") + query.slice(1);
    if (capitalized !== query) page = await fetchWikiPage(capitalized, fetchImpl);
  }
  return page;
}

function enrichTranslations(
  forms: Partial<Record<LangCode, AcceptedAnswer[]>>,
  parsed: LangParse,
  source: LangCode,
  lemma: string,
): void {
  const fromParse = answersFromParse(parsed, source, lemma);
  for (const code of LANG_CODES) {
    if (!forms[code]?.length && fromParse[code]?.length) forms[code] = fromParse[code];
  }
}

async function fillTranslationGaps(
  forms: Partial<Record<LangCode, AcceptedAnswer[]>>,
  source: LangCode,
  lemma: string,
  fetchImpl: typeof fetch,
  wanted: readonly LangCode[] = LANG_CODES,
): Promise<void> {
  const needed = () => wanted.filter((code) => code !== source && !forms[code]?.length);
  const pivot = pivotLanguage();
  // Keep the pivot gloss available for hopping even when the caller only wants a pair.
  const track = pivot && !wanted.includes(pivot) ? [...wanted, pivot] : wanted;
  const missingTracked = () => track.some((code) => code !== source && !forms[code]?.length);

  if (missingTracked()) {
    const subpage = await fetchWikiPage(`${lemma}/translations`, fetchImpl);
    if (subpage) {
      const sub = (pivot ? parseLangEntry(subpage.wikitext, pivot) : null) ?? parseLangEntry(subpage.wikitext, source);
      if (sub) fillMissing(forms, sub.translations, source);
    }
  }

  const gloss = pivot ? forms[pivot]?.[0]?.text?.replace(/^to\s+/i, "") : undefined;
  const stillMissingTargets = () => needed().some((code) => code !== pivot);
  if (
    stillMissingTargets() &&
    gloss &&
    pivot &&
    source !== pivot &&
    normalizeAnswer(gloss) !== normalizeAnswer(lemma)
  ) {
    const hop = await fetchWikiPage(`${gloss}/translations`, fetchImpl);
    if (hop) {
      const parsedHop = parseLangEntry(hop.wikitext, pivot);
      if (parsedHop) fillMissing(forms, parsedHop.translations, source);
    }
    // Non-English → non-English pairs often find the table on the English lemma
    // page itself; trying it saves a MyMemory call when /translations is thin.
    if (stillMissingTargets()) {
      const main = await fetchWikiPage(gloss, fetchImpl);
      if (main) {
        const parsedMain = parseLangEntry(main.wikitext, pivot);
        if (parsedMain) fillMissing(forms, parsedMain.translations, source);
      }
    }
  }
}

/**
 * True when the page looks like a citation lemma for `lang` (not merely another
 * inflection of a different word). Used to verify rule-based candidates.
 */
function isVerifiedLemmaPage(parsed: LangParse | null, candidate: string, lang: LangCode): boolean {
  if (!parsed) return false;
  if (parsed.formOfLemma && foldLemmaKey(parsed.formOfLemma, lang) !== foldLemmaKey(candidate, lang)) {
    return false;
  }
  return Boolean(parsed.pos) || parsed.glosses.length > 0 || Object.keys(parsed.translations).length > 0;
}

/**
 * Follow Translingual SI / abbreviation expansions when the typed title has no
 * section for `source` (Polish "dag" → dekagram, English "kg" → kilogram).
 */
async function lookupExpandedAbbreviation(
  query: string,
  source: LangCode,
  wikitext: string,
  fetchImpl: typeof fetch,
  wanted: readonly LangCode[] = LANG_CODES,
): Promise<WikiLookup | null> {
  const expansion = parseAbbreviationExpansion(wikitext, source);
  if (!expansion) return null;

  let fetches = 0;
  for (const candidate of expansion.candidates) {
    if (foldLemmaKey(candidate, source) === foldLemmaKey(query, source)) continue;
    if (fetches >= MAX_ABBREV_EXPANSION_FETCHES) break;
    fetches += 1;
    const followed = await fetchWikiPageVariants(candidate, source, fetchImpl);
    if (!followed) continue;
    const parsed = parseLangEntry(followed.wikitext, source);
    if (!parsed) continue;

    // Prefer an identity citation page; if the candidate is itself a form-of /
    // alt spelling, follow that lemma the same way as ordinary form pages.
    let lemma = parsed.formOfLemma || pageLemma(followed.title) || candidate;
    let resolved = parsed;
    if (
      parsed.formOfLemma &&
      foldLemmaKey(parsed.formOfLemma, source) !== foldLemmaKey(candidate, source)
    ) {
      const deeper = await fetchWikiPageVariants(parsed.formOfLemma, source, fetchImpl);
      if (deeper) {
        const next = parseLangEntry(deeper.wikitext, source);
        if (next && isVerifiedLemmaPage(next, parsed.formOfLemma, source)) {
          resolved = next;
          lemma = parsed.formOfLemma;
        }
      }
    } else if (!isVerifiedLemmaPage(parsed, lemma, source)) {
      continue;
    }

    const forms = answersFromParse(resolved, source, lemma);
    await fillTranslationGaps(forms, source, lemma, fetchImpl, wanted);
    return {
      pos: resolved.pos || "noun",
      lemma,
      forms,
      remapped: foldLemmaKey(lemma, source) !== foldLemmaKey(query, source),
      properNoun: resolved.properNoun,
    };
  }

  // Expansion names exist, but no source-language page — leave gaps blank rather
  // than letting MyMemory invent a sense from another language on the same title.
  if (expansion.ambiguousWithoutLang) {
    return {
      pos: "word",
      lemma: query,
      forms: { [source]: [{ text: query }] },
      remapped: false,
      skipMemory: true,
    };
  }
  return null;
}

/**
 * Follow `{{zh-see|傳統}}` soft redirects (simplified pages often have only that).
 */
async function followZhSee(
  query: string,
  wikitext: string,
  fetchImpl: typeof fetch,
): Promise<{ parsed: LangParse; lemma: string; remapped: boolean } | null> {
  const see = parseZhSee(wikitext);
  if (!see || foldLemmaKey(see, "zh") === foldLemmaKey(query, "zh")) return null;
  const followed = await fetchWikiPageVariants(see, "zh", fetchImpl);
  if (!followed) return null;
  const parsed = parseLangEntry(followed.wikitext, "zh");
  if (!parsed || !isVerifiedLemmaPage(parsed, see, "zh")) return null;
  const lemma = parsed.formOfLemma || pageLemma(followed.title) || see;
  return {
    parsed,
    lemma,
    remapped: foldLemmaKey(lemma, "zh") !== foldLemmaKey(query, "zh"),
  };
}

async function lookupWiktionary(
  query: string,
  source: LangCode,
  fetchImpl: typeof fetch,
  wanted: readonly LangCode[] = LANG_CODES,
): Promise<WikiLookup | null> {
  const page = await fetchWikiPageVariants(query, source, fetchImpl);
  if (!page) return null;

  let parsed = parseLangEntry(page.wikitext, source);
  // Citation comes from the form-of / language-head template when present. Do not
  // replace it with a redirected page title (German capitalizeLookup can land on
  // Kleine/Klein while the template says klein).
  let lemma = parsed?.formOfLemma || pageLemma(page.title) || query;
  let remapped =
    Boolean(parsed?.formOfLemma) &&
    foldLemmaKey(parsed!.formOfLemma!, source) !== foldLemmaKey(query, source);

  if (source === "zh") {
    const zhSee = await followZhSee(query, page.wikitext, fetchImpl);
    if (zhSee) {
      parsed = zhSee.parsed;
      lemma = zhSee.lemma;
      remapped = zhSee.remapped;
    }
  }

  if (parsed?.formOfLemma && remapped) {
    const followedLemma = parsed.formOfLemma;
    lemma = followedLemma;
    const followed = await fetchWikiPageVariants(followedLemma, source, fetchImpl);
    if (followed) {
      const next = parseLangEntry(followed.wikitext, source);
      // Prefer the lemma page for glosses/translations when it is a real entry.
      if (next && isVerifiedLemmaPage(next, followedLemma, source)) {
        parsed = next;
      }
    }
  }
  if (!parsed) {
    return lookupExpandedAbbreviation(query, source, page.wikitext, fetchImpl, wanted);
  }

  const forms = answersFromParse(parsed, source, lemma);
  await fillTranslationGaps(forms, source, lemma, fetchImpl, wanted);
  return {
    pos: parsed.pos || "word",
    lemma,
    forms,
    remapped,
    properNoun: parsed.properNoun,
  };
}

/**
 * Try rule-based lemma candidates, accepting only those verified on Wiktionary
 * (or that resolve via a form-of page that points at them).
 */
/** Cap sequential Wiktionary probes so a long candidate list cannot stall Add a word. */
const MAX_RULE_CANDIDATE_FETCHES = 8;
/** Cap SI / abbreviation expansion probes (deka/deca × gram/gramme/gramm, …). */
const MAX_ABBREV_EXPANSION_FETCHES = 6;

async function lookupVerifiedRuleLemma(
  query: string,
  source: LangCode,
  fetchImpl: typeof fetch,
  wanted: readonly LangCode[] = LANG_CODES,
): Promise<WikiLookup | null> {
  const candidates = lemmaCandidates(source, query);
  let fetches = 0;
  for (const candidate of candidates) {
    if (foldLemmaKey(candidate, source) === foldLemmaKey(query, source)) continue;
    if (fetches >= MAX_RULE_CANDIDATE_FETCHES) break;
    fetches += 1;
    // Exact title only — German capitalizeLookup would turn "kleine" into the
    // noun "Kleine", which is a different lemma.
    const page = await fetchWikiPageVariants(candidate, source, fetchImpl, {
      allowCapitalize: false,
    });
    if (!page) continue;
    // Reject redirects/titles that fold differently from the candidate.
    if (foldLemmaKey(pageLemma(page.title), source) !== foldLemmaKey(candidate, source)) continue;
    const parsed = parseLangEntry(page.wikitext, source);
    if (!isVerifiedLemmaPage(parsed, candidate, source)) continue;

    const lemma =
      parsed!.formOfLemma && foldLemmaKey(parsed!.formOfLemma, source) === foldLemmaKey(candidate, source)
        ? parsed!.formOfLemma
        : candidate;
    const forms: Partial<Record<LangCode, AcceptedAnswer[]>> = {
      [source]: [{ text: lemma }],
    };
    enrichTranslations(forms, parsed!, source, lemma);
    await fillTranslationGaps(forms, source, lemma, fetchImpl, wanted);
    return { pos: parsed!.pos || "word", lemma, forms, remapped: true };
  }
  return null;
}

function applyAnswers(
  forms: Partial<Record<LangCode, Form>>,
  code: LangCode,
  answers: AcceptedAnswer[] | undefined,
): boolean {
  if (!answers?.length || forms[code]) return false;
  const built = buildForm(answers);
  if (!built) return false;
  forms[code] = built;
  return true;
}

function wantedLanguages(source: LangCode, only?: readonly LangCode[]): LangCode[] {
  if (!only || only.length === 0) return [...LANG_CODES];
  const allowed = new Set<LangCode>([source, ...only]);
  return LANG_CODES.filter((code) => allowed.has(code));
}

function lemmaNote(canonical: string, original: string): string {
  return `Saved as “${canonical}” (from “${original}”)`;
}

async function tryLemmaIndex(deck: Entry[]): Promise<LemmaIndex | null> {
  try {
    const index = await loadLemmaIndex();
    indexDeckCitations(index, deck);
    return index;
  } catch {
    return null;
  }
}

/**
 * Fill translations for a word typed in one language.
 * `only` limits the card to a language pair. When it is omitted, every
 * registry language is filled (older callers).
 * Order: static lemma map (grammar + morph + deck), bundled deck,
 * English Wiktionary citation forms, then MyMemory.
 */
export async function lookupWord(
  word: string,
  source: LangCode,
  deck: Entry[],
  fetchImpl: typeof fetch = fetch,
  only?: readonly LangCode[],
  options?: LookupOptions,
): Promise<LookupDraft> {
  const targets = wantedLanguages(source, only);
  const query = word.trim();
  const notes: string[] = [];
  const forms: Partial<Record<LangCode, Form>> = {};
  let pos = "word";
  let lemma: LemmaChoice | undefined;
  let recognized = false;
  let properNoun = false;
  let wikiFailed = false;
  let fromMemory = false;

  if (!query) return { pos, forms, notes: ["Type a word to look up."] };

  // Pass the same deck array through so indexDeckCitations / findDeckEntry caches hit.
  const index = await tryLemmaIndex(deck);
  const staticHit = resolveLemma(source, query, index);
  let lookupQuery = query;

  const acceptStatic =
    staticHit.changed &&
    staticHit.hit &&
    !(
      options?.strictDiacritics &&
      isFoldOnlyCollision(query, staticHit.lemma, source)
    );

  if (acceptStatic && staticHit.hit) {
    lookupQuery = staticHit.lemma;
    lemma = { canonical: staticHit.lemma, original: query, source: "static" };
    if (staticHit.hit.pos) pos = staticHit.hit.pos;
    const lemmaForm = buildForm([{ text: staticHit.lemma }]);
    if (lemmaForm) forms[source] = lemmaForm;
    notes.push(lemmaNote(staticHit.lemma, query));
    recognized = true;
  }

  const deckHit =
    findDeckEntry(deck, source, lookupQuery) ||
    (lookupQuery !== query ? findDeckEntry(deck, source, query) : null);
  if (deckHit) {
    recognized = true;
    pos = deckHit.pos || pos;
    for (const code of targets) {
      const form = deckHit.forms[code];
      if (form?.text.trim() && form.accepted.some((item) => item.text.trim())) {
        forms[code] = cloneForm(form);
      }
    }
    // Prefer the deck's citation form as the canonical source string.
    const deckCitation = deckHit.forms[source]?.accepted[0]?.text || deckHit.forms[source]?.text;
    if (deckCitation && foldLemmaKey(deckCitation, source) !== foldLemmaKey(query, source)) {
      if (!(options?.strictDiacritics && isFoldOnlyCollision(query, deckCitation, source))) {
        lemma = { canonical: deckCitation, original: query, source: lemma?.source ?? "static" };
        if (!notes.some((note) => note.startsWith("Saved as"))) {
          notes.push(lemmaNote(deckCitation, query));
        }
      }
    }
    notes.push("Found in the built-in deck.");
  }

  const missing = () => targets.filter((code) => !forms[code]);
  if (missing().length === 0) {
    return { pos, forms, notes, lemma, recognized, properNoun, wikiFailed, fromMemory };
  }

  if (!forms[source]) {
    const typed = buildForm([{ text: lookupQuery }]);
    if (typed) forms[source] = typed;
  }

  let wikiNote = false;
  let wikiSkipMemory = false;
  try {
    const surfaceForWiki = forms[source]?.accepted[0]?.text || lookupQuery;
    let wiki = await lookupWiktionary(surfaceForWiki, source, fetchImpl, targets);
    // Only when the surface page is missing: try verified rule candidates.
    // If Wiktionary already returned an identity lemma page, trust it — do not
    // overwrite with a rule guess (avoids remapping real bases like "kawa").
    if (!lemma && !wiki) {
      const ruled = await lookupVerifiedRuleLemma(query, source, fetchImpl, targets);
      if (ruled) wiki = ruled;
    }
    if (wiki) {
      recognized = true;
      properNoun = Boolean(wiki.properNoun);
      wikiSkipMemory = Boolean(wiki.skipMemory);
      if (!deckHit && wiki.pos && !wiki.skipMemory) pos = wiki.pos;
      const wikiChanged =
        wiki.remapped || foldLemmaKey(wiki.lemma, source) !== foldLemmaKey(query, source);
      if (!deckHit && wikiChanged && !lemma) {
        // Only Wiktionary / verified rules may rewrite when the static map did not.
        // If grammar/morph already canonicalized, keep that lemma and use wiki for translations only.
        const lemmaForm = buildForm([{ text: wiki.lemma }]);
        if (lemmaForm) forms[source] = lemmaForm;
        lemma = { canonical: wiki.lemma, original: query, source: "wiktionary" };
        notes.push(lemmaNote(wiki.lemma, query));
      }
      for (const code of targets) {
        if (applyAnswers(forms, code, wiki.forms[code])) wikiNote = true;
      }
      if (wikiNote) notes.push("Translations from English Wiktionary.");
      if (wiki.skipMemory && missing().some((code) => code !== source)) {
        notes.push(
          "This abbreviation has no entry in the selected language. Fill in the translation, then save.",
        );
      }
    }
  } catch {
    wikiFailed = true;
    notes.push("Wiktionary didn't respond.");
  }

  const gaps = targets.filter((code) => code !== source && !forms[code]);
  // Translingual-only abbreviations (no source-language section) are too ambiguous
  // for MyMemory — it often returns another language's sense on the same title
  // (Polish "dag" → "day" from Dutch/Scandinavian).
  const allowMemory = gaps.length > 0 && !wikiSkipMemory && !(options?.skipMemoryOnWikiFail && wikiFailed);
  if (allowMemory) {
    const sourceText = forms[source]?.accepted[0]?.text || lookupQuery;
    const filled = await Promise.all(
      gaps.map(async (code) => {
        try {
          return [code, await fetchMemory(sourceText, source, code, fetchImpl)] as const;
        } catch {
          return [code, [] as AcceptedAnswer[]] as const;
        }
      }),
    );
    let memory = false;
    for (const [code, answers] of filled) {
      if (applyAnswers(forms, code, answers)) memory = true;
    }
    if (memory) {
      fromMemory = true;
      notes.push("Some lines are from MyMemory. Check that they are dictionary forms before saving.");
    }
  }

  if (targets.some((code) => !forms[code])) {
    notes.push(
      targets.length === 2 ? "Fill in the blank language, then save." : "Fill in any blank language, then save.",
    );
  }
  return { pos, forms, notes, lemma, recognized, properNoun, wikiFailed, fromMemory };
}
