/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { createGoal, type GoalInput } from "../plan/goals";
import { buildPlanReport } from "../plan/report";
import type { Goal, PlanReport } from "../plan/types";
import { formatWeekGoalLine, GoalPanel, GOAL_TARGET_MAX } from "./GoalPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

function setValue(input: HTMLInputElement, value: string) {
  valueSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const now = new Date(2026, 5, 15, 12); // 2026-06-15 local

function emptyReport(overrides: Partial<PlanReport> = {}): PlanReport {
  return {
    state: "none",
    week: {
      start: "2026-06-15",
      end: "2026-06-21",
      added: { done: 2 },
      learned: { done: 1 },
    },
    overall: {
      added: 0,
      learned: 0,
      slipped: 0,
      learnedBeforeGoal: 0,
      paceDelta: 0,
    },
    ...overrides,
  };
}

function activeReport(goal: Goal): PlanReport {
  return buildPlanReport({
    goal,
    pairWords: [],
    deckEntries: [],
    ledger: undefined,
    forward: new Map(),
    reverse: new Map(),
    now,
  });
}

let activeMount: { unmount: () => void } | null = null;

afterEach(() => {
  activeMount?.unmount();
  activeMount = null;
  document.body.replaceChildren();
});

function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(node);
  });
  const mounted = {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
  activeMount = mounted;
  return mounted;
}

function fillTarget(container: HTMLElement, value: string) {
  const input = container.querySelector('input[id$="-target"]') as HTMLInputElement;
  act(() => {
    setValue(input, value);
  });
}

