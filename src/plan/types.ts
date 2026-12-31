import type { LangCode } from "../lib/languages";

/** Compact ledger row: [importedAt, learnedAt]. */
export type LedgerTuple = [number, number];

/**
 * Per unordered-pair progress ledger.
 * importedAt: 0 = before tracking, else epoch ms.
 * learnedAt: -1 = not yet, 0 = before tracking, else epoch ms.
 */
export type LedgerDoc = {
  words: Record<string, LedgerTuple>;
  updatedAt: string;
};

export type GoalKind = "total" | "weekly";

/**
 * One learning goal per unordered language pair.
 * Removal is a tombstone (`removed: true`); merge is last-writer-wins on updatedAt.
 */
export type Goal = {
  kind: GoalKind;
  /** Positive integer target (words). */
  target: number;
  /** Inclusive calendar start day in the viewer's local zone. */
  startDay: string;
  /** Inclusive calendar end day; only for kind "total". */
  endDay?: string;
  updatedAt: string;
  removed?: true;
};

export type PlanStore = {
  /** Unordered pair key like pairKey() (`de-en`). */
  ledgers: Record<string, LedgerDoc>;
  goals: Record<string, Goal>;
};

export type CountTarget = {
  done: number;
  /** Absent when there is no goal (or no weekly/total target applies). */
  target?: number;
};

export type WeekReport = {
  start: string;
  end: string;
  added: CountTarget;
  learned: CountTarget;
};

export type OverallReport = {
  added: number;
  learned: number;
  /** Present for kind "total". */
  goalTotal?: number;
  /** Present for kind "weekly". */
  expectedSoFar?: number;
  slipped: number;
  learnedBeforeGoal: number;
  paceDelta: number;
};

export type PlanReport = {
  state: "none" | "active" | "reached" | "ended";
  week: WeekReport;
  overall: OverallReport;
};

export type PairLangs = readonly [LangCode, LangCode];
