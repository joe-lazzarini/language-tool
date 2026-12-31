import { combinePairStat, type WordStat } from "../accuracy/stats";
import type { CustomWord, Entry } from "../types";
import {
  addDays,
  dayStartMs,
  daysBetween,
  formatDay,
  mondayOfWeek,
  parseDay,
  startOfLocalDay,
} from "./dates";
import { isActiveGoal } from "./goals";
import { learned } from "./ledger";
import type { Goal, LedgerDoc, PlanReport } from "./types";
import {
  effectiveImportedAt,
  effectiveLearnedAt,
  listPairWords,
  ledgerTuple,
} from "./words";

export type BuildPlanReportInput = {
  goal: Goal | undefined;
  pairWords: readonly CustomWord[];
  deckEntries: readonly Entry[];
  ledger: LedgerDoc | undefined;
  forward: ReadonlyMap<string, WordStat>;
  reverse: ReadonlyMap<string, WordStat>;
  now: Date | number;
};

function asDate(now: Date | number): Date {
  return typeof now === "number" ? new Date(now) : now;
}

function weekBounds(now: Date): { weekStart: Date; weekEnd: Date; nextMonday: Date } {
  const weekStart = mondayOfWeek(now);
  const nextMonday = addDays(weekStart, 7);
  const weekEnd = addDays(nextMonday, -1);
  return { weekStart, weekEnd, nextMonday };
}

/** Calendar weeks from the week of `startDay` through the week of `now`, inclusive. */
export function weeksThrough(startDay: string, now: Date): number {
  const start = parseDay(startDay);
  if (!start) return 0;
  const startMonday = mondayOfWeek(start);
  const nowMonday = mondayOfWeek(now);
  if (nowMonday.getTime() < startMonday.getTime()) return 0;
  return Math.floor(daysBetween(startMonday, addDays(nowMonday, 7)) / 7);
}

function totalWeekTarget(
  remaining: number,
  windowStart: Date,
  windowEnd: Date,
  goalEndExclusive: Date,
): number {
  const windowDays = daysBetween(windowStart, windowEnd);
  const remainingDays = daysBetween(windowStart, goalEndExclusive);
  if (remaining <= 0 || windowDays <= 0 || remainingDays <= 0) return 0;
  return Math.ceil((remaining * windowDays) / remainingDays);
}

export function buildPlanReport(input: BuildPlanReportInput): PlanReport {
  const now = asDate(input.now);
  const today = startOfLocalDay(now);
  const { weekStart, weekEnd, nextMonday } = weekBounds(now);
  const weekStartMs = weekStart.getTime();
  const nextMondayMs = nextMonday.getTime();

  const words = listPairWords(input.deckEntries, input.pairWords);
  const goal = isActiveGoal(input.goal) ? input.goal : undefined;
  const startMs = goal ? dayStartMs(goal.startDay) : null;
  const goalStart = startMs ?? Number.POSITIVE_INFINITY;

  let weekAdded = 0;
  let weekLearned = 0;
  let overallAdded = 0;
  let overallLearned = 0;
  let slipped = 0;
  let learnedBeforeGoal = 0;
  let addedBeforeWeek = 0;
  let learnedBeforeWeek = 0;

  for (const word of words) {
    const combined = combinePairStat(input.forward.get(word.id), input.reverse.get(word.id));
    const currentlyLearned = learned(combined);
    const tuple = ledgerTuple(input.ledger, word.id);
    const importedAt = effectiveImportedAt(tuple, word.customCreatedAtMs);
    const learnedAt = effectiveLearnedAt(tuple, currentlyLearned);

    // Imports with a real timestamp on/after start (or any real timestamp when no goal).
    const importedCounts = importedAt > 0 && (startMs === null || importedAt >= goalStart);
    if (importedCounts) {
      if (startMs !== null) overallAdded += 1;
      if (importedAt >= weekStartMs && importedAt < nextMondayMs) weekAdded += 1;
      if (startMs !== null && importedAt < weekStartMs) addedBeforeWeek += 1;
    }

    // First-learned events with a real timestamp on/after start.
    const learnedEventCounts = learnedAt > 0 && (startMs === null || learnedAt >= goalStart);
    if (learnedEventCounts) {
      if (learnedAt >= weekStartMs && learnedAt < nextMondayMs) weekLearned += 1;
      if (currentlyLearned) {
        if (startMs !== null) overallLearned += 1;
        if (startMs !== null && learnedAt < weekStartMs) learnedBeforeWeek += 1;
      } else if (startMs !== null) {
        slipped += 1;
      }
    } else if (startMs !== null && currentlyLearned) {
      // learnedAt is -1 or 0 (before tracking).
      learnedBeforeGoal += 1;
    }
  }

  const week = {
    start: formatDay(weekStart),
    end: formatDay(weekEnd),
    added: { done: weekAdded } as { done: number; target?: number },
    learned: { done: weekLearned } as { done: number; target?: number },
  };

  const overall: PlanReport["overall"] = {
    added: overallAdded,
    learned: overallLearned,
    slipped,
    learnedBeforeGoal,
    paceDelta: 0,
  };

  if (!goal || startMs === null) {
    return { state: "none", week, overall };
  }

  const T = goal.target;

  if (goal.kind === "weekly") {
    const weekCount = weeksThrough(goal.startDay, now);
    const expectedSoFar = T * weekCount;
    week.added.target = T;
    week.learned.target = T;
    overall.expectedSoFar = expectedSoFar;
    overall.paceDelta = overall.learned - expectedSoFar;
    return {
      state: expectedSoFar > 0 && overall.learned >= expectedSoFar ? "reached" : "active",
      week,
      overall,
    };
  }

  const end = parseDay(goal.endDay!)!;
  const goalEndExclusive = addDays(end, 1);
  const start = parseDay(goal.startDay)!;
  overall.goalTotal = T;

  const windowStart = weekStart.getTime() > start.getTime() ? weekStart : start;
  const windowEnd =
    nextMonday.getTime() < goalEndExclusive.getTime() ? nextMonday : goalEndExclusive;

  week.added.target = totalWeekTarget(
    Math.max(0, T - addedBeforeWeek),
    windowStart,
    windowEnd,
    goalEndExclusive,
  );
  week.learned.target = totalWeekTarget(
    Math.max(0, T - learnedBeforeWeek),
    windowStart,
    windowEnd,
    goalEndExclusive,
  );

  const totalDays = daysBetween(start, goalEndExclusive);
  const elapsedEnd = today.getTime() <= end.getTime() ? addDays(today, 1) : goalEndExclusive;
  const elapsedDays = Math.max(0, daysBetween(start, elapsedEnd));
  const expected = totalDays > 0 ? (T * elapsedDays) / totalDays : T;
  overall.paceDelta = overall.learned - expected;

  let state: PlanReport["state"] = "active";
  if (today.getTime() > end.getTime()) state = "ended";
  else if (overall.learned >= T) state = "reached";

  return { state, week, overall };
}