function submitForm(container: HTMLElement) {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent === "Save goal");
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("GoalPanel", () => {
  it("shows the empty Set a goal form and this week's counts without targets", () => {
    const { container } = mount(
      <GoalPanel
        goal={undefined}
        report={emptyReport()}
        onSetGoal={() => null}
        onRemoveGoal={() => undefined}
        now={now}
      />,
    );
    expect(container.textContent).toContain("Set a goal");
    expect(container.textContent).toContain("Total by a date");
    expect(container.textContent).toContain("Every week");
    expect(container.textContent).toContain("New words added 2, newly learned 1");
    expect(container.textContent).toContain("Added = saved to My words");
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("creates a total-by-date goal with a computed end date", () => {
    const saved: GoalInput[] = [];
    const { container } = mount(
      <GoalPanel
        goal={undefined}
        report={emptyReport()}
        onSetGoal={(input) => {
          saved.push(input);
          return createGoal(input, "2026-06-15T00:00:00.000Z", now);
        }}
        onRemoveGoal={() => undefined}
        now={now}
      />,
    );
    fillTarget(container, "5000");
    const duration = container.querySelector('input[id$="-duration"]') as HTMLInputElement;
    act(() => {
      setValue(duration, "6");
    });
    expect(container.textContent).toMatch(/Ends on/i);
    submitForm(container);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      kind: "total",
      target: 5000,
      startDay: "2026-06-15",
      endDay: "2026-12-15",
    });
  });

  it("rejects non-positive and oversized targets", () => {
    const saved: GoalInput[] = [];
    const { container } = mount(
      <GoalPanel
        goal={undefined}
        report={emptyReport()}
        onSetGoal={(input) => {
          saved.push(input);
          return createGoal(input, undefined, now);
        }}
        onRemoveGoal={() => undefined}
        now={now}
      />,
    );
    fillTarget(container, "0");
    submitForm(container);
    expect(saved).toHaveLength(0);
    expect(container.textContent).toContain(`1 to ${GOAL_TARGET_MAX}`);

    fillTarget(container, String(GOAL_TARGET_MAX + 1));
    submitForm(container);
    expect(saved).toHaveLength(0);
  });

  it("edits a goal while keeping the start date unless changed", () => {
    const goal = createGoal(
      { kind: "weekly", target: 10, startDay: "2026-05-01" },
      "2026-05-01T00:00:00.000Z",
      now,
    )!;
    const saved: GoalInput[] = [];
    const { container } = mount(
      <GoalPanel
        goal={goal}
        report={activeReport(goal)}
        onSetGoal={(input) => {
          saved.push(input);
          return createGoal(input, "2026-06-15T00:00:00.000Z", now);
        }}
        onRemoveGoal={() => undefined}
        now={now}
      />,
    );
    expect(container.textContent).toContain("10 words every week");
    const edit = [...container.querySelectorAll("button")].find((item) => item.textContent === "Edit");
    act(() => {
      edit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    fillTarget(container, "20");
    submitForm(container);
    expect(saved[0]).toMatchObject({ kind: "weekly", target: 20, startDay: "2026-05-01" });
  });

  it("asks for confirmation before removing and keeps history via the callback", () => {
    const goal = createGoal(
      { kind: "weekly", target: 5, startDay: "2026-06-01" },
      "2026-06-01T00:00:00.000Z",
      now,
    )!;
    let removed = 0;
    const { container } = mount(
      <GoalPanel
        goal={goal}
        report={activeReport(goal)}
        onSetGoal={() => null}
        onRemoveGoal={() => {
          removed += 1;
        }}
        now={now}
      />,
    );
    const remove = [...container.querySelectorAll("button")].find((item) => item.textContent === "Remove");
    act(() => {
      remove?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("Remove this goal?");
    expect(container.textContent).toContain("history stays");
    const confirm = [...container.querySelectorAll("button")].find((item) => item.textContent === "Remove goal");
    act(() => {
      confirm?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(removed).toBe(1);
  });

  it("renders active, reached, and ended states with accessible meters", () => {
    const total = createGoal(
      { kind: "total", target: 100, startDay: "2026-01-01", endDay: "2026-12-31" },
      "2026-01-01T00:00:00.000Z",
      now,
    )!;
    const reached: PlanReport = {
      ...activeReport(total),
      state: "reached",
      week: {
        start: "2026-06-15",
        end: "2026-06-21",
        added: { done: 12, target: 10 },
        learned: { done: 8, target: 10 },
      },
      overall: {
        added: 100,
        learned: 100,
        goalTotal: 100,
        slipped: 2,
        learnedBeforeGoal: 3,
        paceDelta: 5,
      },
    };
    const { container, unmount } = mount(
      <GoalPanel goal={total} report={reached} onSetGoal={() => null} onRemoveGoal={() => undefined} now={now} />,
    );
    expect(container.textContent).toContain("Reached");
    expect(container.textContent).toContain("New words added 12 / 10");
    expect(container.textContent).toContain("over target");
    expect(container.textContent).toContain("Learned now 100 / 100");
    expect(container.textContent).toContain("2 slipped");
    expect(container.textContent).toContain("3 learned before this goal");
    const bars = container.querySelectorAll('[role="progressbar"]');
    expect(bars).toHaveLength(2);
    expect(bars[0]?.getAttribute("aria-valuenow")).toBe("12");
    expect(bars[0]?.getAttribute("aria-valuemax")).toBe("10");
    unmount();

    const endedGoal = createGoal(
      { kind: "total", target: 50, startDay: "2026-01-01", endDay: "2026-01-31" },
      "2026-01-01T00:00:00.000Z",
      now,
    )!;
    const ended = { ...activeReport(endedGoal), state: "ended" as const };
    const again = mount(
      <GoalPanel goal={endedGoal} report={ended} onSetGoal={() => null} onRemoveGoal={() => undefined} now={now} />,
    );
    expect(again.container.textContent).toContain("Ended");
    expect(again.container.textContent).toContain("Edit goal");
  });

  it("explains when weekly targets are prorated for a mid-week goal start", () => {
    const partialNow = new Date(2026, 11, 31, 12); // Thu Dec 31
    const goal = createGoal(
      { kind: "total", target: 5000, startDay: "2026-12-31", endDay: "2027-07-01" },
      "2026-12-31T00:00:00.000Z",
      partialNow,
    )!;
    const report = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: partialNow,
    });
    expect(report.week.learned.target).toBe(110);
    const { container } = mount(
      <GoalPanel
        goal={goal}
        report={report}
        onSetGoal={() => null}
        onRemoveGoal={() => undefined}
        now={partialNow}
      />,
    );
    expect(container.textContent).toMatch(/prorated for a shorter week/i);
    expect(container.textContent).toMatch(/goal started/i);
    expect(container.textContent).toContain("New words added 0 / 110");
  });

  it("does not claim weekly-goal targets are prorated for a mid-week start", () => {
    const partialNow = new Date(2026, 11, 31, 12);
    const goal = createGoal(
      { kind: "weekly", target: 20, startDay: "2026-12-31" },
      "2026-12-31T00:00:00.000Z",
      partialNow,
    )!;
    const report = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: partialNow,
    });
    expect(report.week.learned.target).toBe(20);
    const { container } = mount(
      <GoalPanel
        goal={goal}
        report={report}
        onSetGoal={() => null}
        onRemoveGoal={() => undefined}
        now={partialNow}
      />,
    );
    expect(container.textContent).not.toMatch(/prorated for a shorter week/i);
    expect(container.textContent).toContain("New words added 0 / 20");
  });

  it("shows weekly overall progress against expectedSoFar", () => {
    const goal = createGoal(
      { kind: "weekly", target: 20, startDay: "2026-06-01" },
      "2026-06-01T00:00:00.000Z",
      now,
    )!;
    const report: PlanReport = {
      state: "active",
      week: {
        start: "2026-06-15",
        end: "2026-06-21",
        added: { done: 4, target: 20 },
        learned: { done: 3, target: 20 },
      },
      overall: {
        added: 10,
        learned: 15,
        expectedSoFar: 40,
        slipped: 0,
        learnedBeforeGoal: 0,
        paceDelta: -25,
      },
    };
    const { container } = mount(
      <GoalPanel goal={goal} report={report} onSetGoal={() => null} onRemoveGoal={() => undefined} now={now} />,
    );
    expect(container.textContent).toContain("Learned now 15 / 40 expected so far");
    expect(container.textContent).toContain("behind even pace");
  });

  it("switches the displayed goal when the pair's goal prop changes", () => {
    const enPl = createGoal(
      { kind: "weekly", target: 7, startDay: "2026-06-01" },
      "2026-06-01T00:00:00.000Z",
      now,
    )!;
    const deEn = createGoal(
      { kind: "weekly", target: 15, startDay: "2026-05-01" },
      "2026-05-01T00:00:00.000Z",
      now,
    )!;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    activeMount = {
      unmount() {
        act(() => root.unmount());
        container.remove();
      },
    };
    act(() => {
      root.render(
        <GoalPanel
          goal={enPl}
          report={activeReport(enPl)}
          onSetGoal={() => null}
          onRemoveGoal={() => undefined}
          now={now}
        />,
      );
    });
    expect(container.textContent).toContain("7 words every week");
    act(() => {
      root.render(
        <GoalPanel
          goal={deEn}
          report={activeReport(deEn)}
          onSetGoal={() => null}
          onRemoveGoal={() => undefined}
          now={now}
        />,
      );
    });
    expect(container.textContent).toContain("15 words every week");
    expect(container.textContent).not.toContain("7 words every week");
  });
});

describe("formatWeekGoalLine", () => {
  it("returns a compact line only when weekly targets exist", () => {
    expect(formatWeekGoalLine(emptyReport())).toBeNull();
    expect(
      formatWeekGoalLine(
        emptyReport({
          week: {
            start: "2026-06-15",
            end: "2026-06-21",
            added: { done: 3, target: 10 },
            learned: { done: 2, target: 10 },
          },
        }),
      ),
    ).toBe("This week: added 3/10, learned 2/10");
  });
});
