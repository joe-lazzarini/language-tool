import { languageByCode, type LangCode } from "./languages";
import { foldPinyin, looksLikePinyin } from "./pinyin";
import type { AcceptedAnswer } from "../types";

export type AnswerLike = string | AcceptedAnswer;

const DEFAULT_PREFIXES = ["to ", "a ", "an ", "the "] as const;

export function answerText(item: AnswerLike): string {
  return typeof item === "string" ? item : item.text;
}

/** Case-insensitive, Unicode-normalized comparison with trimmed whitespace.
 *  The default locale is pl-PL, which also lowercases German ä ö ü.
 *  Pass a language to apply that language's diacritic rules.
 */
export function normalizeAnswer(value: string, lang?: LangCode): string {
  const locale = lang ? languageByCode(lang).locale : "pl-PL";
  let next = value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase(locale);
  if (!lang) return next;
  const info = languageByCode(lang);
  next = applyDiacritics(next, info.diacritics);
  const folds: readonly (readonly [string, string])[] = info.foldChars;
  for (const [from, to] of folds) {
    if (from) next = next.replaceAll(from, to);
  }
  return next;
}

function applyDiacritics(value: string, mode: "required" | "strip-latin" | "strip"): string {
  if (mode === "required") return value;
  let out = "";
  for (const ch of value.normalize("NFD")) {
    if (/\p{M}/u.test(ch)) {
      if (mode === "strip") continue;
      const base = [...out].at(-1) ?? "";
      if (base && /\p{Script=Latin}/u.test(base)) continue;
    }
    out += ch;
  }
  return out.normalize("NFC");
}

function prefixesFor(lang?: LangCode): readonly string[] {
  if (!lang) return DEFAULT_PREFIXES;
  return languageByCode(lang).optionalPrefixes;
}

/**
 * English infinitive `to` is optional in both directions on word cards:
 * stored `to cool` accepts `cool`, and stored `cool` accepts `to cool`.
 *
 * Choice when POS is known: a stored answer that already starts with `to `
 * is treated as an infinitive, so the bare form is accepted regardless of POS.
 * A stored answer without `to` gets the extra `to …` form only when POS is
 * verb or unknown (`word` / empty). Known non-verb POS (noun, adjective, …)
 * does not accept `to <noun>`.
 *
 * Only a single leading `to` word is considered (case and extra spaces are
 * already folded by `normalizeAnswer`). `tomato`, `toast`, and a later `to`
 * in `get used to` are left alone. Other languages are unchanged. Sentence
 * quiz grading does not use this matcher.
 */
function isVerbOrUnknownPos(pos?: string): boolean {
  const normalized = (pos ?? "").trim().toLowerCase();
  return (
    !normalized ||
    normalized === "word" ||
    normalized === "unknown" ||
    normalized === "verb" ||
    normalized.startsWith("verb ")
  );
}

function allowEnglishInfinitiveTo(lang: LangCode | undefined, pos: string | undefined, stored: string): boolean {
  if (lang !== "en") return false;
  if (!stored || stored === "to" || stored.startsWith("to ")) return false;
  return isVerbOrUnknownPos(pos);
}

function addTarget(targets: Set<string>, raw: string, lang?: LangCode, pos?: string): void {
  const n = normalizeAnswer(raw, lang);
  if (!n) return;
  targets.add(n);
  for (const prefix of prefixesFor(lang)) {
    if (n.startsWith(prefix) && n.length > prefix.length) {
      targets.add(n.slice(prefix.length));
    }
  }
  if (allowEnglishInfinitiveTo(lang, pos, n)) {
    targets.add(`to ${n}`);
  }
  if (lang === "zh" && looksLikePinyin(raw)) {
    const folded = foldPinyin(raw);
    if (folded) targets.add(folded);
  }
}

function addZhContextTargets(targets: Set<string>, item: AnswerLike): void {
  if (typeof item === "string") return;
  const context = item.context?.trim();
  // "pinyin" marks a romanization accepted answer; it is not itself a reading.
  if (!context || context === "pinyin") return;
  // Hand / Wiktionary rows use "nǐ · informal" — only the reading before · counts.
  const reading = context.split(/\s*·\s*/u)[0]?.trim() ?? "";
  if (!reading || !looksLikePinyin(reading)) return;
  addTarget(targets, reading, "zh");
  const folded = foldPinyin(reading);
  if (folded) targets.add(folded);
}

/** Every string that should count as a correct typed answer. */
export function matchingTargets(
  expected: string,
  accepted: AnswerLike[] = [],
  lang?: LangCode,
  pos?: string,
): Set<string> {
  const targets = new Set<string>();
  addTarget(targets, expected, lang, pos);
  for (const item of accepted) {
    addTarget(targets, answerText(item), lang, pos);
    if (lang === "zh") addZhContextTargets(targets, item);
  }
  return targets;
}

export function isCorrectAnswer(
  given: string,
  expected: string,
  accepted: AnswerLike[] = [],
  lang?: LangCode,
  pos?: string,
): boolean {
  const user = normalizeAnswer(given, lang);
  if (!user) return false;
  const targets = matchingTargets(expected, accepted, lang, pos);
  if (targets.has(user)) return true;
  if (lang !== "zh") return false;
  const foldedUser = foldPinyin(given);
  if (!foldedUser) return false;
  if (targets.has(foldedUser)) return true;
  for (const target of targets) {
    if (foldPinyin(target) === foldedUser) return true;
  }
  return false;
}
