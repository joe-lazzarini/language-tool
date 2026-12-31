import { FormEvent, useEffect, useId, useState } from "react";
import { addDays, formatDay, isFutureDay, parseDay, startOfLocalDay } from "../plan/dates";
import { createGoal, isActiveGoal, type GoalInput } from "../plan/goals";
import type { Goal, PlanReport } from "../plan/types";

export const GOAL_TARGET_MAX = 100_000;

const HELP =
  "Added = saved to My words, or first practiced from the built-in deck; learned = last two answers right and not weak.";

type DurationUnit = "weeks" | "months";
type FormKind = "total" | "weekly";

type Draft = {
  kind: FormKind;
  target: string;
  startDay: string;
  duration: string;
  unit: DurationUnit;
};

function todayDay(now = new Date()): string {
  return formatDay(startOfLocalDay(now));
}

function endDayFromDuration(startDay: string, amount: number, unit: DurationUnit): string | null {
  const start = parseDay(startDay);
  if (!start || !Number.isInteger(amount) || amount < 1) return null;
  if (unit === "weeks") return formatDay(addDays(start, amount * 7));
  return formatDay(new Date(start.getFullYear(), start.getMonth() + amount, start.getDate()));
}

function durationFromGoal(goal: Goal): { duration: string; unit: DurationUnit } {
  if (goal.kind !== "total" || !goal.endDay) return { duration: "6", unit: "months" };
  const start = parseDay(goal.startDay);
  const end = parseDay(goal.endDay);
  if (!start || !end) return { duration: "6", unit: "months" };
  for (let months = 1; months <= 120; months += 1) {
    const candidate = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
    if (formatDay(candidate) === goal.endDay) return { duration: String(months), unit: "months" };
  }
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const weeks = Math.max(1, Math.round(days / 7));
  return { duration: String(weeks), unit: "weeks" };
}

function emptyDraft(now = new Date()): Draft {
  return {
    kind: "total",
    target: "",
    startDay: todayDay(now),
    duration: "6",
    unit: "months",
  };
}

function draftFromGoal(goal: Goal): Draft {
  const { duration, unit } = durationFromGoal(goal);
  return {
    kind: goal.kind,
    target: String(goal.target),
    startDay: goal.startDay,
    duration,
    unit,
  };
}

function parsePositiveInt(raw: string, max = GOAL_TARGET_MAX): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 1 || value > max) return null;
  return value;
}

