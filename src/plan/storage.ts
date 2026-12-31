import { parseGoal, parsePlanPairKey } from "./goals";
import type { Goal, LedgerDoc, LedgerTuple, PlanStore } from "./types";

export const PLAN_STORAGE_KEY = "slowka-plan-v1";

export const LEDGER_SHARD_COUNT = 8;
export const LEDGER_DOC_CAP = 1500;

export function emptyPlanStore(): PlanStore {
  return { ledgers: {}, goals: {} };
}

export function parseLedgerTuple(value: unknown): LedgerTuple | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const importedAt = value[0];
  const learnedAt = value[1];
  if (typeof importedAt !== "number" || !Number.isFinite(importedAt) || importedAt < 0) return null;
  if (typeof learnedAt !== "number" || !Number.isFinite(learnedAt) || learnedAt < -1) return null;
  return [Math.floor(importedAt), Math.floor(learnedAt)];
}

export function parseLedgerDoc(value: unknown): LedgerDoc | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const wordsRaw = (value as { words?: unknown }).words;
  const updatedAt = (value as { updatedAt?: unknown }).updatedAt;
  if (!wordsRaw || typeof wordsRaw !== "object" || Array.isArray(wordsRaw)) return null;
  if (typeof updatedAt !== "string" || !updatedAt || updatedAt.length >= 40) return null;
  const words: Record<string, LedgerTuple> = {};
  for (const [wordId, tuple] of Object.entries(wordsRaw as Record<string, unknown>)) {
    if (!wordId || wordId.length > 80) continue;
    const parsed = parseLedgerTuple(tuple);
    if (parsed) words[wordId] = parsed;
  }
  return { words, updatedAt };
}

export function parsePlanStore(raw: string | null): PlanStore {
  if (!raw) return emptyPlanStore();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyPlanStore();
    const record = parsed as { ledgers?: unknown; goals?: unknown };
    const ledgers: Record<string, LedgerDoc> = {};
    const goals: Record<string, Goal> = {};
    if (record.ledgers && typeof record.ledgers === "object" && !Array.isArray(record.ledgers)) {
      for (const [key, value] of Object.entries(record.ledgers as Record<string, unknown>)) {
        if (!parsePlanPairKey(key)) continue;
        const doc = parseLedgerDoc(value);
        if (doc) ledgers[key] = doc;
      }
    }
    if (record.goals && typeof record.goals === "object" && !Array.isArray(record.goals)) {
      for (const [key, value] of Object.entries(record.goals as Record<string, unknown>)) {
        if (!parsePlanPairKey(key)) continue;
        const goal = parseGoal(value);
        if (goal) goals[key] = goal;
      }
    }
    return { ledgers, goals };
  } catch {
    return emptyPlanStore();
  }
}

function browserStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readPlanStore(storage: Pick<Storage, "getItem"> | null = browserStorage()): PlanStore {
  if (!storage) return emptyPlanStore();
  return parsePlanStore(storage.getItem(PLAN_STORAGE_KEY));
}

export function writePlanStore(
  store: PlanStore,
  storage: Pick<Storage, "setItem"> | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PLAN_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    // QuotaExceededError / private mode — keep in-memory state.
    return false;
  }
}

/** Stable shard 0…7 for a word id (FNV-1a style, matching accuracy overflow hash). */
export function ledgerShardForId(wordId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < wordId.length; i += 1) {
    hash ^= wordId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % LEDGER_SHARD_COUNT;
}

export function progressDocId(remotePairId: string, shard: number): string {
  return `${remotePairId}_${shard}`;
}

/** Split a logical ledger into up to 8 remote shard docs (max 1500 words each). */
export function shardLedgerDoc(
  remotePairId: string,
  doc: LedgerDoc,
): Record<string, LedgerDoc> {
  const buckets: Record<string, Record<string, LedgerTuple>> = {};
  for (let shard = 0; shard < LEDGER_SHARD_COUNT; shard += 1) {
    buckets[progressDocId(remotePairId, shard)] = {};
  }
  const ids = Object.keys(doc.words).sort((a, b) => a.localeCompare(b));
  for (const id of ids) {
    const shard = ledgerShardForId(id);
    const docId = progressDocId(remotePairId, shard);
    const bucket = buckets[docId]!;
    if (Object.keys(bucket).length >= LEDGER_DOC_CAP) continue;
    bucket[id] = doc.words[id]!;
  }
  const out: Record<string, LedgerDoc> = {};
  for (const [docId, words] of Object.entries(buckets)) {
    if (Object.keys(words).length === 0) continue;
    out[docId] = { words, updatedAt: doc.updatedAt };
  }
  return out;
}

export function coalesceLedgerShards(docs: Iterable<LedgerDoc | null | undefined>): LedgerDoc | null {
  let words: Record<string, LedgerTuple> = {};
  let updatedAt = "";
  let any = false;
  for (const doc of docs) {
    if (!doc) continue;
    any = true;
    words = { ...words };
    for (const [id, tuple] of Object.entries(doc.words)) {
      const prev = words[id];
      if (!prev) {
        words[id] = tuple;
        continue;
      }
      words[id] = [
        Math.min(prev[0], tuple[0]),
        prev[1] === -1 ? tuple[1] : tuple[1] === -1 ? prev[1] : Math.min(prev[1], tuple[1]),
      ];
    }
    if (doc.updatedAt > updatedAt) updatedAt = doc.updatedAt;
  }
  if (!any) return null;
  return { words, updatedAt: updatedAt || new Date().toISOString() };
}
