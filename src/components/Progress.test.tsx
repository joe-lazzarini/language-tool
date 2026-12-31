import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { recordAttempt, type WordStat } from "../accuracy/stats";
import type { PlanReport } from "../plan/types";
import type { Entry } from "../types";
import { Progress } from "./Progress";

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

function solid(now = 1): WordStat {
  return recordAttempt(recordAttempt(undefined, true, now), true, now + 1);
}

function missed(now = 1): WordStat {
  return recordAttempt(undefined, false, now);
}

const emptyPlan: PlanReport = {
  state: "none",
  week: {
    start: "2026-06-15",
    end: "2026-06-21",
    added: { done: 0 },
    learned: { done: 0 },
  },
  overall: {
    added: 0,
    learned: 0,
    slipped: 0,
    learnedBeforeGoal: 0,
    paceDelta: 0,
  },
};

function renderProgress(extra: Partial<Parameters<typeof Progress>[0]> = {}) {
  return renderToStaticMarkup(
    <Progress
      entries={[entry("a", "cat", "kot"), entry("b", "dog", "pies")]}
      from="en"
      to="pl"
      forward={new Map()}
      reverse={new Map()}
      planReport={emptyPlan}
      goal={undefined}
      onSetGoal={() => null}
      onRemoveGoal={() => undefined}
      onBack={() => undefined}
      {...extra}
    />,
  );
}

describe("Progress view", () => {
  it("shows the goal panel, pair counts, stacked bar legend, and empty practice state", () => {
    const html = renderProgress();
    expect(html).toContain("Progress");
    expect(html).toContain("Goal");
    expect(html).toContain("Set a goal");
    expect(html).toContain("English–Polish");
    expect(html).toContain("Known");
    expect(html).toContain("Learning");
    expect(html).toContain("Not yet");
    expect(html).toContain("Total");
    expect(html).toContain("No practice yet");
    expect(html).toContain("Hardest words");
    expect(html).toContain("comes from your answers");
    expect(html).not.toContain("Practice weak words");
    expect(html).not.toContain("marked known");
    expect(html).not.toContain("Mark known");
  });

  it("lists hardest words with accuracy and offers a weak-words shortcut", () => {
    let hard = missed(1);
    hard = recordAttempt(hard, false, 2);
    hard = recordAttempt(hard, false, 3);
    hard = recordAttempt(hard, true, 4);

    const forward = new Map<string, WordStat>([
      ["hard", hard],
      ["known", solid(10)],
    ]);
    const entries = [
      entry("hard", "cat", "kot"),
      entry("known", "dog", "pies"),
      entry("fresh", "fish", "ryba", true),
    ];

    const html = renderProgress({
      entries,
      forward,
      onPracticeWeak: () => undefined,
    });

    expect(html).toContain("Practice weak words");
    expect(html).toContain("cat");
    expect(html).toContain("kot");
    expect(html).toContain("25%");
    expect(html).toContain("1/4 correct");
    expect(html).toContain("weak");
    expect(html).toContain("last two answers");
    expect(html).not.toContain("marked known");
    expect(html).not.toContain("earned by answering");
    expect(html).not.toContain("Mark known");
    expect(html).not.toContain("No practice yet");
  });
});
