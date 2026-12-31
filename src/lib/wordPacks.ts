import { parseStoredWord, toFirestoreWord, type CustomWord } from "./customWords";

/** Pack docs under users/{uid}/wordPacks/{shardId}. Meta uses {@link META_DOC_ID}. */
export const WORD_PACKS_COLLECTION = "wordPacks";
export const LEGACY_WORDS_COLLECTION = "words";
export const META_DOC_ID = "meta";

/**
 * 16 shards hold 5000 typical cards well under the 1 MiB doc limit
 * (~170 KB/shard for a large multi-language card; ~90 KB for a modest pair).
 * Rules allow up to 500 keys and ~900 KB so there is headroom before a reshard.
 */
export const DEFAULT_SHARD_COUNT = 16;
export const MAX_WORDS_PER_PACK = 500;
export const MAX_PACK_BYTES = 900_000;
export const WORD_PACK_SCHEMA_VERSION = 1 as const;

export type WordPackDoc = {
  words: Record<string, CustomWord>;
  updatedAt: string;
};

export type WordPackMeta = {
  shardCount: number;
  schemaVersion: typeof WORD_PACK_SCHEMA_VERSION;
};

/** Same FNV-1a as scopedWordId, exported for stable shard assignment. */
export function fnv1aNumber(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function shardIndex(wordId: string, shardCount = DEFAULT_SHARD_COUNT): number {
  const count = Math.max(1, Math.floor(shardCount));
  return fnv1aNumber(wordId) % count;
}

export function shardDocId(wordId: string, shardCount = DEFAULT_SHARD_COUNT): string {
  return String(shardIndex(wordId, shardCount));
}

export function isShardDocId(id: string): boolean {
  return /^\d+$/.test(id);
}

export function parseWordPackMeta(value: unknown): WordPackMeta | null {
  if (!value || typeof value !== "object") return null;
  const shardCount = (value as { shardCount?: unknown }).shardCount;
  const schemaVersion = (value as { schemaVersion?: unknown }).schemaVersion;
  if (typeof shardCount !== "number" || !Number.isInteger(shardCount) || shardCount < 1 || shardCount > 256) {
    return null;
  }
  if (schemaVersion !== WORD_PACK_SCHEMA_VERSION) return null;
  return { shardCount, schemaVersion: WORD_PACK_SCHEMA_VERSION };
}

export function parseWordPack(value: unknown): WordPackDoc | null {
  if (!value || typeof value !== "object") return null;
  const rawWords = (value as { words?: unknown }).words;
  const updatedAt = (value as { updatedAt?: unknown }).updatedAt;
  if (!rawWords || typeof rawWords !== "object" || Array.isArray(rawWords)) return null;
  if (typeof updatedAt !== "string" || !updatedAt || updatedAt.length >= 40) return null;
  const words: Record<string, CustomWord> = {};
  for (const [id, entry] of Object.entries(rawWords)) {
    const parsed = parseStoredWord(
      entry && typeof entry === "object" ? { ...(entry as object), id } : entry,
    );
    if (parsed) words[parsed.id] = parsed;
  }
  return { words, updatedAt };
}

/** Prefer the newer updatedAt; equal timestamps keep the incoming value. */
export function pickNewerWord(current: CustomWord | undefined, incoming: CustomWord): CustomWord {
  if (!current) return toFirestoreWord(incoming);
  if (incoming.updatedAt >= current.updatedAt) return toFirestoreWord(incoming);
  return current;
}

export function mergeWordIntoMap(
  map: Record<string, CustomWord>,
  word: CustomWord,
): Record<string, CustomWord> {
  const next = { ...map };
  next[word.id] = pickNewerWord(map[word.id], word);
  return next;
}

/** Per-word last-writer-wins by updatedAt. */
export function mergeWordMaps(
  base: Record<string, CustomWord>,
  incoming: Record<string, CustomWord>,
): Record<string, CustomWord> {
  let next = { ...base };
  for (const word of Object.values(incoming)) {
    next = mergeWordIntoMap(next, word);
  }
  return next;
}

export function removeWordsFromMap(
  map: Record<string, CustomWord>,
  ids: Iterable<string>,
): Record<string, CustomWord> {
  const next = { ...map };
  for (const id of ids) delete next[id];
  return next;
}

export function unpackWordsFromPacks(
  packs: Iterable<WordPackDoc | null | undefined>,
): CustomWord[] {
  const byId = new Map<string, CustomWord>();
  for (const pack of packs) {
    if (!pack) continue;
    for (const word of Object.values(pack.words)) {
      const current = byId.get(word.id);
      byId.set(word.id, pickNewerWord(current, word));
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function groupWordsByShard(
  words: CustomWord[],
  shardCount = DEFAULT_SHARD_COUNT,
): Map<string, CustomWord[]> {
  const groups = new Map<string, CustomWord[]>();
  for (const word of words) {
    const id = shardDocId(word.id, shardCount);
    const list = groups.get(id);
    if (list) list.push(word);
    else groups.set(id, [word]);
  }
  return groups;
}

export function groupIdsByShard(
  ids: string[],
  shardCount = DEFAULT_SHARD_COUNT,
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const wordId of ids) {
    const id = shardDocId(wordId, shardCount);
    const list = groups.get(id);
    if (list) list.push(wordId);
    else groups.set(id, [wordId]);
  }
  return groups;
}

/**
 * Which pack docs a batch write would touch. Used by tests and callers that
 * want to assert write amplification (e.g. 500 words → ≤ shardCount docs).
 */
export function affectedShardIds(
  words: CustomWord[],
  shardCount = DEFAULT_SHARD_COUNT,
): string[] {
  return [...groupWordsByShard(words, shardCount).keys()].sort((a, b) => Number(a) - Number(b));
}

export function packDocPayload(
  words: Record<string, CustomWord>,
  updatedAt = new Date().toISOString(),
): { words: Record<string, CustomWord>; updatedAt: string } {
  const packed: Record<string, CustomWord> = {};
  for (const [id, word] of Object.entries(words)) {
    packed[id] = toFirestoreWord(word);
  }
  return { words: packed, updatedAt };
}

export function metaDocPayload(shardCount = DEFAULT_SHARD_COUNT): WordPackMeta {
  return { shardCount, schemaVersion: WORD_PACK_SCHEMA_VERSION };
}

/** Estimate JSON size of a pack payload (UTF-8 ≈ JS string length for this data). */
export function estimatePackBytes(words: Record<string, CustomWord>): number {
  return JSON.stringify(packDocPayload(words, "2020-01-01T00:00:00.000Z")).length;
}

/**
 * Merge legacy one-doc-per-word cards into an in-memory pack map (LWW).
 * Idempotent: running twice with the same legacy set does not change the result.
 */
export function mergeLegacyIntoPacks(
  packs: Map<string, Record<string, CustomWord>>,
  legacy: CustomWord[],
  shardCount = DEFAULT_SHARD_COUNT,
): Map<string, Record<string, CustomWord>> {
  const next = new Map(packs);
  for (const [shardId, words] of groupWordsByShard(legacy.map(toFirestoreWord), shardCount)) {
    const current = next.get(shardId) ?? {};
    next.set(
      shardId,
      mergeWordMaps(
        current,
        Object.fromEntries(words.map((word) => [word.id, word])),
      ),
    );
  }
  return next;
}

/**
 * Apply concurrent shard edits the way account transactions do: merge incoming
 * words with LWW, then drop delete ids.
 */
export function applyShardMutation(
  current: Record<string, CustomWord>,
  incoming: CustomWord[],
  removeIds: string[] = [],
): Record<string, CustomWord> {
  let next = mergeWordMaps(
    current,
    Object.fromEntries(incoming.map((word) => [word.id, toFirestoreWord(word)])),
  );
  if (removeIds.length > 0) next = removeWordsFromMap(next, removeIds);
  return next;
}
