import { LANGUAGES, type LangCode } from "./languages";
import { normalizeAnswer } from "./match";
import type { AcceptedAnswer } from "../types";

const LANG_NAME: Record<LangCode, string> = Object.fromEntries(
  LANGUAGES.map((item) => [item.code, item.wiktionary]),
) as Record<LangCode, string>;

const NAME_TO_CODE: Record<string, LangCode> = {};
for (const item of LANGUAGES) {
  NAME_TO_CODE[item.wiktionary] = item.code;
  for (const alias of item.wiktionaryAliases) NAME_TO_CODE[alias] = item.code;
}

const POS_MAP: Record<string, string> = {
  noun: "noun",
  "proper noun": "noun",
  verb: "verb",
  adjective: "adjective",
  adverb: "adverb",
  pronoun: "pronoun",
  preposition: "preposition",
  conjunction: "conjunction",
  determiner: "determiner",
  article: "article",
  numeral: "numeral",
  number: "numeral",
  interjection: "interjection",
  particle: "particle",
  phrase: "phrase",
};

const REGISTER = new Set([
  "colloquial",
  "slang",
  "informal",
  "formal",
  "humorous",
  "literary",
  "dialect",
  "diminutive",
  "figurative",
  "polite",
  "vulgar",
  "offensive",
  "idiomatic",
  "euphemistic",
]);

const GENDER: Record<string, string> = {
  m: "masculine",
  "m-an": "masculine",
  "m-in": "masculine",
  "m-anml": "masculine",
  f: "feminine",
  n: "neuter",
  c: "common",
  mf: "common",
  p: "plural",
};

export type LangParse = {
  pos: string;
  glosses: AcceptedAnswer[];
  translations: Partial<Record<LangCode, AcceptedAnswer[]>>;
  formOfLemma?: string;
  /** True when the only POS heading(s) on the page are Proper noun. */
  properNoun?: boolean;
};

/**
 * When a typed surface has no language section of its own, Translingual
 * SI / abbreviation templates can still name the full citation form to follow
 * (e.g. Polish "dag" → dekagram via {{SI-unit-abb|deca|gram|…}}).
 */
export type AbbreviationExpansion = {
  /** Full-form page titles to try, in preference order. */
  candidates: string[];
  /** True when the page is only a symbol/abbrev in Translingual (no source-lang section). */
  ambiguousWithoutLang: boolean;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function cleanWikiText(value: string): string {
  let text = value.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(/\{\{[^{}]*\}\}/g, "");
  }
  return text
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/&nbsp;|&#32;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractLanguageSection(wikitext: string, lang: LangCode): string | null {
  const name = escapeRegExp(LANG_NAME[lang]);
  const match = new RegExp(`^==\\s*${name}\\s*==\\s*$`, "m").exec(wikitext);
  if (!match) return null;
  const rest = wikitext.slice(match.index + match[0].length);
  const next = /^==[^=]/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

export function extractTranslingualSection(wikitext: string): string | null {
  const match = /^==\s*Translingual\s*==\s*$/m.exec(wikitext);
  if (!match) return null;
  const rest = wikitext.slice(match.index + match[0].length);
  const next = /^==[^=]/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Bidirectional spelling variants for SI prefixes on Wiktionary page titles. */
const SI_PREFIX_VARIANTS: Record<string, string[]> = {
  deca: ["deca", "deka"],
  deka: ["deka", "deca"],
  hecto: ["hecto", "hekto"],
  hekto: ["hekto", "hecto"],
  deci: ["deci", "decy", "dezi"],
  decy: ["decy", "deci"],
  dezi: ["dezi", "deci"],
  centi: ["centi", "centy", "zenti"],
  centy: ["centy", "centi"],
  zenti: ["zenti", "centi"],
  milli: ["milli", "mili"],
  mili: ["mili", "milli"],
  micro: ["micro", "mikro"],
  mikro: ["mikro", "micro"],
};

/** Bidirectional spelling variants for SI unit stems on Wiktionary page titles. */
const SI_UNIT_VARIANTS: Record<string, string[]> = {
  gram: ["gram", "gramme", "gramm"],
  gramme: ["gramme", "gram", "gramm"],
  gramm: ["gramm", "gram", "gramme"],
  meter: ["meter", "metre", "metr"],
  metre: ["metre", "meter", "metr"],
  metr: ["metr", "meter", "metre"],
  liter: ["liter", "litre", "litr"],
  litre: ["litre", "liter", "litr"],
  litr: ["litr", "liter", "litre"],
};

function spellingVariants(value: string, table: Record<string, string[]>): string[] {
  const key = value.trim().toLowerCase();
  if (!key) return [];
  const listed = table[key];
  if (listed) return listed;
  return [key];
}

function joinSiCandidates(prefix: string, unit: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of spellingVariants(prefix, SI_PREFIX_VARIANTS)) {
    for (const u of spellingVariants(unit, SI_UNIT_VARIANTS)) {
      const form = `${p}${u}`;
      if (seen.has(form)) continue;
      seen.add(form);
      out.push(form);
    }
  }
  return out;
}

/**
 * Full-form citation candidates from Translingual SI abbreviation templates.
 * Prefers the English-style spelling first, then common language variants
 * (deka/deca, metr/meter, gramm/gram, …).
 */
export function siUnitExpansionCandidates(section: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushAll = (forms: string[]) => {
    for (const form of forms) {
      if (!form || seen.has(form)) continue;
      seen.add(form);
      out.push(form);
    }
  };

  for (const match of section.matchAll(/\{\{SI-unit-abb\|([^|}]+)\|([^|}]+)/gi)) {
    pushAll(joinSiCandidates(match[1], match[2]));
  }
  // {{SI-unit-abb2|centi|meter|metre|length}} — both unit spellings.
  for (const match of section.matchAll(/\{\{SI-unit-abb2\|([^|}]+)\|([^|}]+)\|([^|}]+)/gi)) {
    pushAll(joinSiCandidates(match[1], match[2]));
    pushAll(joinSiCandidates(match[1], match[3]));
  }
  return out;
}

