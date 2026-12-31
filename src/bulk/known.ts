import { entriesForPair } from "../lib/deck";
import { customWordsForPair, toEntry, type CustomWord } from "../lib/customWords";
import { normalizeAnswer } from "../lib/match";
import type { Entry, Form, LangCode, LangPair } from "../types";

const ROMANIZATION_CONTEXT = new Set(["pinyin", "romanization"]);

function isRomanization(item: { text: string; context?: string }): boolean {
  const context = item.context?.trim().toLowerCase();
  if (context && ROMANIZATION_CONTEXT.has(context)) return true;
  return false;
}

/** Add source-language citation + accepted answers (skip pinyin/romanization). */
function addFormKeys(set: Set<string>, form: Form | undefined, lang: LangCode): void {
  if (!form) return;
  const citation = (form.accepted[0]?.text || form.text).trim();
  if (citation) {
    const key = normalizeAnswer(citation, lang);
    if (key) set.add(key);
  }
  for (const row of form.accepted) {
    if (isRomanization(row)) continue;
    const key = normalizeAnswer(row.text, lang);
    if (key) set.add(key);
  }
  // Also index the display text when it differs (slash-joined variants).
  for (const part of form.text.split(/[/|,]/)) {
    const key = normalizeAnswer(part, lang);
    if (key) set.add(key);
  }
}

/**
 * Known surfaces for a language pair: citations and accepted answers in the
 * source language from the pair's built-in deck (both directions) plus My words.
 *
 * Uses normalizeAnswer — never foldLemmaKey (schön ≠ schon).
 * A word in a language pack but not this pair's deck is NOT known.
 */
export function buildKnownSet(
  deck: Entry[],
  myWords: CustomWord[],
  pair: LangPair,
  source: LangCode,
): Set<string> {
  const [a, b] = pair;
  const known = new Set<string>();

  // entriesForPair is direction-sensitive for ranking; union both directions
  // so every card that has both languages counts.
  const forward = entriesForPair(deck, a, b);
  const reverse = a === b ? [] : entriesForPair(deck, b, a);
  const seenIds = new Set<string>();
  for (const entry of [...forward, ...reverse]) {
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    addFormKeys(known, entry.forms[source], source);
  }

  for (const word of customWordsForPair(myWords, a, b)) {
    const entry = toEntry(word);
    addFormKeys(known, entry.forms[source], source);
  }

  return known;
}

export function isKnownSurface(known: Set<string>, text: string, lang: LangCode): boolean {
  const key = normalizeAnswer(text, lang);
  return Boolean(key && known.has(key));
}
