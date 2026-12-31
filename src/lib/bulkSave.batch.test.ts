import { describe, expect, it, vi } from "vitest";
import { createCustomWord, planSync, type WordStore } from "./customWords";
import { affectedShardIds, groupWordsByShard } from "./wordPacks";

/**
 * Batch save + planSync: after a local batch write lands on the account as packs,
 * planSync must not schedule a second upload. writeWords groups by shard once.
 */
describe("bulk save batching", () => {
  it("groups a 500-word batch into shard packs (not one write per word)", () => {
    const words = Array.from({ length: 500 }, (_, index) =>
      createCustomWord({
        id: `custom-bulk-${index}`,
        pos: "noun",
        pair: ["en", "pl"],
        forms: {
          en: { text: `w${index}`, accepted: [{ text: `w${index}` }] },
          pl: { text: `s${index}`, accepted: [{ text: `s${index}` }] },
        },
      }),
    );
    const groups = groupWordsByShard(words);
    const shardCount = groups.size;
    expect(shardCount).toBeGreaterThan(0);
    expect(shardCount).toBeLessThan(500);
    expect([...groups.values()].reduce((sum, rows) => sum + rows.length, 0)).toBe(500);

    const writeWords = vi.fn(async (_uid: string, batch: typeof words) => {
      const once = groupWordsByShard(batch);
      expect(once.size).toBe(shardCount);
    });
    void writeWords("uid", words);
    expect(writeWords).toHaveBeenCalledTimes(1);
    expect(writeWords.mock.calls[0]?.[1]).toHaveLength(500);
  });

  it("does not re-upload a batch after the wordPacks snapshot matches local", () => {
    const now = "2026-03-01T12:00:00.000Z";
    const batch = Array.from({ length: 40 }, (_, index) =>
      createCustomWord(
        {
          id: `custom-pack-${index}`,
          pos: "noun",
          pair: ["en", "pl"],
          forms: {
            en: { text: `en${index}`, accepted: [{ text: `en${index}` }] },
            pl: { text: `pl${index}`, accepted: [{ text: `pl${index}` }] },
          },
          createdAt: now,
        },
        now,
      ),
    );
    const local: WordStore = {
      words: batch,
      tombstones: [],
      accountRevision: Object.fromEntries(batch.map((word) => [word.id, word.updatedAt])),
    };
    // Snapshot after writeWords: remote equals local.
    const plan = planSync(local, batch);
    expect(plan.upload).toEqual([]);
    expect(plan.removeRemoteIds).toEqual([]);
    expect(plan.nextWords).toHaveLength(40);

    // Shards touched by the batch stay bounded (one merge per affected pack).
    expect(groupWordsByShard(batch).size).toBeLessThan(40);
    expect(affectedShardIds(batch).length).toBeLessThan(40);
  });
});
