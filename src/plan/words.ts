import { softRepeatsBundled, toEntry } from "../lib/customWords";
import type { CustomWord, Entry } from "../types";
import type { LedgerDoc, LedgerTuple } from "./types";

export type PlanWord = {
  /** Canonical id used in the ledger (deck id when a custom soft-repeats it). */
  id: string;
  /** CustomWord.createdAt as epoch ms, when a custom card is this word (or soft-repeats it). */
  customCreatedAtMs?: number;
};

/**
 * Words of an unordered pair: deck cards plus custom cards, counting a
 * softRepeatsBundled custom copy as the same word as its deck card.
 */
export function listPairWords(deckEntries: readonly Entry[], pairWords: readonly CustomWord[]): PlanWord[] {
  const byId = new Map<string, PlanWord>();
  for (const entry of deckEntries) {
    if (!entry.id) continue;
    byId.set(entry.id, { id: entry.id });
  }

  for (const custom of pairWords) {
    if (!custom.id) continue;
    const asEntry = toEntry(custom);
    const createdAtMs = Date.parse(custom.createdAt);
    const customMs = Number.isFinite(createdAtMs) ? createdAtMs : undefined;
    let matched: Entry | undefined;
    for (const deck of deckEntries) {
      if (softRepeatsBundled(asEntry, deck)) {
        matched = deck;
        break;
      }
    }
    if (matched) {
      const existing = byId.get(matched.id) ?? { id: matched.id };
      if (customMs !== undefined) {
        existing.customCreatedAtMs =
          existing.customCreatedAtMs === undefined
            ? customMs
            : Math.min(existing.customCreatedAtMs, customMs);
      }
      byId.set(matched.id, existing);
      continue;
    }
    const existing = byId.get(custom.id);
    if (existing) {
      if (customMs !== undefined) {
        existing.customCreatedAtMs =
          existing.customCreatedAtMs === undefined
            ? customMs
            : Math.min(existing.customCreatedAtMs, customMs);
      }
      continue;
    }
    byId.set(custom.id, { id: custom.id, customCreatedAtMs: customMs });
  }

  return [...byId.values()];
}

/**
 * Effective importedAt for reporting.
 * custom → createdAt; deck → ledger (0 / missing = before tracking);
 * both → earliest *real* timestamp (0 is a sentinel, not a time).
 */
export function effectiveImportedAt(tuple: LedgerTuple | undefined, customCreatedAtMs?: number): number {
  const ledgerImported = tuple ? tuple[0] : undefined;
  const realLedger = ledgerImported !== undefined && ledgerImported > 0 ? ledgerImported : undefined;
  if (realLedger !== undefined && customCreatedAtMs !== undefined) {
    return Math.min(realLedger, customCreatedAtMs);
  }
  if (customCreatedAtMs !== undefined) return customCreatedAtMs;
  if (realLedger !== undefined) return realLedger;
  // No real timestamp: before-tracking sentinel (or missing → 0).
  return 0;
}

/**
 * Effective learnedAt for reporting. No ledger entry counts as before tracking
 * when the word is currently learned, otherwise not yet (-1).
 */
export function effectiveLearnedAt(
  tuple: LedgerTuple | undefined,
  currentlyLearned: boolean,
): number {
  if (tuple) return tuple[1];
  return currentlyLearned ? 0 : -1;
}

export function ledgerTuple(doc: LedgerDoc | undefined, id: string): LedgerTuple | undefined {
  return doc?.words[id];
}
