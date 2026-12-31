import { describe, expect, it } from "vitest";
import type { WordStat } from "../accuracy/stats";
import {
  learned,
  mergeLedger,
  mergeLedgerField,
  observeAnswer,
  reconcile,
  reconcileLedgerDoc,
} from "./ledger";
import type { LedgerDoc } from "./types";

function stat(partial: Partial<WordStat> & Pick<WordStat, "lastSeen">): WordStat {
  return {
    correct: 2,
    attempts: 2,
    windowBits: 0b11,
    windowLen: 2,
    manual: false,
    ...partial,
  };
}

/** Known and not weak. */
function eligible(lastSeen = 1_000): WordStat {
  return stat({ lastSeen, correct: 4, attempts: 4, windowBits: 0b1111, windowLen: 4 });
}

/** Practiced but not yet known. */
function learning(lastSeen = 1_000): WordStat {
  return stat({ lastSeen, correct: 1, attempts: 1, windowBits: 0b1, windowLen: 1 });
}

describe("learned", () => {
  it("matches isEligiblePair on a combined stat", () => {
    expect(learned(eligible())).toBe(true);
    expect(learned(learning())).toBe(false);
    expect(learned(undefined)).toBe(false);
  });
});

describe("observeAnswer", () => {
  it("records a brand-new word with importedAt=now and learnedAt=-1", () => {
    expect(observeAnswer(undefined, undefined, learning(50), 50)).toEqual([50, -1]);
  });

  it("marks first learn on the answer that crosses eligibility", () => {
    const before = learning(40);
    const after = eligible(50);
    expect(observeAnswer(undefined, before, after, 50)).toEqual([0, 50]);
  });

  it("uses importedAt=0 for pre-tracking words that already had a stat", () => {
    expect(observeAnswer(undefined, learning(10), learning(20), 20)).toEqual([0, -1]);
  });

  it("freezes learnedAt=0 when a pre-tracking learned word slips", () => {
    const before = eligible(30);
    const after = learning(40); // no longer eligible
    expect(observeAnswer(undefined, before, after, 40)).toEqual([0, 0]);
  });

  it("records lastSeen when a tracked learned word is observed while still learned", () => {
    // existing importedAt>0, no learnedAt yet, but before is already learned
    // (e.g. reconcile race): use before.lastSeen
    const before = eligible(77);
    const after = eligible(90);
    expect(observeAnswer([50, -1], before, after, 90)).toEqual([50, 77]);
  });

  it("sets learnedAt=now the first time after becomes learned", () => {
    expect(observeAnswer([10, -1], learning(10), eligible(55), 55)).toEqual([10, 55]);
  });

  it("never changes learnedAt after it is set (relearn keeps original)", () => {
    const before = learning(100);
    const after = eligible(120);
    expect(observeAnswer([10, 55], before, after, 120)).toEqual([10, 55]);
    expect(observeAnswer([0, 0], before, after, 120)).toEqual([0, 0]);
  });

  it("keeps existing importedAt", () => {
    expect(observeAnswer([42, -1], undefined, learning(99), 99)).toEqual([42, -1]);
  });
});

describe("reconcile", () => {
  it("stamps lastSeen when imported and currently learned but learnedAt is -1", () => {
    expect(reconcile([100, -1], eligible(250))).toEqual([100, 250]);
  });

  it("leaves before-tracking and already-set rows alone", () => {
    expect(reconcile([0, -1], eligible(250))).toEqual([0, -1]);
    expect(reconcile([100, 80], eligible(250))).toEqual([100, 80]);
    expect(reconcile([100, -1], learning(250))).toEqual([100, -1]);
  });
});

describe("reconcileLedgerDoc", () => {
  it("stamps learnedAt from combined stats after a cross-device merge", () => {
    const doc: LedgerDoc = {
      words: {
        ready: [100, -1],
        already: [80, 90],
        fresh: [120, -1],
      },
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const forward = new Map([
      ["ready", eligible(250)],
      ["already", eligible(90)],
      ["fresh", learning(130)],
    ]);
    const next = reconcileLedgerDoc(doc, forward, new Map(), "2026-01-02T00:00:00.000Z");
    expect(next).toEqual({
      words: {
        ready: [100, 250],
        already: [80, 90],
        fresh: [120, -1],
      },
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    expect(reconcileLedgerDoc(next!, forward, new Map())).toBeNull();
  });
});

describe("mergeLedger", () => {
  it("takes the minimum of non--1 fields (commutative, idempotent)", () => {
    expect(mergeLedgerField(10, 20)).toBe(10);
    expect(mergeLedgerField(-1, 20)).toBe(20);
    expect(mergeLedgerField(20, -1)).toBe(20);
    expect(mergeLedgerField(-1, -1)).toBe(-1);
    expect(mergeLedgerField(0, 50)).toBe(0);

    const a: LedgerDoc = {
      words: { cat: [100, -1], dog: [50, 60] },
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const b: LedgerDoc = {
      words: { cat: [80, 90], dog: [40, -1], bird: [1, -1] },
      updatedAt: "2026-02-01T00:00:00.000Z",
    };
    const ab = mergeLedger(a, b)!;
    const ba = mergeLedger(b, a)!;
    expect(ab.words).toEqual(ba.words);
    expect(ab.words.cat).toEqual([80, 90]);
    expect(ab.words.dog).toEqual([40, 60]);
    expect(ab.words.bird).toEqual([1, -1]);
    expect(mergeLedger(ab, a)?.words).toEqual(ab.words);
    expect(ab.updatedAt).toBe("2026-02-01T00:00:00.000Z");
  });
});
