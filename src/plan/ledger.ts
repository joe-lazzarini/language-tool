import { isEligiblePair } from "../sentence/vocab";
import type { WordStat } from "../accuracy/stats";
import type { LedgerDoc, LedgerTuple } from "./types";

/** Combined-pair eligibility: known and not weak. */
export function learned(stat: WordStat | undefined): boolean {
  return isEligiblePair(stat, undefined);
}

/**
 * Update one ledger row around a graded answer.
 * `before` / `after` are the COMBINED unordered-pair stats.
 */
export function observeAnswer(
  entry: LedgerTuple | undefined,
  before: WordStat | undefined,
  after: WordStat | undefined,
  now: number,
): LedgerTuple {
  const importedAt = entry ? entry[0] : before === undefined ? now : 0;
  const existingLearned = entry ? entry[1] : -1;
  if (existingLearned !== -1) return [importedAt, existingLearned];
  if (learned(before)) {
    // Pre-tracking learned word slipping into view: freeze as 0 when import
    // was also before tracking, else use lastSeen so relearning never looks new.
    return [importedAt, importedAt > 0 ? before!.lastSeen : 0];
  }
  if (learned(after)) return [importedAt, now];
  return [importedAt, -1];
}

/**
 * After a cross-device stat merge, a word can be currently learned while the
 * ledger still says learnedAt = -1. Stamp the latest lastSeen once.
 */
export function reconcile(entry: LedgerTuple, combined: WordStat | undefined): LedgerTuple {
  const [importedAt, learnedAt] = entry;
  if (importedAt > 0 && learnedAt === -1 && learned(combined) && combined) {
    return [importedAt, combined.lastSeen];
  }
  return entry;
}

/** Minimum of values that are not -1; -1 only when every input is -1. */
export function mergeLedgerField(a: number, b: number): number {
  if (a === -1) return b;
  if (b === -1) return a;
  return Math.min(a, b);
}

export function mergeLedgerEntries(a: LedgerTuple | undefined, b: LedgerTuple | undefined): LedgerTuple | undefined {
  if (!a) return b;
  if (!b) return a;
  return [mergeLedgerField(a[0], b[0]), mergeLedgerField(a[1], b[1])];
}

/** Commutative, idempotent merge of two pair ledgers. */
export function mergeLedger(local: LedgerDoc | undefined, remote: LedgerDoc | undefined): LedgerDoc | undefined {
  if (!local) return remote;
  if (!remote) return local;
  const words: Record<string, LedgerTuple> = {};
  const ids = new Set([...Object.keys(local.words), ...Object.keys(remote.words)]);
  for (const id of ids) {
    const merged = mergeLedgerEntries(local.words[id], remote.words[id]);
    if (merged) words[id] = merged;
  }
  const updatedAt = local.updatedAt >= remote.updatedAt ? local.updatedAt : remote.updatedAt;
  return { words, updatedAt };
}

export function putLedgerWord(
  doc: LedgerDoc | undefined,
  wordId: string,
  tuple: LedgerTuple,
  updatedAt: string,
): LedgerDoc {
  return {
    words: { ...(doc?.words ?? {}), [wordId]: tuple },
    updatedAt,
  };
}

export function emptyLedger(updatedAt = new Date().toISOString()): LedgerDoc {
  return { words: {}, updatedAt };
}
