import { firebaseConfigFrom } from "../lib/firebaseConfig";
import { parseAccuracyDocData, type AccuracyStore } from "./storage";
import {
  docToStats,
  mergeStats,
  parseDirKey,
  parseRemoteDirKey,
  REMOTE_DOC_CAP,
  remoteDocIdsForDir,
  remoteOverflowShard,
  sameWords,
  statsToDoc,
  type AccuracyDoc,
  type WordStat,
} from "./stats";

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

export type RemoteAccuracyPlan = {
  /** Docs to setDoc (non-empty, content changed vs existing). */
  writes: Record<string, AccuracyDoc>;
  /** Existing docs to delete (empty direction, or emptied shard). */
  deletes: string[];
};

/**
 * Pick an overflow shard doc id with room under REMOTE_DOC_CAP.
 * Prefers `1 + hash(id) % 7`, then walks `_1`…`_7` so hash skew never
 * exceeds the Firestore per-doc word cap.
 */
function overflowDocWithRoom(
  dir: string,
  id: string,
  buckets: Record<string, Record<string, AccuracyDoc["words"][string]>>,
): string | null {
  const preferred = remoteOverflowShard(id);
  for (let offset = 0; offset < 7; offset += 1) {
    const shard = ((preferred - 1 + offset) % 7) + 1;
    const docId = `${dir}_${shard}`;
    if (Object.keys(buckets[docId]!).length < REMOTE_DOC_CAP) return docId;
  }
  return null;
}

/**
 * Sticky remote placement: ids already on the primary stay there; ids already
 * on a shard stay on that shard; brand-new ids fill the primary up to
 * REMOTE_DOC_CAP, then overflow to shard `1 + hash(id) % 7` (falling back to
 * the next shard with room so no doc exceeds REMOTE_DOC_CAP). Never moves an
 * id from one remote doc to another. Duplicates across existing docs are kept
 * on every doc that already held them when the id is still present.
 */
export function planRemoteAccuracyWrites(
  dir: string,
  next: AccuracyDoc,
  existing: Readonly<Record<string, AccuracyDoc | undefined>>,
): RemoteAccuracyPlan {
  if (!parseDirKey(dir)) return { writes: {}, deletes: [] };

  const docIds = remoteDocIdsForDir(dir);
  if (Object.keys(next.words).length === 0) {
    return {
      writes: {},
      deletes: docIds.filter((id) => Boolean(existing[id])),
    };
  }

  const keep = new Set(Object.keys(next.words));
  const primarySticky = new Set<string>();
  const shardSticky = new Map<string, Set<string>>(); // docId → word ids
  const primaryExisting = existing[dir];
  if (primaryExisting) {
    for (const id of Object.keys(primaryExisting.words)) {
      if (keep.has(id)) primarySticky.add(id);
    }
  }
  for (let shard = 1; shard <= 7; shard += 1) {
    const docId = `${dir}_${shard}`;
    const doc = existing[docId];
    if (!doc) continue;
    const set = new Set<string>();
    for (const id of Object.keys(doc.words)) {
      if (keep.has(id)) set.add(id);
    }
    shardSticky.set(docId, set);
  }

  const buckets: Record<string, Record<string, AccuracyDoc["words"][string]>> = {};
  for (const id of docIds) buckets[id] = {};

  for (const id of primarySticky) {
    buckets[dir]![id] = next.words[id]!;
  }
  for (const [docId, ids] of shardSticky) {
    for (const id of ids) {
      buckets[docId]![id] = next.words[id]!;
    }
  }

  const placed = new Set<string>([...primarySticky]);
  for (const ids of shardSticky.values()) {
    for (const id of ids) placed.add(id);
  }

  const remaining = [...keep].filter((id) => !placed.has(id)).sort((a, b) => a.localeCompare(b));
  for (const id of remaining) {
    if (Object.keys(buckets[dir]!).length < REMOTE_DOC_CAP) {
      buckets[dir]![id] = next.words[id]!;
      continue;
    }
    const shardDoc = overflowDocWithRoom(dir, id, buckets);
    if (!shardDoc) continue; // all remote slots full (e.g. sticky duplicates wasted capacity)
    buckets[shardDoc]![id] = next.words[id]!;
  }

  const writes: Record<string, AccuracyDoc> = {};
  const deletes: string[] = [];
  for (const docId of docIds) {
    const words = buckets[docId]!;
    const prev = existing[docId];
    if (Object.keys(words).length === 0) {
      if (prev) deletes.push(docId);
      continue;
    }
    const planned: AccuracyDoc = { words, updatedAt: next.updatedAt };
    if (!prev || !sameWords(prev, planned)) writes[docId] = planned;
  }
  return { writes, deletes };
}