/**
 * When the requested language has no section, recover citation forms from
 * Translingual abbreviation / SI-unit templates on the same page.
 */
export function parseAbbreviationExpansion(
  wikitext: string,
  lang: LangCode,
): AbbreviationExpansion | null {
  if (extractLanguageSection(wikitext, lang)) {
    return null;
  }
  const translingual = extractTranslingualSection(wikitext);
  if (!translingual) return null;

  const candidates = siUnitExpansionCandidates(translingual);
  if (candidates.length === 0) return null;
  return { candidates, ambiguousWithoutLang: true };
}

function headingLevel(line: string): number {
  const match = /^(={2,6})[^=]/.exec(line) ?? /^(={2,6})\s/.exec(line);
  return match ? match[1].length : 0;
}

type PosBlock = { pos: string; block: string; level: number };

/**
 * Every part-of-speech block in a language section, in page order.
 * Etymology uses === ===; POS under it is often ==== ====.
 */
function posBlocks(section: string): { blocks: PosBlock[]; properNoun: boolean } {
  const blocks: PosBlock[] = [];
  let sawProper = false;
  let sawCommon = false;
  const headingRe = /^={3,4}\s*([^=\n]+?)\s*={3,4}\s*$/gm;
  const matches = [...section.matchAll(headingRe)];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]!;
    const raw = match[1].trim().toLowerCase();
    const isProper = raw === "proper noun";
    const mapped = isProper ? "noun" : POS_MAP[raw];
    if (!mapped) continue;
    if (isProper) sawProper = true;
    else sawCommon = true;
    const blockStart = (match.index ?? 0) + match[0].length;
    const blockLevel = headingLevel(match[0]);
    const rest = section.slice(blockStart);
    let end = rest.length;
    const nextHeading = /^={2,6}[^=\n]/gm;
    for (const next of rest.matchAll(nextHeading)) {
      const level = headingLevel(next[0]);
      // Stay inside deeper subheads (Declension, Conjugation). Stop at the next
      // POS / etymology heading of the same or higher level.
      if (level > 0 && level <= blockLevel) {
        end = next.index ?? rest.length;
        break;
      }
    }
    blocks.push({ pos: mapped, block: rest.slice(0, end), level: blockLevel });
  }
  return { blocks, properNoun: sawProper && !sawCommon };
}

