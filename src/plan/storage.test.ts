import { describe, expect, it } from "vitest";
import {
  coalesceLedgerShards,
  ledgerShardForId,
  parsePlanStore,
  shardLedgerDoc,
  writePlanStore,
  LEDGER_DOC_CAP,
  LEDGER_SHARD_COUNT,
} from "./storage";
import type { LedgerDoc, PlanStore } from "./types";

describe("ledger sharding", () => {
  it("places ids into shards 0..7 stably", () => {
    const shards = new Set<number>();
    for (let i = 0; i < 200; i += 1) shards.add(ledgerShardForId(`word-${i}`));
    expect(shards.size).toBe(LEDGER_SHARD_COUNT);
    expect(ledgerShardForId("cat")).toBe(ledgerShardForId("cat"));
  });

  it("splits a large ledger across progress docs under the per-doc cap", () => {
    const words: LedgerDoc["words"] = {};
    for (let i = 0; i < 2000; i += 1) words[`w-${i}`] = [i + 1, -1];
    const doc: LedgerDoc = { words, updatedAt: "2026-01-01T00:00:00.000Z" };
    const shards = shardLedgerDoc("de_en", doc);
    expect(Object.keys(shards).every((id) => /^de_en_[0-7]$/.test(id))).toBe(true);
    for (const body of Object.values(shards)) {
      expect(Object.keys(body.words).length).toBeLessThanOrEqual(LEDGER_DOC_CAP);
    }
    const coalesced = coalesceLedgerShards(Object.values(shards))!;
    expect(Object.keys(coalesced.words).length).toBe(2000);
  });
});

describe("plan store IO", () => {
  it("parses ledgers and goals keyed by pairKey()", () => {
    const store: PlanStore = {
      ledgers: {
        "de-en": { words: { cat: [1, -1] }, updatedAt: "2026-01-01T00:00:00.000Z" },
      },
      goals: {
        "de-en": {
          kind: "weekly",
          target: 5,
          startDay: "2026-01-01",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    };
    const parsed = parsePlanStore(JSON.stringify(store));
    expect(parsed.ledgers["de-en"]?.words.cat).toEqual([1, -1]);
    expect(parsed.goals["de-en"]?.target).toBe(5);
  });

  it("swallows quota errors on write", () => {
    const storage = {
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    expect(writePlanStore({ ledgers: {}, goals: {} }, storage)).toBe(false);
  });
});
