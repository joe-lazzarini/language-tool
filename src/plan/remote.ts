import { firebaseConfigFrom } from "../lib/firebaseConfig";
import type { LangCode } from "../lib/languages";
import { mergeGoals, parseGoal, planPairKey, planRemotePairId, parseRemotePairId } from "./goals";
import { mergeLedger } from "./ledger";
import {
  coalesceLedgerShards,
  parseLedgerDoc,
  progressDocId,
  shardLedgerDoc,
  LEDGER_SHARD_COUNT,
} from "./storage";
import type { Goal, LedgerDoc, PlanStore } from "./types";

type FirestoreModule = typeof import("firebase/firestore");

async function context(): Promise<{ db: import("firebase/firestore").Firestore; firestore: FirestoreModule } | null> {
  const config = firebaseConfigFrom(import.meta.env);
  if (!config) return null;
  const [{ getApp, getApps, initializeApp }, firestore] = await Promise.all([
    import("firebase/app"),
    import("firebase/firestore"),
  ]);
  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  return { db: firestore.getFirestore(app), firestore };
}

export type RemotePlan = {
  ledgers: Record<string, LedgerDoc>;
  goals: Record<string, Goal>;
};

export async function loadRemotePlan(uid: string): Promise<RemotePlan> {
  const ctx = await context();
  if (!ctx) return { ledgers: {}, goals: {} };

  const [goalSnap, progressSnap] = await Promise.all([
    ctx.firestore.getDocs(ctx.firestore.collection(ctx.db, "users", uid, "goals")),
    ctx.firestore.getDocs(ctx.firestore.collection(ctx.db, "users", uid, "progress")),
  ]);

  const goals: Record<string, Goal> = {};
  for (const item of goalSnap.docs) {
    const parsed = parseRemotePairId(item.id);
    if (!parsed || parsed.shard !== null) continue;
    const goal = parseGoal(item.data());
    if (!goal) continue;
    const key = planPairKey(parsed.pair[0], parsed.pair[1]);
    if (key) goals[key] = goal;
  }

  const shardsByPair = new Map<string, LedgerDoc[]>();
  for (const item of progressSnap.docs) {
    const parsed = parseRemotePairId(item.id);
    if (!parsed || parsed.shard === null) continue;
    const doc = parseLedgerDoc(item.data());
    if (!doc) continue;
    const key = planPairKey(parsed.pair[0], parsed.pair[1]);
    if (!key) continue;
    const list = shardsByPair.get(key) ?? [];
    list.push(doc);
    shardsByPair.set(key, list);
  }

  const ledgers: Record<string, LedgerDoc> = {};
  for (const [key, shards] of shardsByPair) {
    const merged = coalesceLedgerShards(shards);
    if (merged) ledgers[key] = merged;
  }

  return { ledgers, goals };
}

export function mergeRemotePlan(local: PlanStore, remote: RemotePlan): PlanStore {
  const ledgers: Record<string, LedgerDoc> = {};
  const goals: Record<string, Goal> = {};
  const ledgerKeys = new Set([...Object.keys(local.ledgers), ...Object.keys(remote.ledgers)]);
  for (const key of ledgerKeys) {
    const merged = mergeLedger(local.ledgers[key], remote.ledgers[key]);
    if (merged && Object.keys(merged.words).length > 0) ledgers[key] = merged;
  }
  const goalKeys = new Set([...Object.keys(local.goals), ...Object.keys(remote.goals)]);
  for (const key of goalKeys) {
    const merged = mergeGoals(local.goals[key], remote.goals[key]);
    if (merged) goals[key] = merged;
  }
  return { ledgers, goals };
}

export async function persistRemoteGoal(uid: string, from: LangCode, to: LangCode, goal: Goal): Promise<void> {
  const ctx = await context();
  if (!ctx) return;
  const id = planRemotePairId(from, to);
  if (!id) return;
  const ref = ctx.firestore.doc(ctx.db, "users", uid, "goals", id);
  await ctx.firestore.setDoc(ref, goal);
}

export async function persistRemoteLedger(
  uid: string,
  from: LangCode,
  to: LangCode,
  doc: LedgerDoc,
): Promise<void> {
  const ctx = await context();
  if (!ctx) return;
  const pairId = planRemotePairId(from, to);
  if (!pairId) return;

  const planned = shardLedgerDoc(pairId, doc);
  const ops: Promise<void>[] = [];
  for (let shard = 0; shard < LEDGER_SHARD_COUNT; shard += 1) {
    const docId = progressDocId(pairId, shard);
    const ref = ctx.firestore.doc(ctx.db, "users", uid, "progress", docId);
    const body = planned[docId];
    if (!body) {
      ops.push(ctx.firestore.deleteDoc(ref).catch(() => undefined));
      continue;
    }
    ops.push(ctx.firestore.setDoc(ref, body));
  }
  await Promise.all(ops);
}
