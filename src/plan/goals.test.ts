import { describe, expect, it } from "vitest";
import { createGoal, mergeGoals, parseGoal, tombstoneGoal } from "./goals";
import type { Goal } from "./types";

describe("mergeGoals", () => {
  it("is last-writer-wins on updatedAt including tombstones", () => {
    const older: Goal = {
      kind: "weekly",
      target: 10,
      startDay: "2026-01-05",
      updatedAt: "2026-01-10T00:00:00.000Z",
    };
    const newer = tombstoneGoal(older, "2026-01-11T00:00:00.000Z");
    expect(mergeGoals(older, newer)).toEqual(newer);
    expect(mergeGoals(newer, older)).toEqual(newer);

    const revived: Goal = {
      kind: "total",
      target: 100,
      startDay: "2026-01-01",
      endDay: "2026-06-30",
      updatedAt: "2026-01-12T00:00:00.000Z",
    };
    expect(mergeGoals(newer, revived)).toEqual(revived);
  });
});

describe("createGoal", () => {
  const now = new Date(2026, 5, 15); // local June 15

  it("rejects future startDay and non-positive targets", () => {
    expect(
      createGoal({ kind: "weekly", target: 5, startDay: "2026-06-16" }, undefined, now),
    ).toBeNull();
    expect(
      createGoal({ kind: "weekly", target: 0, startDay: "2026-06-01" }, undefined, now),
    ).toBeNull();
  });

  it("requires endDay for total goals", () => {
    expect(
      createGoal({ kind: "total", target: 50, startDay: "2026-01-01" }, undefined, now),
    ).toBeNull();
    expect(
      createGoal(
        { kind: "total", target: 50, startDay: "2026-01-01", endDay: "2026-06-30" },
        "2026-06-15T00:00:00.000Z",
        now,
      ),
    ).toMatchObject({ kind: "total", endDay: "2026-06-30" });
  });

  it("allows startDay in the past", () => {
    expect(
      createGoal({ kind: "weekly", target: 3, startDay: "2026-01-01" }, undefined, now)?.startDay,
    ).toBe("2026-01-01");
  });
});

describe("parseGoal", () => {
  it("round-trips active and tombstone goals", () => {
    const active = createGoal(
      { kind: "weekly", target: 7, startDay: "2026-03-01" },
      "2026-03-02T00:00:00.000Z",
      new Date(2026, 2, 2),
    )!;
    expect(parseGoal(active)).toEqual(active);
    const removed = tombstoneGoal(active);
    expect(parseGoal(removed)).toEqual(removed);
  });
});
