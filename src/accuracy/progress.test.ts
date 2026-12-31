import { describe, expect, it } from "vitest";
import type { Entry } from "../types";
import {
  formatAccuracyPercent,
  hardestWords,
  HARDEST_MIN_ATTEMPTS,
  progressBarSegments,
  summarizePairProgress,
} from "./progress";
import { recordAttempt, withManual, type WordStat } from "./stats";

function missed(now = 1): WordStat {
  return recordAttempt(undefined, false, now);
}

function solid(now = 1): WordStat {
  return recordAttempt(recordAttempt(undefined, true, now), true, now + 1);
}

function once(now = 1): WordStat {
  return recordAttempt(undefined, true, now);
}

function entry(id: string, prompt: string, answer: string, custom = false): Entry {
  return {
    id,
    pos: "noun",
    custom,
    ranks: {},
    forms: {
      en: { text: prompt, accepted: [{ text: prompt }] },
      pl: { text: answer, accepted: [{ text: answer }] },
    },
  };
}

describe("summarizePairProgress", () => {
  it("splits the deck into known, learning, and unpracticed using pair-level known", () => {
    const ids = [{ id: "known" }, { id: "learning" }, { id: "fresh" }, { id: "manual" }];
    const forward = new Map<string, WordStat>([
      ["known", solid()],
      ["learning", missed()],
      ["manual", withManual(undefined, true, 1)!],
    ]);
    const reverse = new Map<string, WordStat>([["known", once(5)]]);

    expect(summarizePairProgress(ids, forward, reverse)).toEqual({
      total: 4,
      known: 2,
      learning: 1,
      unpracticed: 1,
      knownManual: 1,
      knownEarned: 1,
      weak: 1,
    });
  });

  it("counts a word known when only the reverse direction is solid", () => {
    const forward = new Map<string, WordStat>();
    const reverse = new Map<string, WordStat>([["cat", solid()]]);
    expect(summarizePairProgress([{ id: "cat" }], forward, reverse)).toMatchObject({
      known: 1,
      knownEarned: 1,
      knownManual: 0,
      learning: 0,
      unpracticed: 0,
    });
  });

  it("treats a practiced-but-manual word as known, not learning", () => {
    const marked = withManual(missed(1), true, 2)!;
    const forward = new Map<string, WordStat>([["dog", marked]]);
    const reverse = new Map<string, WordStat>();
    expect(summarizePairProgress([{ id: "dog" }], forward, reverse)).toMatchObject({
      known: 1,
      knownManual: 1,
      knownEarned: 0,
      learning: 0,
      unpracticed: 0,
    });
  });

  it("returns zeros for an empty deck", () => {
    expect(summarizePairProgress([], new Map(), new Map())).toEqual({
      total: 0,
      known: 0,
      learning: 0,
      unpracticed: 0,
      knownManual: 0,
      knownEarned: 0,
      weak: 0,
    });
  });
});

describe("hardestWords", () => {
  const deck = [
    entry("a", "cat", "kot"),
    entry("b", "dog", "pies"),
    entry("c", "bird", "ptak", true),
    entry("d", "fish", "ryba"),
  ];

  it("ranks by lowest accuracy and skips words below the attempt floor", () => {
    // a: 1/4 = 25%, b: 1/3 ≈ 33%, c: one miss only (excluded), d: 3/3 clean
    let a = missed(1);
    a = recordAttempt(a, false, 2);
    a = recordAttempt(a, false, 3);
    a = recordAttempt(a, true, 4);

    let b = missed(1);
    b = recordAttempt(b, false, 2);
    b = recordAttempt(b, true, 3);

    let d = solid(1);
    d = recordAttempt(d, true, 3);

    const forward = new Map<string, WordStat>([
      ["a", a],
      ["b", b],
      ["c", missed()],
      ["d", d],
    ]);
    const reverse = new Map<string, WordStat>();

    const ranked = hardestWords(deck, forward, reverse, "en", "pl");
    expect(HARDEST_MIN_ATTEMPTS).toBe(3);
    expect(ranked.map((row) => row.id)).toEqual(["a", "b", "d"]);
    expect(ranked[0]).toMatchObject({
      id: "a",
      prompt: "cat",
      answer: "kot",
      correct: 1,
      attempts: 4,
      accuracy: 0.25,
      weak: true,
      custom: false,
    });
    expect(ranked[1]?.id).toBe("b");
    expect(ranked[1]?.weak).toBe(true);
    expect(ranked[2]?.weak).toBe(false);
  });

  it("breaks accuracy ties toward more misses", () => {
    // Both 50%: x is 1/2 (excluded by floor), y is 2/4 (2 misses), z is 3/6 (3 misses)
    let y = missed(1);
    y = recordAttempt(y, true, 2);
    y = recordAttempt(y, false, 3);
    y = recordAttempt(y, true, 4);

    let z = missed(1);
    z = recordAttempt(z, true, 2);
    z = recordAttempt(z, false, 3);
    z = recordAttempt(z, true, 4);
    z = recordAttempt(z, false, 5);
    z = recordAttempt(z, true, 6);

    const forward = new Map<string, WordStat>([
      ["y", y],
      ["z", z],
    ]);
    const entries = [entry("y", "yes", "tak"), entry("z", "zoo", "zoo")];
    const ranked = hardestWords(entries, forward, new Map(), "en", "pl");
    expect(ranked.map((row) => row.id)).toEqual(["z", "y"]);
    expect(ranked[0]?.attempts - ranked[0]!.correct).toBe(3);
    expect(ranked[1]?.attempts - ranked[1]!.correct).toBe(2);
  });

  it("sums attempts across both directions before ranking", () => {
    const forward = new Map<string, WordStat>([["a", missed(1)]]);
    const reverse = new Map<string, WordStat>([
      ["a", recordAttempt(recordAttempt(undefined, false, 2), true, 3)],
    ]);
    // Combined: 1 correct / 3 attempts
    const ranked = hardestWords([deck[0]!], forward, reverse, "en", "pl");
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ correct: 1, attempts: 3, accuracy: 1 / 3, weak: true });
  });
});

describe("progressBarSegments / formatAccuracyPercent", () => {
  it("scales segments to the deck total", () => {
    expect(
      progressBarSegments({
        total: 10,
        known: 5,
        learning: 3,
        unpracticed: 2,
        knownManual: 1,
        knownEarned: 4,
        weak: 2,
      }),
    ).toEqual({ known: 50, learning: 30, unpracticed: 20 });
    expect(
      progressBarSegments({
        total: 0,
        known: 0,
        learning: 0,
        unpracticed: 0,
        knownManual: 0,
        knownEarned: 0,
        weak: 0,
      }),
    ).toEqual({ known: 0, learning: 0, unpracticed: 0 });
  });

  it("rounds accuracy for display", () => {
    expect(formatAccuracyPercent(0.25)).toBe("25%");
    expect(formatAccuracyPercent(1 / 3)).toBe("33%");
    expect(formatAccuracyPercent(1)).toBe("100%");
  });
});
