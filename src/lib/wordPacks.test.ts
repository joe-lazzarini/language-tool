import { describe, expect, it } from "vitest";
import {
  planSync,
  readWordStore,
  writeWordStore,
  WORD_STORAGE_KEY,
  type CustomWord,
  type WordStore,
} from "./customWords";
import {
  DEFAULT_SHARD_COUNT,
  MAX_PACK_BYTES,
  affectedShardIds,
  applyShardMutation,
  estimatePackBytes,
  groupWordsByShard,
  mergeLegacyIntoPacks,
  mergeWordMaps,
  packDocPayload,
  parseWordPack,
  parseWordPackMeta,
  pickNewerWord,
  shardDocId,
  shardIndex,
  unpackWordsFromPacks,
} from "./wordPacks";

function word(id: string, updatedAt: string, en = "cat"): CustomWord {
  return {
    id,
    pos: "noun",
    createdAt: "2020-01-01T00:00:00.000Z",
    updatedAt,
    pair: ["en", "pl"],
    forms: {
      en: { text: en, accepted: [{ text: en }] },
      pl: { text: "kot", accepted: [{ text: "kot", context: "masculine" }] },
    },
  };
}

function store(partial: Partial<WordStore> & Pick<WordStore, "words">): WordStore {
  return {
    words: partial.words,
    tombstones: partial.tombstones ?? [],
    accountRevision: partial.accountRevision ?? {},
  };
}

describe("shard assignment", () => {
  it("is stable for a given id and shard count", () => {
    const id = "custom-11111111-2222-4333-8444-555555555555";
    expect(shardIndex(id, 16)).toBe(shardIndex(id, 16));
    expect(shardDocId(id, 16)).toBe(String(shardIndex(id, 16)));
    expect(shardDocId(id, 16)).toMatch(/^\d+$/);
  });

  it("spreads ids across the default shard range", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 400; i += 1) {
      seen.add(shardIndex(`custom-${i}`, DEFAULT_SHARD_COUNT));
    }
    expect(seen.size).toBeGreaterThan(DEFAULT_SHARD_COUNT / 2);
    expect(Math.max(...seen)).toBeLessThan(DEFAULT_SHARD_COUNT);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
  });
});

