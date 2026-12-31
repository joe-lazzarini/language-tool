/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Home } from "../App";
import type { Settings } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const baseSettings: Settings = {
  mode: "quiz",
  from: "en",
  to: "pl",
  range: "top100",
  size: 10,
  focus: "all",
  noveltyBias: "medium",
};

const sentence = {
  loading: false,
  error: null,
  known: 0,
  ready: 0,
  unlockHint: "Learn more words first.",
};

let active: { unmount: () => void } | null = null;

afterEach(() => {
  active?.unmount();
  active = null;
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
  active = mounted;
  return mounted;
}

function renderHome(overrides: Partial<Parameters<typeof Home>[0]> = {}) {
  return mount(
    <Home
      settings={baseSettings}
      setSettings={() => undefined}
      pairCount={100}
      pool={100}
      customCount={0}
      otherPairs={[]}
      weakInBand={0}
      sentence={sentence}
      onStart={() => undefined}
      onAdd={() => undefined}
      onImport={() => undefined}
      onList={() => undefined}
      onProgress={() => undefined}
      onSentence={() => undefined}
      {...overrides}
    />,
  );
}

describe("Home practice source", () => {
  it("puts My words in Which words and labels the start button", () => {
    const { container } = renderHome({ customCount: 12, pool: 100 });
    const chips = [...container.querySelectorAll(".chips .chip")].map((item) => item.textContent);
    expect(chips[0]).toBe("My words (12)");
    expect(chips).toContain("First 100");
    expect(container.querySelector(".chips .chip-mine")?.textContent).toBe("My words (12)");
    expect(container.querySelector(".mine-select")).toBeNull();
    expect(container.querySelector(".primary")?.textContent).toBe("Start quiz · First 100");
  });

  it("shows an empty state for My words with a pair note and Add a word", () => {
    const { container } = renderHome({
      settings: { ...baseSettings, range: "mine" },
      customCount: 0,
      pool: 0,
      otherPairs: [],
    });
    expect(container.querySelector(".mine-empty")?.textContent).toContain("No words for English–Polish yet");
    expect(container.querySelector(".mine-empty")?.textContent).toContain("per language pair");
    expect(container.querySelector(".primary")).toBeNull();
    const add = [...container.querySelectorAll("button")].find((item) => item.textContent === "Add a word");
    expect(add).toBeTruthy();
  });

  it("offers other pairs when My words is empty for the current pair", () => {
    const switches: string[] = [];
    const { container } = renderHome({
      settings: { ...baseSettings, range: "mine" },
      customCount: 0,
      pool: 0,
      otherPairs: [{ pair: ["de", "en"], count: 3, label: "German–English" }],
      setSettings: (next) => {
        switches.push(`${next.from}-${next.to}-${next.range}`);
      },
    });
    expect(container.textContent).toContain("Saved on other pairs");
    const chip = [...container.querySelectorAll(".mine-empty .chip")].find((item) =>
      item.textContent?.includes("German–English"),
    );
    expect(chip).toBeTruthy();
    act(() => {
      chip?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(switches[0]).toBe("en-de-mine");
  });

  it("keeps Weak words focus while My words is selected", () => {
    const { container } = renderHome({
      settings: { ...baseSettings, range: "mine", focus: "weak", mode: "study" },
      customCount: 4,
      pool: 4,
      weakInBand: 2,
    });
    expect(container.querySelector(".primary")?.textContent).toBe("Start study · My words (4)");
    const focusOn = [...container.querySelectorAll(".segment button.on")].map((item) => item.textContent);
    expect(focusOn).toContain("Weak words");
  });

  it("offers a Progress shortcut beside Your words", () => {
    const opens: string[] = [];
    const { container } = renderHome({
      onProgress: () => opens.push("progress"),
    });
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === "Progress");
    expect(button).toBeTruthy();
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(opens).toEqual(["progress"]);
  });

  it("shows a compact this-week goal line near Progress when a goal exists", () => {
    const { container } = renderHome({
      weekGoalLine: "This week: added 3/10, learned 2/10",
    });
    expect(container.querySelector(".progress-week-line")?.textContent).toBe(
      "This week: added 3/10, learned 2/10",
    );
  });

  it("hides the this-week goal line when there is no goal", () => {
    const { container } = renderHome({ weekGoalLine: null });
    expect(container.querySelector(".progress-week-line")).toBeNull();
  });

  it("offers Import words beside Add a word", () => {
    const opens: string[] = [];
    const { container } = renderHome({
      onImport: () => opens.push("import"),
    });
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === "Import words");
    expect(button).toBeTruthy();
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(opens).toEqual(["import"]);
  });

  it("keeps Import words, Progress, and the this-week goal line together", () => {
    const { container } = renderHome({
      weekGoalLine: "This week: added 3/10, learned 2/10",
    });
    const labels = [...container.querySelectorAll(".words-tools button")].map((item) => item.textContent);
    expect(labels).toContain("Import words");
    expect(labels).toContain("Progress");
    expect(container.querySelector(".progress-week-line")?.textContent).toContain("This week:");
  });

  it("exposes Newer words bias next to study options", () => {
    const changes: string[] = [];
    const { container } = renderHome({
      setSettings: (next) => {
        changes.push(next.noveltyBias);
      },
    });
    expect(container.textContent).toContain("Newer words");
    expect(container.textContent).toContain("Prefers less-practiced words");
    const strong = [...container.querySelectorAll(".segment button")].find(
      (item) => item.textContent === "Strong",
    );
    expect(strong).toBeTruthy();
    act(() => {
      strong?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(changes[0]).toBe("strong");
  });
});
