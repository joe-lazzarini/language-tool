import { describe, expect, it } from "vitest";
import {
  coalesceRemoteAccuracyStore,
  mergeRemoteDirectionDocs,
  planRemoteAccuracyWrites,
} from "./remote";
import {
  REMOTE_DOC_CAP,
  REMOTE_SHARD_COUNT,
  STAT_CAP,
  docToStats,
  parseDirKey,
  parseRemoteDirKey,
  remoteOverflowShard,
  statsToDoc,
  type AccuracyDoc,
  type StatTuple,
} from "./stats";

const STAMP = "2026-06-01T00:00:00.000Z";
const TUPLE: StatTuple = [1, 1, 100, 1, 1, 0];

function doc(ids: string[], updatedAt = STAMP): AccuracyDoc {
  const words: Record<string, StatTuple> = {};
  for (const id of ids) words[id] = TUPLE;
  return { words, updatedAt };
}

function allIds(count: number, prefix = "w"): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
}

describe("remote dir keys", () => {
  it("keeps parseDirKey on primary ids and rejects shard suffixes", () => {
    expect(parseDirKey("en_pl")).toEqual(["en", "pl"]);
    expect(parseDirKey("en_pl_1")).toBeNull();
    expect(parseDirKey("en_pl_7")).toBeNull();
    expect(parseRemoteDirKey("en_pl")).toEqual({ from: "en", to: "pl", shard: null, dir: "en_pl" });
    expect(parseRemoteDirKey("en_pl_3")).toEqual({ from: "en", to: "pl", shard: 3, dir: "en_pl" });
    expect(parseRemoteDirKey("en_pl_8")).toBeNull();
    expect(parseRemoteDirKey("en_en_1")).toBeNull();
  });

  it("places overflow shards stably in 1…7", () => {
    for (const id of ["a", "pl-103", "custom-long-id-xyz"]) {
      const shard = remoteOverflowShard(id);
      expect(shard).toBeGreaterThanOrEqual(1);
      expect(shard).toBeLessThanOrEqual(REMOTE_SHARD_COUNT);
      expect(remoteOverflowShard(id)).toBe(shard);
    }
  });
});

describe("planRemoteAccuracyWrites", () => {
  it("fills the primary first, then hashes overflow without moving sticky ids", () => {
    const ids = allIds(REMOTE_DOC_CAP + 20);
    const next = doc(ids);
    const first = planRemoteAccuracyWrites("en_de", next, {});
    expect(Object.keys(first.writes["en_de"]!.words)).toHaveLength(REMOTE_DOC_CAP);
    const overflow = Object.keys(first.writes).filter((id) => id !== "en_de");
    expect(overflow.length).toBeGreaterThan(0);
    for (const docId of overflow) {
      expect(docId).toMatch(/^en_de_[1-7]$/);
      expect(Object.keys(first.writes[docId]!.words).length).toBeLessThanOrEqual(REMOTE_DOC_CAP);
    }
    const placed = new Set(
      Object.values(first.writes).flatMap((body) => Object.keys(body.words)),
    );
    expect(placed.size).toBe(ids.length);

    // Second write with the same existing layout: unchanged docs are not rewritten.
    const second = planRemoteAccuracyWrites("en_de", next, first.writes);
    expect(second.writes).toEqual({});
    expect(second.deletes).toEqual([]);

    // New id while primary is full goes to its hash shard; primary membership stays put.
    const primaryIds = Object.keys(first.writes["en_de"]!.words);
    const extra = doc([...ids, "brand-new"]);
    const third = planRemoteAccuracyWrites("en_de", extra, first.writes);
    expect(third.writes["en_de"]).toBeUndefined();
    const shardDoc = `en_de_${remoteOverflowShard("brand-new")}`;
    expect(third.writes[shardDoc]?.words["brand-new"]).toEqual(TUPLE);
    for (const id of primaryIds) {
      expect(first.writes["en_de"]!.words[id]).toEqual(TUPLE);
    }
  });

  it("does not drop an id that already lives on a shard when primary has room", () => {
    const existing = {
      en_pl: doc(["keep-primary"]),
      en_pl_2: doc(["stuck-on-shard"]),
    };
    const next = doc(["keep-primary", "stuck-on-shard", "fresh"]);
    const plan = planRemoteAccuracyWrites("en_pl", next, existing);
    const primary = plan.writes["en_pl"]?.words ?? existing.en_pl.words;
    const shard = plan.writes["en_pl_2"]?.words ?? existing.en_pl_2.words;
    expect(primary["keep-primary"]).toEqual(TUPLE);
    expect(primary["fresh"]).toEqual(TUPLE);
    expect(primary["stuck-on-shard"]).toBeUndefined();
    expect(shard["stuck-on-shard"]).toEqual(TUPLE);
  });

  it("keeps duplicate placements across docs and merges them without data loss", () => {
    const existing = {
      en_pl: doc(["dup", "a"]),
      en_pl_1: doc(["dup", "b"]),
    };
    const next = doc(["dup", "a", "b"]);
    const plan = planRemoteAccuracyWrites("en_pl", next, existing);
    const primary = plan.writes["en_pl"]?.words ?? existing.en_pl.words;
    const shard = plan.writes["en_pl_1"]?.words ?? existing.en_pl_1.words;
    expect(primary.dup).toEqual(TUPLE);
    expect(shard.dup).toEqual(TUPLE);
    const merged = mergeRemoteDirectionDocs([
      { words: primary, updatedAt: STAMP },
      { words: shard, updatedAt: STAMP },
    ]);
    expect(Object.keys(merged!.words).sort()).toEqual(["a", "b", "dup"]);
  });

  it("clears every doc for a direction and only writes changed docs", () => {
    const existing = {
      en_pl: doc(["a", "b"]),
      en_pl_4: doc(["c"]),
    };
    const clear = planRemoteAccuracyWrites("en_pl", doc([]), existing);
    expect(clear.writes).toEqual({});
    expect(clear.deletes.sort()).toEqual(["en_pl", "en_pl_4"]);

    const bumped: AccuracyDoc = {
      words: { a: TUPLE, b: [2, 2, 200, 1, 1, 0], c: TUPLE },
      updatedAt: "2026-06-02T00:00:00.000Z",
    };
    const touchOne = planRemoteAccuracyWrites("en_pl", bumped, existing);
    expect(Object.keys(touchOne.writes)).toEqual(["en_pl"]);
    expect(touchOne.writes["en_pl"]!.words.b).toEqual([2, 2, 200, 1, 1, 0]);
    expect(touchOne.deletes).toEqual([]);

    const noop = planRemoteAccuracyWrites(
      "en_pl",
      { words: { a: TUPLE, b: TUPLE, c: TUPLE }, updatedAt: STAMP },
      {
        en_pl: { words: { a: TUPLE, b: TUPLE }, updatedAt: STAMP },
        en_pl_4: { words: { c: TUPLE }, updatedAt: STAMP },
      },
    );
    expect(noop.writes).toEqual({});
    expect(noop.deletes).toEqual([]);
  });
});

