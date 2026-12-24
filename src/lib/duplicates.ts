import {
  formCitation,
  formsMatchCitation,
  normalizePos,
  type LemmaIndex,
} from "./lemma";
import { customWordsForPair, type CustomWord } from "./customWords";
import type { LangPair } from "./languages";
import type { Form, LangCode } from "../types";

export { duplicateContentKey } from "./lemma";

export type DuplicateHit = {
  kind: "custom";
  id: string;
  /** Citation shown in the message, usually the matched language form. */
  display: string;
  lang: LangCode;
  word?: CustomWord;
};

/**
 * Find an existing My-words card for this pair that already has the
 * same canonical citation in `lang` with the same part of speech.
 * Built-in / base deck cards are not treated as duplicates — users may
 * add a personal copy of a bundled word.
 */
export function findDuplicateWord(opts: {
  lang: LangCode;
  citation: string;
  pos: string;
  pair: LangPair;
  customWords: CustomWord[];
  /** Kept for call-site compatibility; built-in deck is not checked. */
  deck?: unknown;
  excludeId?: string;
  lemmaIndex?: LemmaIndex | null;
}): DuplicateHit | null {
  const citation = opts.citation.trim();
  if (!citation) return null;
  const pos = normalizePos(opts.pos);
  const mine = customWordsForPair(opts.customWords, opts.pair[0], opts.pair[1]);

  for (const word of mine) {
    if (opts.excludeId && word.id === opts.excludeId) continue;
    if (normalizePos(word.pos) !== pos) continue;
    if (!formsMatchCitation(opts.lang, word.forms[opts.lang], citation, opts.lemmaIndex)) continue;
    return {
      kind: "custom",
      id: word.id,
      display: formCitation(word.forms[opts.lang]) || citation,
      lang: opts.lang,
      word,
    };
  }

  return null;
}

/**
 * After lookup / edit, check the source language form (and optionally both
 * pair languages) against My words only.
 */
export function findDraftDuplicate(opts: {
  forms: Partial<Record<LangCode, Form>>;
  pos: string;
  pair: LangPair;
  /** Language the user typed in — checked first. */
  source: LangCode;
  customWords: CustomWord[];
  /** Kept for call-site compatibility; built-in deck is not checked. */
  deck?: unknown;
  excludeId?: string;
  lemmaIndex?: LemmaIndex | null;
}): DuplicateHit | null {
  const order: LangCode[] = [opts.source, ...opts.pair.filter((code) => code !== opts.source)];
  for (const lang of order) {
    const form = opts.forms[lang];
    const citation = formCitation(form);
    if (!citation) continue;
    const hit = findDuplicateWord({
      lang,
      citation,
      pos: opts.pos,
      pair: opts.pair,
      customWords: opts.customWords,
      excludeId: opts.excludeId,
      lemmaIndex: opts.lemmaIndex,
    });
    if (hit) return hit;
  }
  return null;
}