describe("pack / unpack", () => {
  it("round-trips words through a pack payload", () => {
    const a = word("custom-a", "2024-01-01T00:00:00.000Z");
    const b = word("custom-b", "2024-02-01T00:00:00.000Z", "dog");
    const payload = packDocPayload({ [a.id]: a, [b.id]: b }, "2024-03-01T00:00:00.000Z");
    const parsed = parseWordPack(payload);
    expect(parsed?.updatedAt).toBe("2024-03-01T00:00:00.000Z");
    expect(unpackWordsFromPacks([parsed])).toEqual([a, b].map((item) => ({ ...item })));
  });

  it("parses a map entry that omits id by using the map key", () => {
    const parsed = parseWordPack({
      updatedAt: "2024-01-01T00:00:00.000Z",
      words: {
        "custom-1": {
          pos: "noun",
          pair: ["en", "pl"],
          forms: {
            en: { text: "cat", accepted: [{ text: "cat" }] },
            pl: { text: "kot", accepted: [{ text: "kot" }] },
          },
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
      },
    });
    expect(parsed?.words["custom-1"]?.id).toBe("custom-1");
  });

  it("rejects invalid meta and accepts a valid meta doc", () => {
    expect(parseWordPackMeta({ shardCount: 16 })).toBeNull();
    expect(parseWordPackMeta({ shardCount: 16, schemaVersion: 1 })).toEqual({
      shardCount: 16,
      schemaVersion: 1,
    });
  });

  it("keeps 5000 large-ish cards under the pack byte budget with 16 shards", () => {
    const large = word("custom-x", "2024-01-01T00:00:00.000Z", "extraordinary");
    large.forms.de = { text: "Katze", accepted: [{ text: "Katze" }] };
    large.forms.es = { text: "gato", accepted: [{ text: "gato", context: "masculine" }] };
    const perShard = Math.ceil(5000 / DEFAULT_SHARD_COUNT);
    const words: Record<string, CustomWord> = {};
    for (let i = 0; i < perShard; i += 1) {
      const item = word(`custom-${i}`, "2024-01-01T00:00:00.000Z", `word-${i}`);
      item.forms.de = large.forms.de;
      item.forms.es = large.forms.es;
      words[item.id] = item;
    }
    expect(estimatePackBytes(words)).toBeLessThan(MAX_PACK_BYTES);
  });
});

describe("merge and deletes", () => {
  it("keeps the newer updatedAt on conflict", () => {
    const older = word("custom-1", "2024-01-01T00:00:00.000Z", "cat");
    const newer = word("custom-1", "2024-06-01T00:00:00.000Z", "tomcat");
    expect(pickNewerWord(older, newer).forms.en?.text).toBe("tomcat");
    expect(pickNewerWord(newer, older).forms.en?.text).toBe("tomcat");
  });

  it("merges concurrent adds without clobbering the other id", () => {
    const left = applyShardMutation({}, [word("custom-a", "2024-01-01T00:00:00.000Z")]);
    const right = applyShardMutation({}, [word("custom-b", "2024-01-02T00:00:00.000Z", "dog")]);
    const merged = mergeWordMaps(left, right);
    expect(Object.keys(merged).sort()).toEqual(["custom-a", "custom-b"]);
  });

  it("applies deletes after merges so a tombstone wins on the shard", () => {
    const current = {
      "custom-a": word("custom-a", "2024-01-01T00:00:00.000Z"),
      "custom-b": word("custom-b", "2024-01-01T00:00:00.000Z", "dog"),
    };
    const next = applyShardMutation(
      current,
      [word("custom-c", "2024-02-01T00:00:00.000Z", "bird")],
      ["custom-a"],
    );
    expect(Object.keys(next).sort()).toEqual(["custom-b", "custom-c"]);
  });
});

describe("batch save grouping", () => {
  it("touches only the shards that own the batch (500 words → ≤ 16 writes)", () => {
    const words = Array.from({ length: 500 }, (_, i) =>
      word(`custom-batch-${i}`, "2024-01-01T00:00:00.000Z", `w${i}`),
    );
    const shards = affectedShardIds(words);
    expect(shards.length).toBeGreaterThan(0);
    expect(shards.length).toBeLessThanOrEqual(DEFAULT_SHARD_COUNT);
    const groups = groupWordsByShard(words);
    expect([...groups.values()].reduce((n, list) => n + list.length, 0)).toBe(500);
  });
});

describe("legacy migration", () => {
  it("is idempotent and keeps the newer side on overlap", () => {
    const legacy = [
      word("custom-1", "2024-01-01T00:00:00.000Z", "cat"),
      word("custom-2", "2024-01-01T00:00:00.000Z", "dog"),
    ];
    const first = mergeLegacyIntoPacks(new Map(), legacy);
    const second = mergeLegacyIntoPacks(first, legacy);
    expect(unpackWordsFromPacks([...first.values()].map((words) => ({ words, updatedAt: "t" })))).toEqual(
      unpackWordsFromPacks([...second.values()].map((words) => ({ words, updatedAt: "t" }))),
    );

    const packsWithOlder = mergeLegacyIntoPacks(new Map(), [
      word("custom-1", "2024-06-01T00:00:00.000Z", "tomcat"),
    ]);
    const afterLegacy = mergeLegacyIntoPacks(packsWithOlder, [
      word("custom-1", "2024-01-01T00:00:00.000Z", "cat"),
    ]);
    const all = unpackWordsFromPacks(
      [...afterLegacy.values()].map((words) => ({ words, updatedAt: "t" })),
    );
    expect(all).toHaveLength(1);
    expect(all[0]?.forms.en?.text).toBe("tomcat");
  });

  it("survives a partial second pass when only some legacy docs remain", () => {
    const allLegacy = [
      word("custom-1", "2024-01-01T00:00:00.000Z"),
      word("custom-2", "2024-01-01T00:00:00.000Z", "dog"),
      word("custom-3", "2024-01-01T00:00:00.000Z", "bird"),
    ];
    const afterFirst = mergeLegacyIntoPacks(new Map(), allLegacy);
    const remainder = [allLegacy[2]!];
    const afterRetry = mergeLegacyIntoPacks(afterFirst, remainder);
    expect(
      unpackWordsFromPacks([...afterRetry.values()].map((words) => ({ words, updatedAt: "t" }))).map(
        (item) => item.id,
      ),
    ).toEqual(["custom-1", "custom-2", "custom-3"]);
  });
});

describe("signed-out local store", () => {
  it("keeps planSync + localStorage working without packs", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    };
    const local = word("custom-local", "2024-03-01T00:00:00.000Z");
    writeWordStore(store({ words: [local] }), storage);
    expect(readWordStore(storage).words).toEqual([local]);
    expect(memory.get(WORD_STORAGE_KEY)).toContain("custom-local");

    const plan = planSync(store({ words: [local] }), []);
    expect(plan.upload.map((item) => item.id)).toEqual(["custom-local"]);
    expect(plan.nextWords).toEqual([local]);
  });
});