function firstPos(section: string): { pos: string; properNoun: boolean; block: string } {
  const { blocks, properNoun } = posBlocks(section);
  if (blocks.length === 0) return { pos: "", properNoun, block: section };
  const first = blocks[0]!;
  return { pos: first.pos, properNoun, block: first.block };
}

/** POS pairs that are both real lemmas (not adj→noun nominalizations). */
function complementaryLemmaPos(a: string, b: string): boolean {
  const pair = new Set([a, b]);
  return (
    (pair.has("noun") && pair.has("verb")) || (pair.has("adjective") && pair.has("adverb"))
  );
}

/**
 * Chinese soft redirect: simplified pages often only contain `{{zh-see|傳統}}`.
 * Returns the target page title, or null when absent.
 */
export function parseZhSee(wikitext: string): string | null {
  const section = extractLanguageSection(wikitext, "zh");
  if (section == null) return null;
  const match = /\{\{zh-see\|([^|}]+)/i.exec(section);
  if (!match) return null;
  const target = cleanWikiText(match[1]).trim();
  return target || null;
}

/** Strip Wiktionary sense ids and Cyrillic stress marks from a citation lemma. */
export function cleanFormOfLemma(raw: string): string {
  let lemma = cleanWikiText(raw);
  // {{pl-head|verb form|robić<id:make>}} → robić
  lemma = lemma.replace(/<id:[^>]*>/gi, "").trim();
  // Russian headwords often carry combining acute on Cyrillic vowels only.
  // Do NOT strip acute from Latin letters (Polish ć/ń/ó/ś/ź, Spanish á, …).
  lemma = lemma.replace(/([\u0400-\u04FF])\u0301/g, "$1");
  return lemma.trim();
}

type FormOfHit = { lemma: string; posHint?: string; source: "head" | "template" | "prose" };

/**
 * Find the citation lemma an inflected surface points at.
 *
 * English Wiktionary uses several patterns depending on the language:
 * - Polish: `{{pl-head|noun form|humor|…}}` / `{{pl-head|verb form|powtarzać}}`
 *   (often with no `#` gloss line at all)
 * - Generic: `{{inflection of|pl|…}}`, `{{infl of|…}}`, `{{plural of|…}}`,
 *   `{{verb form of|de|gehen|…}}`, `{{noun form of|es|habla|…}}`,
 *   `{{past participle of|de|machen}}`
 * - Language-prefixed: `{{de-adj form of|klein}}`, `{{es-verb form of|hablar}}`
 * - Prose: "genitive singular of [[humor]]"
 */
function findFormOf(section: string, lang: LangCode): string | undefined {
  const hits: FormOfHit[] = [];
  const seen = new Set<string>();

  const push = (raw: string | undefined, source: FormOfHit["source"], posHint?: string) => {
    if (!raw) return;
    const lemma = cleanFormOfLemma(raw);
    if (!lemma || lemma.includes("{") || lemma.includes(":") || lemma.length > 64) return;
    const key = `${lemma.toLocaleLowerCase()}\0${posHint ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ lemma, posHint, source });
  };

  // 1) Language head templates that embed the lemma: {{pl-head|noun form|humor|g=m-in}}
  const headRe = new RegExp(
    `\\{\\{${escapeRegExp(lang)}-head\\|(noun form|verb form|adjective form|adj form)\\|([^|}]+)`,
    "gi",
  );
  for (const match of section.matchAll(headRe)) {
    const kind = match[1].toLowerCase();
    const posHint = kind.startsWith("verb")
      ? "verb"
      : kind.startsWith("adj")
        ? "adjective"
        : "noun";
    push(match[2], "head", posHint);
  }

  // 2) Language-prefixed form templates: {{es-verb form of|hablar}}, {{de-adj form of|klein}}
  const langFormRe = new RegExp(
    `\\{\\{${escapeRegExp(lang)}-(verb|noun|adj) form of\\|([^|}]+)`,
    "gi",
  );
  for (const match of section.matchAll(langFormRe)) {
    const kind = match[1].toLowerCase();
    const posHint = kind === "verb" ? "verb" : kind === "adj" ? "adjective" : "noun";
    push(match[2], "template", posHint);
  }

  // 3) Shared form-of / inflection / abbreviation templates with an explicit language code.
  // Includes {{altform|pl|bąk|t=[[child]]}} — follow the lemma, never the t= gloss.
  const sharedNames =
    "plural of|inflection of|infl of|form of|verb form of|noun form of|adj form of|past participle of|participle of|conjugation of|abbreviation of|abbr of|short for|initialism of|acronym of|clipping of|alternative spelling of|alternative form of|alt form of|altform|syn of|synonym of";
  const sharedRe = new RegExp(`\\{\\{(?:${sharedNames})\\|([a-z-]{2,3})\\|([^|}]+)`, "gi");
  for (const match of section.matchAll(sharedRe)) {
    if (match[1].toLowerCase() !== lang) continue;
    const name = match[0].slice(2).split("|")[0].toLowerCase();
    const posHint = name.includes("verb")
      ? "verb"
      : name.includes("adj")
        ? "adjective"
        : name.includes("noun") || name.includes("plural")
          ? "noun"
          : name.includes("participle") || name.includes("conjugation")
            ? "verb"
            : name.includes("abbreviation") ||
                name.includes("abbr") ||
                name.includes("short for") ||
                name.includes("initialism") ||
                name.includes("acronym") ||
                name.includes("clipping") ||
                name.includes("alternative spelling") ||
                name.includes("alternative form") ||
                name === "altform" ||
                name.includes("alt form") ||
                name.includes("syn")
              ? "noun"
              : undefined;
    push(match[2], "template", posHint);
  }

  // 4) Prose “X of [[lemma]]” lines (legacy / incomplete entries).
  // Only definition lines whose gloss is itself a form-of phrase — never a
  // sense that merely mentions “plural” and later “of [[shirt]]” (Polish pies).
  const proseRe =
    /\b(?:(?:first|second|third)[\s-]?person|singular|plural|genitive|dative|accusative|nominative|locative|instrumental|vocative|present|past|preterite|imperative|infinitive|masculine|feminine|neuter|comparative|superlative|participle|conjugated|inflected)\b[^.\n]{0,80}?\bof\s+\[\[([^\]|#]+)(?:\|[^\]]+)?\]\]/gi;
  for (const line of section.split("\n")) {
    if (!isFormOfProseLine(line)) continue;
    for (const match of line.matchAll(proseRe)) {
      push(match[1], "prose");
    }
  }

  if (hits.length === 0) return undefined;

  // Prefer a hit that matches the first POS heading when several lemmas appear
  // (e.g. Spanish "hablas" → noun habla vs verb hablar).
  const pos = firstPos(section).pos;
  const matchingPos = pos ? hits.find((hit) => hit.posHint === pos) : undefined;
  // Prefer head-template lemmas (Polish) over later prose noise.
  const headHit = hits.find((hit) => hit.source === "head");
  return (matchingPos ?? headHit ?? hits[0])?.lemma;
}

function labelContext(line: string): string | undefined {
  const labels: string[] = [];
  for (const match of line.matchAll(/\{\{(?:lb|lbl|label)\|[^|}]+\|([^}]+)\}\}/g)) {
    for (const part of match[1].split("|")) {
      const text = part.trim().toLowerCase();
      if (!REGISTER.has(text)) continue;
      labels.push(text);
    }
  }
  if (labels.length === 0) return undefined;
  return labels.slice(0, 3).join(", ");
}

function isDefinitionLine(line: string): boolean {
  return /^#+\s/.test(line) && !/^#+[:*]/.test(line);
}

const FORM_OF_TEMPLATE_NAMES =
  "plural of|inflection of|infl of|form of|verb form of|noun form of|adj form of|adjective form of|past participle of|participle of|conjugation of|alternative form of|alt form of|altform|alternative spelling of|syn of|synonym of";

function isFormOfTemplateLine(line: string): boolean {
  return new RegExp(
    `\\{\\{\\s*(?:[^}|]+\\s+)?(?:${FORM_OF_TEMPLATE_NAMES})\\|`,
    "i",
  ).test(line);
}

function isFormOfProseLine(line: string): boolean {
  if (!isDefinitionLine(line)) return false;
  const stripped = line
    .replace(/^#+\s*/, "")
    .replace(/\{\{(?:lb|lbl|label|q|qual|qualifier)\|[^}]+\}\}\s*/gi, "")
    .trim();
  return /^(?:(?:first|second|third)[\s-]?person|singular|plural|genitive|dative|accusative|nominative|locative|instrumental|vocative|present|past|preterite|imperfect|imperative|infinitive|masculine|feminine|neuter|comparative|superlative|participle|conjugated|inflected|inflection|form)(?:[\s,/]+(?:(?:first|second|third)[\s-]?person|singular|plural|genitive|dative|accusative|nominative|locative|instrumental|vocative|present|past|preterite|imperfect|imperative|infinitive|masculine|feminine|neuter|comparative|superlative|participle|conjugated|inflected|form))*\s+of\b/i.test(
    stripped,
  );
}

/** Non-standard sense labels: keep only when no modern/standard gloss exists. */
const MARKED_SENSE_LABEL =
  /^(?:dialectal|obsolete|archaic|dated|historical|regional|rare|hapax|middle polish|old polish|early modern)$/i;

function senseLabelTokens(line: string): string[] {
  const tokens: string[] = [];
  for (const match of line.matchAll(/\{\{(?:lb|lbl|label)\|[^|}]+\|([^}]+)\}\}/gi)) {
    for (const part of match[1].split("|")) {
      const text = part.trim();
      if (text) tokens.push(text);
    }
  }
  for (const match of line.matchAll(/\{\{(?:q|qual|qualifier)\|([^}]+)\}\}/gi)) {
    for (const part of match[1].split("|")) {
      const text = part.trim();
      if (text) tokens.push(text);
    }
  }
  return tokens;
}

function lineIsMarkedSense(line: string): boolean {
  return senseLabelTokens(line).some((token) => MARKED_SENSE_LABEL.test(token));
}

/**
 * `# {{q|Modern Standard Polish}}` / `# {{lb|pl|obsolete}}` group headers —
 * nested `##` senses under them are the real citation glosses.
 */
function isLabelOnlySenseHeader(line: string): boolean {
  if (!/^#\s/.test(line) || /^##/.test(line)) return false;
  if (isFormOfTemplateLine(line) || isFormOfProseLine(line)) return false;
  const withoutLabels = line
    .replace(/^#\s*/, "")
    .replace(/\{\{(?:lb|lbl|label|q|qual|qualifier)\|[^}]+\}\}/gi, "")
    .trim();
  if (glossLinksFromLine(line).length > 0) return false;
  const plain = cleanWikiText(withoutLabels);
  return !plain;
}

function glossLinksFromLine(line: string): string[] {
  // Never treat altform/form-of t=[[…]] (or other links inside those templates) as glosses.
  const withoutFormOf = line.replace(
    new RegExp(`\\{\\{\\s*(?:${FORM_OF_TEMPLATE_NAMES})\\|[^}]*\\}\\}`, "gi"),
    "",
  );
  const wikiLinks = [...withoutFormOf.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g)].map(
    (match) => cleanWikiText(match[2] ?? match[1]),
  );
  // Non-English entries sometimes gloss with {{l|en|fragile}} instead of [[fragile]].
  const templateLinks = [
    ...withoutFormOf.matchAll(/\{\{(?:l|link|m|mention|ll)\|en\|([^|}]+)/gi),
  ].map((match) => cleanWikiText(match[1]));
  return [...wikiLinks, ...templateLinks]
    .filter((text) => text && !text.includes(":") && text.length <= 48)
    .map((text) =>
      new RegExp(`to\\s+(?:\\[\\[${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b|\\{\\{(?:l|link|m|mention)\\|en\\|${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i").test(
        withoutFormOf,
      )
        ? `to ${text}`
        : text,
    );
}

function glossesFromDefinitionLine(line: string): AcceptedAnswer[] {
  const context = labelContext(line);
  const links = glossLinksFromLine(line);
  const unique = dedupeAnswers(links.map((text) => ({ text, context }))).slice(0, 4);
  if (unique.length > 0) return unique;
  const plain = cleanWikiText(line.replace(/^#+\s*/, ""));
  if (plain && plain.length <= 40 && !plain.includes("{")) {
    return context ? [{ text: plain, context }] : [{ text: plain }];
  }
  return [];
}

/**
 * Citation glosses from a POS block, including nested `##` under label-only `#`
 * parents. Prefers modern/standard senses; dialectal / obsolete / Middle Polish /
 * regional (etc.) only when nothing else is available. Never uses altform/form-of
 * `t=` glosses.
 */
function firstGloss(section: string): AcceptedAnswer[] {
  let groupMarked = false;
  let markedFallback: AcceptedAnswer[] = [];
  for (const line of section.split("\n")) {
    if (!isDefinitionLine(line)) continue;
    const depth = /^(#+)/.exec(line)?.[1].length ?? 0;
    if (depth === 1) {
      groupMarked = lineIsMarkedSense(line);
      if (isLabelOnlySenseHeader(line)) continue;
    }
    if (isFormOfTemplateLine(line) || isFormOfProseLine(line)) continue;
    const answers = glossesFromDefinitionLine(line);
    if (answers.length === 0) continue;
    const marked = groupMarked || lineIsMarkedSense(line);
    if (marked) {
      if (markedFallback.length === 0) markedFallback = answers;
      continue;
    }
    return answers;
  }
  return markedFallback;
}

function genderFrom(params: string): string | undefined {
  for (const token of params.split("|")) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const value = trimmed.includes("=") ? trimmed.split("=").slice(1).join("=").trim() : trimmed;
    if (GENDER[value]) return GENDER[value];
  }
  return undefined;
}

function readableQual(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = raw.split("|")[0].trim();
  if (!text || /[♂♀]/.test(text) || text.length > 40) return undefined;
  return text;
}

function joinContext(gender: string | undefined, qual: string | undefined): string | undefined {
  const parts = [gender, qual].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" · ") : undefined;
}

function pinyinFromParams(params: string): string | undefined {
  const match = /(?:^|\|)tr=([^}|]+)/.exec(params);
  if (!match) return undefined;
  const tr = match[1].trim();
  if (!tr || !/[A-Za-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüÜ]/.test(tr)) return undefined;
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(tr)) return undefined;
  return tr.split(/[,;/]/)[0]?.trim() || undefined;
}

export function parseTranslationList(chunk: string): AcceptedAnswer[] {
  const pattern = /\{\{(?:tt|t)\+?\|([a-z]{2,3})\|([^|}]+)([^}]*)\}\}/g;
  const answers: AcceptedAnswer[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(chunk))) {
    const between = chunk.slice(cursor, match.index);
    const end = match.index + match[0].length;
    const qualAfter = /^\s*\{\{(?:q|qual|qualifier)\|([^}]+)\}\}/.exec(chunk.slice(end));
    const qualBefore = /\{\{(?:q|qual|qualifier)\|([^}]+)\}\}\s*$/.exec(between);
    const text = cleanWikiText(match[2]);
    const qual = readableQual(qualAfter?.[1] ?? qualBefore?.[1]);
    const skip = Boolean(qual && /humorous|archaic|obsolete|rare|dated/i.test(qual));
    const traditional = /(?:^|\|)sc=Hant(?:\||$)/.test(match[3] ?? "");
    if (
      !skip &&
      !traditional &&
      text &&
      !text.includes("{") &&
      text.length <= 48 &&
      !text.includes(":")
    ) {
      const code = match[1];
      const pinyin = code === "zh" ? pinyinFromParams(match[3] ?? "") : undefined;
      const gender = genderFrom(match[3]);
      const context =
        pinyin && gender ? `${pinyin} · ${gender}` : pinyin || joinContext(gender, qual);
      answers.push(context ? { text, context } : { text });
      if (pinyin && pinyin.toLowerCase() !== text.toLowerCase()) {
        answers.push({ text: pinyin, context: "pinyin" });
      }
    }
    cursor = end + (qualAfter ? qualAfter[0].length : 0);
  }
  return dedupeAnswers(answers).slice(0, 6);
}

function translationBlock(section: string): string {
  const match = /^={3,}\s*Translations\s*={3,}\s*$/m.exec(section);
  if (!match) return "";
  const rest = section.slice(match.index + match[0].length);
  const nextHeading = /^={2,4}[^=]/m.exec(rest);
  const body = nextHeading ? rest.slice(0, nextHeading.index) : rest;
  const top = body.indexOf("{{trans-top");
  const fromTop = top >= 0 ? body.slice(top) : body;
  const bottom = fromTop.indexOf("{{trans-bottom}}");
  const second = top >= 0 ? fromTop.indexOf("{{trans-top", "{{trans-top".length) : -1;
  let end = fromTop.length;
  if (bottom >= 0) end = Math.min(end, bottom);
  if (second >= 0) end = Math.min(end, second);
  return fromTop.slice(0, end);
}

function firstTranslations(section: string): Partial<Record<LangCode, AcceptedAnswer[]>> {
  const block = translationBlock(section);
  if (!block) return {};
  const out: Partial<Record<LangCode, AcceptedAnswer[]>> = {};
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    const bullet =
      /^\*\s*([A-Za-z][A-Za-z -]*?):\s*(.*)$/.exec(trimmed) ||
      /^\*+:\s*([A-Za-z][A-Za-z -]*?):\s*(.*)$/.exec(trimmed);
    if (!bullet) continue;
    const code = NAME_TO_CODE[bullet[1].trim()];
    if (!code || out[code]?.length) continue;
    const answers = parseTranslationList(bullet[2]);
    if (answers.length) out[code] = answers;
  }
  return out;
}

function dedupeAnswers(answers: AcceptedAnswer[]): AcceptedAnswer[] {
  const seen = new Set<string>();
  const out: AcceptedAnswer[] = [];
  for (const item of answers) {
    const key = normalizeAnswer(item.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item.context ? { text: item.text.trim(), context: item.context } : { text: item.text.trim() });
  }
  return out;
}

export function parseLangEntry(wikitext: string, lang: LangCode): LangParse | null {
  const section = extractLanguageSection(wikitext, lang);
  if (section == null) return null;
  const { blocks, properNoun } = posBlocks(section);
  const first = blocks[0];
  const pos = first?.pos ?? "";
  const primaryBlock = first?.block ?? section;

  // Citation glosses: start with the first POS (incl. nested ##). A later
  // homograph form-of (kruchy → kruch, casa → casar) must not erase them.
  // Also merge glosses from complementary lemma POS (noun+verb, adj+adverb)
  // so a real multi-POS word keeps both meanings. Do NOT merge adj→noun
  // nominalizations (młody → young boy, dobry → B, mały → little man).
  const primaryGlosses = firstGloss(primaryBlock);
  const glosses = [...primaryGlosses];
  if (primaryGlosses.length > 0 && first) {
    for (const later of blocks.slice(1)) {
      if (!complementaryLemmaPos(first.pos, later.pos)) continue;
      const laterGlosses = firstGloss(later.block);
      // Skip form-of-only blocks (Spanish casa verb → casar).
      if (laterGlosses.length === 0) continue;
      for (const gloss of laterGlosses) glosses.push(gloss);
    }
  }
  const mergedGlosses = dedupeAnswers(glosses).slice(0, 6);

  // Form-of only when the first POS has no citation gloss. Search that block
  // so a later homograph cannot rewrite a real lemma.
  const formOfLemma =
    primaryGlosses.length > 0 ? undefined : findFormOf(primaryBlock, lang);
  const translations = firstTranslations(section);
  const hasTranslations = Object.values(translations).some((items) => items && items.length > 0);
  if (!pos && !formOfLemma && mergedGlosses.length === 0 && !hasTranslations) return null;
  return {
    pos: pos || "word",
    glosses: mergedGlosses,
    translations,
    formOfLemma,
    properNoun: properNoun || undefined,
  };
}
