import { formText } from "../lib/deck";
import type { Entry, LangCode } from "../types";
import {
  combinePairStat,
  isKnownPair,
  isManualPair,
  isWeak,
  type WordStat,
} from "./stats";

/** Ignore one-off misses when ranking hardest words. */
export const HARDEST_MIN_ATTEMPTS = 3;

/** Cap the hardest-words list so the progress screen stays scannable. */
export const HARDEST_LIMIT = 15;

export type PairProgressCounts = {
  total: number;
  /** Pair-known: manual mark OR last two combined answers correct. */
  known: number;
  /** Practiced at least once on the unordered pair, but not known yet. */
  learning: number;
  /** No attempts and not marked known. */
  unpracticed: number;
  /** Known via the manual Mark known flag (either direction). */
  knownManual: number;
  /** Known from answering only (not manually marked). */
  knownEarned: number;
  /** Combined-pair stats that fail the weak threshold. */
  weak: number;
};

export type HardestWord = {
  id: string;
  prompt: string;
  answer: string;
  correct: number;
  attempts: number;
  /** Lifetime accuracy on the combined pair (correct / attempts). */
  accuracy: number;
  weak: boolean;
  custom: boolean;
};

function pairStat(
  id: string,
  forward: ReadonlyMap<string, WordStat>,
  reverse: ReadonlyMap<string, WordStat>,
): WordStat | undefined {
  return combinePairStat(forward.get(id), reverse.get(id));
}

/**
 * Count known / learning / unpracticed for every card in the pair deck.
 * Uses the same pair-level known rule as sentence quiz (`isKnownPair`).
 */
export function summarizePairProgress(
  entries: readonly { id: string }[],
  forward: ReadonlyMap<string, WordStat>,
  reverse: ReadonlyMap<string, WordStat>,
): PairProgressCounts {
  let known = 0;
  let learning = 0;
  let unpracticed = 0;
  let knownManual = 0;
  let knownEarned = 0;
  let weak = 0;

  for (const entry of entries) {
    const fwd = forward.get(entry.id);
    const rev = reverse.get(entry.id);
    const combined = combinePairStat(fwd, rev);
    const attempts = combined?.attempts ?? 0;
    const knownPair = isKnownPair(fwd, rev);

    if (knownPair) {
      known += 1;
      if (isManualPair(fwd, rev)) knownManual += 1;
      else knownEarned += 1;
    } else if (attempts > 0) {
      learning += 1;
    } else {
      unpracticed += 1;
    }

    if (isWeak(combined)) weak += 1;
  }

  return {
    total: entries.length,
    known,
    learning,
    unpracticed,
    knownManual,
    knownEarned,
    weak,
  };
}

/**
 * Rank practiced words by lowest combined-pair accuracy.
 * Requires `HARDEST_MIN_ATTEMPTS` so a single miss does not top the list;
 * ties break toward more misses, then more attempts, then id.
 */
export function hardestWords(
  entries: readonly Entry[],
  forward: ReadonlyMap<string, WordStat>,
  reverse: ReadonlyMap<string, WordStat>,
  from: LangCode,
  to: LangCode,
  options?: { minAttempts?: number; limit?: number },
): HardestWord[] {
  const minAttempts = options?.minAttempts ?? HARDEST_MIN_ATTEMPTS;
  const limit = options?.limit ?? HARDEST_LIMIT;
  const ranked: HardestWord[] = [];

  for (const entry of entries) {
    const combined = pairStat(entry.id, forward, reverse);
    if (!combined || combined.attempts < minAttempts) continue;
    const accuracy = combined.correct / combined.attempts;
    ranked.push({
      id: entry.id,
      prompt: formText(entry, from),
      answer: formText(entry, to),
      correct: combined.correct,
      attempts: combined.attempts,
      accuracy,
      weak: isWeak(combined),
      custom: Boolean(entry.custom),
    });
  }

  ranked.sort((a, b) => {
    if (a.accuracy !== b.accuracy) return a.accuracy - b.accuracy;
    const missA = a.attempts - a.correct;
    const missB = b.attempts - b.correct;
    if (missA !== missB) return missB - missA;
    if (a.attempts !== b.attempts) return b.attempts - a.attempts;
    return a.id.localeCompare(b.id);
  });

  return ranked.slice(0, Math.max(0, limit));
}

/** Width percentages for a stacked known / learning / unpracticed bar. */
export function progressBarSegments(counts: PairProgressCounts): {
  known: number;
  learning: number;
  unpracticed: number;
} {
  const total = counts.total;
  if (total <= 0) return { known: 0, learning: 0, unpracticed: 0 };
  return {
    known: (counts.known / total) * 100,
    learning: (counts.learning / total) * 100,
    unpracticed: (counts.unpracticed / total) * 100,
  };
}

export function formatAccuracyPercent(accuracy: number): string {
  if (!Number.isFinite(accuracy)) return "0%";
  return `${Math.round(accuracy * 100)}%`;
}
