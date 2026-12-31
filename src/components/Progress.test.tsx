import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { recordAttempt, withManual, type WordStat } from "../accuracy/stats";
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

describe("Progress view", () => {
  it("shows pair counts, the stacked bar legend, and an empty practice state", () => {
    const html = renderToStaticMarkup(
      <Progress
        entries={[entry("a", "cat", "kot"), entry("b", "dog", "pies")]}
        from="en"
        to="pl"
        forward={new Map()}
        reverse={new Map()}
        onBack={() => undefined}
      />,
    );
    expect(html).toContain("Progress");
    expect(html).toContain("English–Polish");
    expect(html).toContain("Known");
    expect(html).toContain("Learning");
    expect(html).toContain("Not yet");
    expect(html).toContain("Total");
    expect(html).toContain("No practice yet");
    expect(html).toContain("Hardest words");
    expect(html).not.toContain("Practice weak words");
  });

  it("lists hardest words with accuracy and offers a weak-words shortcut", () => {
    let hard = missed(1);
    hard = recordAttempt(hard, false, 2);
    hard = recordAttempt(hard, false, 3);
    hard = recordAttempt(hard, true, 4);

    const forward = new Map<string, WordStat>([
      ["hard", hard],
      ["known", solid(10)],
      ["manual", withManual(undefined, true, 1)!],
    ]);
    const entries = [
      entry("hard", "cat", "kot"),
      entry("known", "dog", "pies"),
      entry("manual", "bird", "ptak", true),
      entry("fresh", "fish", "ryba"),
    ];

    const html = renderToStaticMarkup(
      <Progress
        entries={entries}
        from="en"
        to="pl"
        forward={forward}
        reverse={new Map()}
        onPracticeWeak={() => undefined}
        onBack={() => undefined}
      />,
    );

    expect(html).toContain("Practice weak words");
    expect(html).toContain("cat");
    expect(html).toContain("kot");
    expect(html).toContain("25%");
    expect(html).toContain("1/4 correct");
    expect(html).toContain("weak");
    expect(html).toContain("marked known");
    expect(html).toContain("earned by answering");
    expect(html).not.toContain("No practice yet");
  });
});
