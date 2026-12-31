/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { createCustomWord, withCustomEntries, toEntry } from "../lib/customWords";
import { findDraftDuplicate } from "../lib/duplicates";
import { summarizePairProgress } from "../accuracy/progress";
import { WORD_LIST_PAGE_SIZE, WordList } from "./WordList";
import type { Entry } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function makeCustom(count: number) {
  return Array.from({ length: count }, (_, index) =>
    createCustomWord({
      id: `custom-scale-${index}`,
      pos: "noun",
      pair: ["en", "pl"],
      forms: {
        en: { text: `scale${index}`, accepted: [{ text: `scale${index}` }] },
        pl: { text: `skala${index}`, accepted: [{ text: `skala${index}` }] },
      },
    }),
  );
}

describe("3k custom words responsiveness", () => {
  it("WordList paginates instead of mounting every row", () => {
    const words = makeCustom(3000);
    const started = performance.now();
    const { container } = mount(
      <WordList
        words={words}
        from="en"
        to="pl"
        onEdit={() => undefined}
        onDelete={() => undefined}
        onAdd={() => undefined}
        onImport={() => undefined}
        onBack={() => undefined}
      />,
    );
    const elapsed = performance.now() - started;
    expect(container.querySelectorAll(".word-row")).toHaveLength(WORD_LIST_PAGE_SIZE);
    expect(elapsed).toBeLessThan(2500);
  });

  it("Home-related merges and Progress counts stay within a budget", () => {
    const custom = makeCustom(3000);
    const bundled: Entry[] = Array.from({ length: 200 }, (_, index) => ({
      id: `deck-${index}`,
      pos: "noun",
      ranks: { pl: index + 1 },
      forms: {
        en: { text: `deck${index}`, accepted: [{ text: `deck${index}` }] },
        pl: { text: `talia${index}`, accepted: [{ text: `talia${index}` }] },
      },
    }));
    const started = performance.now();
    const study = withCustomEntries(bundled, custom.map(toEntry));
    const counts = summarizePairProgress(study, new Map(), new Map());
    const dup = findDraftDuplicate({
      forms: {
        en: { text: "scale42", accepted: [{ text: "scale42" }] },
        pl: { text: "skala42", accepted: [{ text: "skala42" }] },
      },
      pos: "noun",
      pair: ["en", "pl"],
      source: "en",
      customWords: custom,
    });
    const elapsed = performance.now() - started;
    expect(counts.total).toBeGreaterThan(3000);
    expect(dup?.id).toBe("custom-scale-42");
    expect(elapsed).toBeLessThan(1500);
  });
});