/** Merge primary + overflow docs for one logical direction. */
export function mergeRemoteDirectionDocs(
  docs: Iterable<AccuracyDoc | null | undefined>,
): AccuracyDoc | null {
  let merged = new Map<string, WordStat>();
  let updatedAt = "";
  let any = false;
  for (const doc of docs) {
    if (!doc) continue;
    any = true;
    merged = mergeStats(merged, docToStats(doc));
    if (doc.updatedAt > updatedAt) updatedAt = doc.updatedAt;
  }
  if (!any || merged.size === 0) return null;
  return statsToDoc(merged, updatedAt || new Date().toISOString());
}

/**
 * Collapse a raw remote collection (primary + shard doc ids) into one logical
 * AccuracyStore keyed only by parseDirKey-valid directions.
 */
export function coalesceRemoteAccuracyStore(
  raw: Readonly<Record<string, AccuracyDoc>>,
): AccuracyStore {
  const byDir = new Map<string, AccuracyDoc[]>();
  for (const [id, doc] of Object.entries(raw)) {
    const ref = parseRemoteDirKey(id);
    if (!ref) continue;
    const list = byDir.get(ref.dir) ?? [];
    list.push(doc);
    byDir.set(ref.dir, list);
  }
  const store: AccuracyStore = {};
  for (const [dir, docs] of byDir) {
    const merged = mergeRemoteDirectionDocs(docs);
    if (merged) store[dir] = merged;
  }
  return store;
}

export async function loadRemoteAccuracy(uid: string): Promise<AccuracyStore> {
  const ctx = await context();
  if (!ctx) return {};
  const snap = await ctx.firestore.getDocs(ctx.firestore.collection(ctx.db, "users", uid, "accuracy"));
  const raw: Record<string, AccuracyDoc> = {};
  for (const item of snap.docs) {
    const ref = parseRemoteDirKey(item.id);
    if (!ref) continue;
    const doc = parseAccuracyDocData(item.data());
    if (doc) raw[item.id] = doc;
  }
  return coalesceRemoteAccuracyStore(raw);
}

async function loadExistingDirectionDocs(
  ctx: { db: import("firebase/firestore").Firestore; firestore: FirestoreModule },
  uid: string,
  dir: string,
): Promise<Record<string, AccuracyDoc | undefined>> {
  const existing: Record<string, AccuracyDoc | undefined> = {};
  await Promise.all(
    remoteDocIdsForDir(dir).map(async (docId) => {
      const snap = await ctx.firestore.getDoc(ctx.firestore.doc(ctx.db, "users", uid, "accuracy", docId));
      if (!snap.exists()) return;
      const parsed = parseAccuracyDocData(snap.data());
      if (parsed) existing[docId] = parsed;
    }),
  );
  return existing;
}

export async function persistRemoteAccuracy(uid: string, dir: string, doc: AccuracyDoc): Promise<void> {
  const ctx = await context();
  if (!ctx) return;
  if (!parseDirKey(dir)) return;

  const existing = await loadExistingDirectionDocs(ctx, uid, dir);
  const plan = planRemoteAccuracyWrites(dir, doc, existing);

  const ops: Promise<void>[] = [];
  for (const docId of plan.deletes) {
    ops.push(ctx.firestore.deleteDoc(ctx.firestore.doc(ctx.db, "users", uid, "accuracy", docId)));
  }
  for (const [docId, body] of Object.entries(plan.writes)) {
    ops.push(ctx.firestore.setDoc(ctx.firestore.doc(ctx.db, "users", uid, "accuracy", docId), body));
  }
  await Promise.all(ops);
}
