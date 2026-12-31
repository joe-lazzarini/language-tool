/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { createCustomWord } from "../lib/customWords";
import { WORD_LIST_PAGE_SIZE, WordList } from "./WordList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

function setInput(input: HTMLInputElement, value: string) {
  inputSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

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

function makeWords(count: number) {
  return Array.from({ length: count }, (_, index) =>
    createCustomWord({
      id: `custom-${index}`,
      pos: "noun",
      pair: ["en", "pl"],
      forms: {
        en: { text: `word${index}`, accepted: [{ text: `word${index}` }] },
        pl: { text: `słowo${index}`, accepted: [{ text: `słowo${index}` }] },
      },
      createdAt: `2024-01-01T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
    }),
  );
}

describe("WordList", () => {
  it("offers Quiz my words when the list has saved cards", () => {
    const html = renderToStaticMarkup(
      <WordList
        words={[
          {
            id: "custom-1",
            pos: "noun",
            pair: ["en", "pl"],
            createdAt: "2024-01-01T00:00:00.000Z",
            updatedAt: "2024-01-01T00:00:00.000Z",
            forms: {
              en: { text: "cat", accepted: [{ text: "cat" }] },
              pl: { text: "kot", accepted: [{ text: "kot" }] },
            },
          },
        ]}
        from="en"
        to="pl"
        onEdit={() => undefined}
        onDelete={() => undefined}
        onAdd={() => undefined}
        onImport={() => undefined}
        onQuizMyWords={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(html).toContain("Quiz my words");
    expect(html).toContain("Import words");
  });

  it("hides Quiz my words when the list is empty", () => {
    const html = renderToStaticMarkup(
      <WordList
        words={[]}
        from="en"
        to="pl"
        onEdit={() => undefined}
        onDelete={() => undefined}
        onAdd={() => undefined}
        onImport={() => undefined}
        onQuizMyWords={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(html).not.toContain("Quiz my words");
  });

  it("paginates long lists and filters with search", () => {
    const words = makeWords(WORD_LIST_PAGE_SIZE + 5);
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

    expect(container.querySelectorAll(".word-row")).toHaveLength(WORD_LIST_PAGE_SIZE);
    expect(container.textContent).toContain(`Page 1 of 2`);

    act(() => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Next")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelectorAll(".word-row")).toHaveLength(5);

    act(() => {
      setInput(container.querySelector("#word-list-search") as HTMLInputElement, "word42");
    });
    expect(container.querySelectorAll(".word-row")).toHaveLength(1);
    expect(container.textContent).toContain("word42");
  });
});
