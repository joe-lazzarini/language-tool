/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PracticeSentence } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixtures: PracticeSentence[] = [
  {
    id: "s1",
    frame: "vi",
    structure: "svo",
    wordIds: ["a"],
    prompt: "The cat sleeps.",
    accepted: ["Kot śpi."],
    difficulty: 0,
  },
  {
    id: "s2",
    frame: "vi",
    structure: "svo",
    wordIds: ["b"],
    prompt: "The dog runs.",
    accepted: ["Pies biega."],
    difficulty: 0,
  },
  {
    id: "s3",
    frame: "vi",
    structure: "svo",
    wordIds: ["c"],
    prompt: "The bird sings.",
    accepted: ["Ptak śpiewa."],
    difficulty: 0,
  },
  {
    id: "s4",
    frame: "vi",
    structure: "svo",
    wordIds: ["d"],
    prompt: "The child reads.",
    accepted: ["Dziecko czyta."],
    difficulty: 0,
  },
];

vi.mock("./load", () => ({
  loadGrammar: async () => ({ version: 1, words: {} }),
  loadSentencePack: async () => ({
    frames: { vi: "{n} {v}.", vt: "{n} {v} {n}.", adj: "{n} {a}." },
  }),
}));

vi.mock("./vocab", () => ({
  buildVocabIndex: () => ({
    nouns: [],
    verbs: [],
    adjectives: [],
    byId: new Map(),
    byPos: { noun: [], verb: [], adjective: [] },
  }),
}));

vi.mock("./rows", () => ({
  sentenceRows: () => [],
}));

vi.mock("./generate", () => ({
  MIN_READY_SENTENCES: 4,
  SENTENCE_ROUND: 8,
  generateSentences: () => fixtures,
  sampleSentences: (sentences: PracticeSentence[]) => sentences.slice(0, 2),
  progressFromStats: () => ({ knownCount: 4, avgAccuracy: 1 }),
  unlockHint: () => "",
}));

import { SentenceQuiz } from "./SentenceQuiz";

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

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function buttonNamed(container: HTMLElement, name: string) {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === name);
  if (!(found instanceof HTMLButtonElement)) throw new Error(`missing button ${name}`);
  return found;
}

function answerInput(container: HTMLElement) {
  const input = container.querySelector("#sentence-answer");
  if (!(input instanceof HTMLInputElement)) throw new Error("missing sentence answer input");
  return input;
}

const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

function setValue(input: HTMLInputElement, value: string) {
  act(() => {
    valueSetter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.setSelectionRange(value.length, value.length);
  });
}

function pressKey(
  key: string,
  {
    repeat = false,
    target = document.activeElement,
  }: { repeat?: boolean; target?: EventTarget | null } = {},
) {
  const node = target instanceof Element ? target : document.body;
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    repeat,
  });
  act(() => {
    node.dispatchEvent(event);
    if (event.defaultPrevented || !(node instanceof HTMLInputElement) || node.disabled || node.readOnly) return;
    if (key === "Enter" && node.form) {
      node.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  });
  return event;
}

function releaseKey(key: string, target: EventTarget | null = document.activeElement) {
  const node = target instanceof Element ? target : document.body;
  act(() => {
    node.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  });
}

async function startRound() {
  const { container } = mount(
    <SentenceQuiz
      from="en"
      to="pl"
      studyEntries={[]}
      revision={1}
      read={() => new Map()}
      onToggleManual={() => undefined}
      onExit={() => undefined}
    />,
  );
  await flush();
  act(() => {
    buttonNamed(container, "Start sentence quiz").click();
  });
  expect(container.querySelector(".prompt")?.textContent).toBe("The cat sleeps.");
  return container;
}

describe("SentenceQuiz advance after a miss", () => {
  it("shows Next after a wrong answer without requiring a retype Confirm", async () => {
    const container = await startRound();
    const input = answerInput(container);
    setValue(input, "nope");
    pressKey("Enter", { target: input });
    releaseKey("Enter");

    expect(container.querySelector(".bad-text")?.textContent).toBe("Incorrect");
    expect(container.querySelector(".retype-hint")).toBeNull();
    expect(container.querySelector(".advance-hint")?.textContent).toBe("Press Enter or Space");
    expect(buttonNamed(container, "Next")).toBeTruthy();
    expect(answerInput(container).disabled).toBe(true);

    pressKey(" ");
    releaseKey(" ");
    expect(container.querySelector(".prompt")?.textContent).toBe("The dog runs.");
    expect(container.textContent).toContain("0 correct");
  });

  it("advances with Next after Skip without retyping the sentence", async () => {
    const container = await startRound();
    act(() => {
      buttonNamed(container, "Skip").click();
    });

    expect(container.querySelector(".bad-text")?.textContent).toBe("Incorrect");
    expect(container.querySelector(".retype-hint")).toBeNull();
    expect(container.querySelector(".advance-hint")?.textContent).toBe("Press Enter or Space");

    act(() => {
      buttonNamed(container, "Next").click();
    });
    expect(container.querySelector(".prompt")?.textContent).toBe("The dog runs.");
  });

  it("records the miss and still finishes when Enter advances after Skip", async () => {
    const container = await startRound();
    act(() => {
      buttonNamed(container, "Skip").click();
    });
    pressKey("Enter");
    releaseKey("Enter");
    expect(container.querySelector(".prompt")?.textContent).toBe("The dog runs.");

    act(() => {
      buttonNamed(container, "Skip").click();
    });
    pressKey(" ");
    releaseKey(" ");

    expect(container.textContent).toContain("0 / 2");
    expect(container.textContent).toContain("Missed (2)");
    expect(container.textContent).toContain("Kot śpi.");
    expect(container.textContent).toContain("Pies biega.");
  });
});
