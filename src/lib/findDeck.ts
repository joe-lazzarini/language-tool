import { normalizeAnswer } from "./match";
import type { Entry, Form, LangCode } from "../types";

function rankOf(entry: Entry, lang: LangCode): number {
  const direct = entry.ranks[lang];
  if (direct != null) return direct;
  let best = Number.MAX_SAFE_INTEGER;
  for (const value of Object.values(entry.ranks)) {
    if (typeof value === "number" && value < best) best = value;
  }
  return best;
}

type RankedHit = { entry: Entry; score: number; rank: number };

/** Precomputed normalizeAnswer → best entry, per language. Keyed by the deck array. */
const deckLookupCache = new WeakMap<readonly Entry[], Map<LangCode, Map<string, RankedHit>>>();

function buildDeckLookup(entries: readonly Entry[]): Map<LangCode, Map<string, RankedHit>> {
  const byLang = new Map<LangCode, Map<string, RankedHit>>();

  const consider = (lang: LangCode, needle: string, entry: Entry, score: number) => {
    if (!needle) return;
    let map = byLang.get(lang);
    if (!map) {
      map = new Map();
      byLang.set(lang, map);
    }
    const rank = rankOf(entry, lang);
    const prev = map.get(needle);
    if (!prev || score < prev.score || (score === prev.score && rank < prev.rank)) {
      map.set(needle, { entry, score, rank });
    }
  };

  for (const entry of entries) {
    if (entry.custom) continue;
    for (const [code, form] of Object.entries(entry.forms) as [LangCode, Form | undefined][]) {
      if (!form) continue;
      const textKey = normalizeAnswer(form.text, code);
      if (textKey) consider(code, textKey, entry, 0);
      for (const part of form.text.split(/[/|,]/)) {
        const key = normalizeAnswer(part, code);
        if (key && key !== textKey) consider(code, key, entry, 1);
      }
      form.accepted.forEach((item, index) => {
        const key = normalizeAnswer(item.text, code);
        if (!key) return;
        consider(code, key, entry, index === 0 ? 2 : 3);
      });
    }
  }
  return byLang;
}

/** Best bundled card for a word typed in one language. Headwords beat gloss-only hits. */
export function findDeckEntry(entries: readonly Entry[], lang: LangCode, query: string): Entry | null {
  const needle = normalizeAnswer(query, lang);
  if (!needle) return null;
  let cached = deckLookupCache.get(entries);
  if (!cached) {
    cached = buildDeckLookup(entries);
    deckLookupCache.set(entries, cached);
  }
  return cached.get(lang)?.get(needle)?.entry ?? null;
}