describe("coalesce and round trip", () => {
  it("loads a legacy single primary doc unchanged", () => {
    const legacy = doc(["pl-1", "pl-2"], "2025-01-01T00:00:00.000Z");
    const store = coalesceRemoteAccuracyStore({ en_pl: legacy, en_pl_9: doc(["nope"]) });
    expect(Object.keys(store)).toEqual(["en_pl"]);
    expect(store.en_pl).toEqual(legacy);
  });

  it("merges shards for load and round-trips 5000 ids without loss", () => {
    const ids = allIds(5000, "id");
    expect(ids.length).toBeLessThanOrEqual(STAT_CAP);
    const planned = planRemoteAccuracyWrites("de_en", doc(ids), {});
    expect(Object.keys(planned.writes["de_en"]!.words)).toHaveLength(REMOTE_DOC_CAP);
    const raw: Record<string, AccuracyDoc> = { ...planned.writes };
    const coalesced = coalesceRemoteAccuracyStore(raw);
    const stats = docToStats(coalesced.de_en);
    expect(stats.size).toBe(5000);
    for (const id of ids) expect(stats.has(id)).toBe(true);

    // Persist again with sticky existing docs: no reshuffle writes when content matches.
    const again = planRemoteAccuracyWrites("de_en", coalesced.de_en!, raw);
    expect(again.writes).toEqual({});
    expect(again.deletes).toEqual([]);

    // statsToDoc round trip through local cap.
    const local = statsToDoc(stats, STAMP);
    expect(Object.keys(local.words)).toHaveLength(5000);
  });

  it("packs STAT_CAP ids without exceeding REMOTE_DOC_CAP on any shard", () => {
    const ids = allIds(STAT_CAP, "cap");
    const planned = planRemoteAccuracyWrites("fr_en", doc(ids), {});
    const raw: Record<string, AccuracyDoc> = { ...planned.writes };
    for (const body of Object.values(raw)) {
      expect(Object.keys(body.words).length).toBeLessThanOrEqual(REMOTE_DOC_CAP);
    }
    expect(docToStats(coalesceRemoteAccuracyStore(raw).fr_en).size).toBe(STAT_CAP);
  });

  it("falls back to the next overflow shard when the preferred hash shard is full", () => {
    const probeId = "brand-fallback";
    const preferred = remoteOverflowShard(probeId);
    const existing: Record<string, AccuracyDoc> = {
      fr_en: doc(allIds(REMOTE_DOC_CAP, "primary")),
    };
    for (let shard = 1; shard <= REMOTE_SHARD_COUNT; shard += 1) {
      existing[`fr_en_${shard}`] = doc(allIds(REMOTE_DOC_CAP, `s${shard}`));
    }
    // One free slot on the shard after the preferred hash target.
    const fallbackShard = (preferred % REMOTE_SHARD_COUNT) + 1;
    const fallbackId = `fr_en_${fallbackShard}`;
    const kept = Object.keys(existing[fallbackId]!.words).slice(0, REMOTE_DOC_CAP - 1);
    existing[fallbackId] = doc(kept);

    const keepIds = [
      ...Object.keys(existing.fr_en!.words),
      ...Array.from({ length: REMOTE_SHARD_COUNT }, (_, i) =>
        Object.keys(existing[`fr_en_${i + 1}`]!.words),
      ).flat(),
      probeId,
    ];
    const plan = planRemoteAccuracyWrites("fr_en", doc(keepIds), existing);
    expect(plan.writes[fallbackId]?.words[probeId]).toEqual(TUPLE);
    expect(plan.writes[`fr_en_${preferred}`]?.words[probeId]).toBeUndefined();
    for (const body of Object.values(plan.writes)) {
      expect(Object.keys(body.words).length).toBeLessThanOrEqual(REMOTE_DOC_CAP);
    }
  });
});
