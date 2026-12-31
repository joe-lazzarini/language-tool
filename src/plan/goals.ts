import { canonicalPair, type LangCode, type LangPair } from "../lib/languages";
import { isDayString, isFutureDay, parseDay } from "./dates";
import type { Goal, GoalKind } from "./types";

/** Unordered pair key matching `pairKey()` (`de-en`). */
export function planPairKey(a: LangCode, b: LangCode): string | null {
  const pair = canonicalPair(a, b);
  if (!pair) return null;
  return `${pair[0]}-${pair[1]}`;
}

/** Firestore document id fragment `{a}_{b}` with a < b. */
export function planRemotePairId(a: LangCode, b: LangCode): string | null {
  const pair = canonicalPair(a, b);
  if (!pair) return null;
  return `${pair[0]}_${pair[1]}`;
}

export function parsePlanPairKey(key: string): LangPair | null {
  const match = /^([a-z]{2})-([a-z]{2})$/.exec(key);
  if (!match || match[1] === match[2]) return null;
  return canonicalPair(match[1] as LangCode, match[2] as LangCode);
}

export function parseRemotePairId(id: string): { pair: LangPair; shard: number | null } | null {
  const match = /^([a-z]{2})_([a-z]{2})(?:_([0-7]))?$/.exec(id);
  if (!match || match[1] === match[2]) return null;
  const pair = canonicalPair(match[1] as LangCode, match[2] as LangCode);
  if (!pair || pair[0] !== match[1] || pair[1] !== match[2]) return null;
  const shard = match[3] !== undefined ? Number(match[3]) : null;
  return { pair, shard };
}

/** Last-writer-wins on updatedAt, including tombstones. */
export function mergeGoals(local: Goal | undefined, remote: Goal | undefined): Goal | undefined {
  if (!local) return remote;
  if (!remote) return local;
  return local.updatedAt >= remote.updatedAt ? local : remote;
}

export function isActiveGoal(goal: Goal | undefined | null): goal is Goal {
  return Boolean(goal && !goal.removed);
}

export type GoalInput = {
  kind: GoalKind;
  target: number;
  startDay: string;
  endDay?: string;
};

export function createGoal(input: GoalInput, updatedAt = new Date().toISOString(), now = new Date()): Goal | null {
  if (input.kind !== "total" && input.kind !== "weekly") return null;
  if (!Number.isInteger(input.target) || input.target < 1) return null;
  if (!isDayString(input.startDay) || isFutureDay(input.startDay, now)) return null;
  if (input.kind === "total") {
    if (!input.endDay || !isDayString(input.endDay)) return null;
    const start = parseDay(input.startDay)!;
    const end = parseDay(input.endDay)!;
    if (end.getTime() < start.getTime()) return null;
    return {
      kind: "total",
      target: input.target,
      startDay: input.startDay,
      endDay: input.endDay,
      updatedAt,
    };
  }
  return {
    kind: "weekly",
    target: input.target,
    startDay: input.startDay,
    updatedAt,
  };
}

export function tombstoneGoal(previous: Goal | undefined, updatedAt = new Date().toISOString()): Goal {
  return {
    kind: previous?.kind ?? "weekly",
    target: previous?.target ?? 1,
    startDay: previous?.startDay ?? "1970-01-01",
    endDay: previous?.endDay,
    updatedAt,
    removed: true,
  };
}

export function parseGoal(value: unknown): Goal | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  const target = record.target;
  const startDay = record.startDay;
  const updatedAt = record.updatedAt;
  if (kind !== "total" && kind !== "weekly") return null;
  if (typeof target !== "number" || !Number.isInteger(target) || target < 1 || target > 1_000_000) return null;
  if (!isDayString(startDay)) return null;
  if (typeof updatedAt !== "string" || !updatedAt || updatedAt.length >= 40) return null;
  if (record.removed === true) {
    const goal: Goal = {
      kind,
      target,
      startDay,
      updatedAt,
      removed: true,
    };
    if (kind === "total" && isDayString(record.endDay)) goal.endDay = record.endDay;
    return goal;
  }
  if (kind === "total") {
    if (!isDayString(record.endDay)) return null;
    return { kind, target, startDay, endDay: record.endDay, updatedAt };
  }
  return { kind, target, startDay, updatedAt };
}