function displayDay(day: string): string {
  const parsed = parseDay(day);
  if (!parsed) return day;
  return parsed.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function paceText(delta: number): string {
  const rounded = Math.round(Math.abs(delta));
  if (rounded === 0) return "On even pace";
  if (delta > 0) return `${rounded} ahead of even pace`;
  return `${rounded} behind even pace`;
}

/** True when a total-by-date goal covers fewer than the Mon–Sun week shown. Weekly goals stay fixed. */
function isPartialGoalWeek(goal: Goal, week: PlanReport["week"]): boolean {
  if (goal.kind !== "total") return false;
  if (goal.startDay > week.start) return true;
  if (goal.endDay && goal.endDay < week.end) return true;
  return false;
}

function Meter({
  label,
  done,
  target,
}: {
  label: string;
  done: number;
  target: number;
}) {
  const pct = target > 0 ? Math.round((done / target) * 100) : 0;
  const fill = target > 0 ? Math.min(100, (done / target) * 100) : 0;
  const over = target > 0 && done > target;
  return (
    <div className="goal-meter">
      <div className="goal-meter-head">
        <p className="goal-meter-label">
          {label} {done} / {target}
        </p>
        <p className={`goal-meter-pct${over ? " over" : ""}`}>
          {pct}%{over ? " — over target" : ""}
        </p>
      </div>
      <div
        className="goal-meter-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuenow={done}
        aria-valuemax={target}
        aria-label={`${label} ${done} of ${target}`}
      >
        <span className="goal-meter-fill" style={{ width: `${fill}%` }} />
      </div>
    </div>
  );
}

export function GoalPanel({
  goal,
  report,
  onSetGoal,
  onRemoveGoal,
  now = new Date(),
}: {
  goal: Goal | undefined;
  report: PlanReport;
  onSetGoal: (input: GoalInput) => Goal | null;
  onRemoveGoal: () => void;
  now?: Date;
}) {
  const active = isActiveGoal(goal) ? goal : undefined;
  const formId = useId();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(now));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEditing(false);
    setConfirmRemove(false);
    setError(null);
    setDraft(active ? draftFromGoal(active) : emptyDraft(now));
    // Reset when the persisted goal for this pair changes (including create/remove).
    // Intentionally omit `now` so a new Date() from the parent does not wipe the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- now is only for initial defaults / tests
  }, [active?.updatedAt, active?.kind, active?.target, active?.startDay, active?.endDay, active?.removed]);

  const previewEnd =
    draft.kind === "total"
      ? endDayFromDuration(draft.startDay, Number(draft.duration) || 0, draft.unit)
      : null;

  function openEdit() {
    if (!active) return;
    // Prefills startDay from the saved goal; the user can still change it.
    setDraft(draftFromGoal(active));
    setError(null);
    setConfirmRemove(false);
    setEditing(true);
  }

  function cancelEdit() {
    if (!active) return;
    setEditing(false);
    setError(null);
    setConfirmRemove(false);
    setDraft(draftFromGoal(active));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const target = parsePositiveInt(draft.target);
    if (target === null) {
      setError(`Enter a whole number from 1 to ${GOAL_TARGET_MAX}.`);
      return;
    }
    if (!parseDay(draft.startDay)) {
      setError("Choose a valid start date.");
      return;
    }
    if (isFutureDay(draft.startDay, now)) {
      setError("Start date cannot be in the future.");
      return;
    }

    let input: GoalInput;
    if (draft.kind === "weekly") {
      input = { kind: "weekly", target, startDay: draft.startDay };
    } else {
      const duration = parsePositiveInt(draft.duration, GOAL_TARGET_MAX);
      if (duration === null) {
        setError("Duration must be a whole number of at least 1.");
        return;
      }
      const endDay = endDayFromDuration(draft.startDay, duration, draft.unit);
      if (!endDay) {
        setError("Could not compute an end date from that duration.");
        return;
      }
      input = { kind: "total", target, startDay: draft.startDay, endDay };
    }

    // Mirror createGoal so the form surfaces the same failures.
    if (!createGoal(input, undefined, now)) {
      setError("That goal could not be saved. Check the dates and try again.");
      return;
    }
    const saved = onSetGoal(input);
    if (!saved) {
      setError("That goal could not be saved. Check the dates and try again.");
      return;
    }
    setEditing(false);
    setConfirmRemove(false);
    setError(null);
  }

  function confirmRemoval() {
    onRemoveGoal();
    setConfirmRemove(false);
    setEditing(false);
    setDraft(emptyDraft(now));
  }

  const showForm = !active || editing;
  const week = report.week;
  const overall = report.overall;
  const hasWeekTargets = week.added.target !== undefined && week.learned.target !== undefined;

  return (
    <section className="goal-panel" aria-labelledby={`${formId}-title`}>
      <div className="goal-panel-head">
        <h2 id={`${formId}-title`}>Goal</h2>
        {active && !editing ? (
          <div className="goal-panel-actions">
            <button type="button" className="secondary slim" onClick={openEdit}>
              Edit
            </button>
            {!confirmRemove ? (
              <button type="button" className="secondary slim" onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {confirmRemove ? (
        <div className="goal-confirm" role="status">
          <p className="hint">Remove this goal? Your word history stays.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={confirmRemoval}>
              Remove goal
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {active && !editing ? (
        <div className="goal-status" role="status">
          {report.state === "reached" ? <p className="goal-state-pill reached">Reached</p> : null}
          {report.state === "ended" ? (
            <>
              <p className="goal-state-pill ended">Ended</p>
              <p className="hint">
                This goal’s end date has passed.{" "}
                <button type="button" className="linkish" onClick={openEdit}>
                  Edit goal
                </button>
              </p>
            </>
          ) : null}
          {report.state === "active" ? <p className="goal-state-pill active">In progress</p> : null}
          <p className="hint goal-summary">
            {active.kind === "total"
              ? `${active.target.toLocaleString()} words by ${displayDay(active.endDay!)} (started ${displayDay(active.startDay)})`
              : `${active.target.toLocaleString()} words every week (started ${displayDay(active.startDay)})`}
          </p>
        </div>
      ) : null}

      {showForm ? (
        <form className="goal-form" onSubmit={submit} noValidate>
          <p className="mine-empty-title">{active ? "Edit goal" : "Set a goal"}</p>
          <div className="field">
            <span className="label" id={`${formId}-kind`}>
              Type
            </span>
            <div className="segment" role="group" aria-labelledby={`${formId}-kind`}>
              <button
                type="button"
                className={draft.kind === "total" ? "on" : ""}
                aria-pressed={draft.kind === "total"}
                onClick={() => setDraft((prev) => ({ ...prev, kind: "total" }))}
              >
                Total by a date
              </button>
              <button
                type="button"
                className={draft.kind === "weekly" ? "on" : ""}
                aria-pressed={draft.kind === "weekly"}
                onClick={() => setDraft((prev) => ({ ...prev, kind: "weekly" }))}
              >
                Every week
              </button>
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor={`${formId}-target`}>
              {draft.kind === "weekly" ? "Words each week" : "Total words"}
            </label>
            <input
              id={`${formId}-target`}
              className="textin"
              inputMode="numeric"
              autoComplete="off"
              value={draft.target}
              onChange={(event) => setDraft((prev) => ({ ...prev, target: event.target.value }))}
            />
          </div>

          {draft.kind === "total" ? (
            <div className="goal-duration">
              <div className="field">
                <label className="label" htmlFor={`${formId}-duration`}>
                  Duration
                </label>
                <input
                  id={`${formId}-duration`}
                  className="textin"
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft.duration}
                  onChange={(event) => setDraft((prev) => ({ ...prev, duration: event.target.value }))}
                />
              </div>
              <div className="field">
                <span className="label" id={`${formId}-unit`}>
                  Unit
                </span>
                <div className="segment" role="group" aria-labelledby={`${formId}-unit`}>
                  <button
                    type="button"
                    className={draft.unit === "weeks" ? "on" : ""}
                    aria-pressed={draft.unit === "weeks"}
                    onClick={() => setDraft((prev) => ({ ...prev, unit: "weeks" }))}
                  >
                    Weeks
                  </button>
                  <button
                    type="button"
                    className={draft.unit === "months" ? "on" : ""}
                    aria-pressed={draft.unit === "months"}
                    onClick={() => setDraft((prev) => ({ ...prev, unit: "months" }))}
                  >
                    Months
                  </button>
                </div>
              </div>
              {previewEnd ? (
                <p className="hint goal-end-preview">Ends on {displayDay(previewEnd)}</p>
              ) : (
                <p className="hint goal-end-preview">Enter a duration to see the end date.</p>
              )}
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor={`${formId}-start`}>
              Start date
            </label>
            <input
              id={`${formId}-start`}
              className="textin"
              type="date"
              max={todayDay(now)}
              value={draft.startDay}
              onChange={(event) => setDraft((prev) => ({ ...prev, startDay: event.target.value }))}
            />
            <p className="hint">Defaults to today. Past dates are fine; future dates are not.</p>
          </div>

          {error ? (
            <p className="bad-text" role="alert">
              {error}
            </p>
          ) : null}

          <div className="actions">
            <button type="submit" className="primary">
              Save goal
            </button>
            {active ? (
              <button type="button" className="secondary" onClick={cancelEdit}>
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      <div className="goal-week">
        <h3>
          This week
          <span className="goal-week-range">
            {" "}
            ({displayDay(week.start)} – {displayDay(week.end)})
          </span>
        </h3>
        {hasWeekTargets ? (
          <>
            {active && isPartialGoalWeek(active, week) ? (
              <p className="hint goal-week-prorate">
                Targets are prorated for a shorter week
                {active.startDay > week.start
                  ? ` (goal started ${displayDay(active.startDay)})`
                  : active.endDay && active.endDay < week.end
                    ? ` (goal ends ${displayDay(active.endDay)})`
                    : ""}
                .
              </p>
            ) : null}
            <Meter label="New words added" done={week.added.done} target={week.added.target!} />
            <Meter label="Newly learned" done={week.learned.done} target={week.learned.target!} />
          </>
        ) : (
          <p className="hint">
            New words added {week.added.done}, newly learned {week.learned.done}. Set a goal to get weekly targets.
          </p>
        )}
      </div>

      {active ? (
        <div className="goal-overall">
          <h3>Overall</h3>
          {active.kind === "total" && overall.goalTotal !== undefined ? (
            <>
              <p className="goal-overall-line">
                Learned now {overall.learned} / {overall.goalTotal}
              </p>
              <p className="goal-overall-line">
                Added {overall.added} / {overall.goalTotal}
              </p>
            </>
          ) : null}
          {active.kind === "weekly" && overall.expectedSoFar !== undefined ? (
            <p className="goal-overall-line">
              Learned now {overall.learned} / {overall.expectedSoFar} expected so far
            </p>
          ) : null}
          <p className="hint">{paceText(overall.paceDelta)}</p>
          {overall.slipped > 0 ? (
            <p className="hint">
              {overall.slipped} slipped (no longer known, or weak)
            </p>
          ) : null}
          {overall.learnedBeforeGoal > 0 ? (
            <p className="hint">{overall.learnedBeforeGoal} learned before this goal</p>
          ) : null}
        </div>
      ) : null}

      <p className="hint goal-help">{HELP}</p>
    </section>
  );
}

/** Compact home-screen line when a goal exists. */
export function formatWeekGoalLine(report: PlanReport): string | null {
  const addedTarget = report.week.added.target;
  const learnedTarget = report.week.learned.target;
  if (addedTarget === undefined || learnedTarget === undefined) return null;
  return `This week: added ${report.week.added.done}/${addedTarget}, learned ${report.week.learned.done}/${learnedTarget}`;
}
