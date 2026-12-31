/** @vitest-environment jsdom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BulkItem, BulkRunInput, BulkRunResult } from "../bulk/types";
import { BULK_DRAFT_STORAGE_KEY, readBulkDraft } from "../lib/bulkDraft";
import { WORD_STORAGE_KEY, createCustomWord, readWordStore, writeWordStore } from "../lib/customWords";
import { ImportWords } from "./ImportWords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
const areaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;

function setInput(input: HTMLInputElement, value: string) {
  inputSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setArea(area: HTMLTextAreaElement, value: string) {
  areaSetter?.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

let active: { unmount: () => void } | null = null;

afterEach(() => {
  active?.unmount();
  active = null;
  document.body.replaceChildren();
  localStorage.clear();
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

function readyItem(lemma: string, gloss: string): BulkItem {
  return {
    key: lemma,
    surfaces: [lemma],
    lemma,
    pos: "noun",
    forms: {
      pl: { text: lemma, accepted: [{ text: lemma }] },
      en: { text: gloss, accepted: [{ text: gloss }] },
    },
    status: "ready",
  };
}

function needsItem(lemma: string): BulkItem {
  return {
    key: lemma,
    surfaces: [lemma],
    lemma,
    pos: "noun",
    forms: {
      pl: { text: lemma, accepted: [{ text: lemma }] },
    },
    status: "needs-translation",
  };
}

describe("ImportWords", () => {
  it("runs a mocked lookup, edits needs-translation, and batch-saves", async () => {
    const saved: ReturnType<typeof createCustomWord>[] = [];
    const runImport = vi.fn(async (_input: BulkRunInput): Promise<BulkRunResult> => ({
      items: [readyItem("pies", "dog"), needsItem("xyzzy")],
      memoryExhausted: false,
    }));

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[]}
        runImport={runImport}
        onSaveWords={async (words) => {
          saved.push(...words);
        }}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "pies\nxyzzy");
    });

    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(runImport).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Ready");
    expect(container.textContent).toContain("Needs translation");
    expect(
      [...container.querySelectorAll("button")].some((btn) => btn.textContent?.startsWith("Add 1 word")),
    ).toBe(true);

    const translation = [...container.querySelectorAll("input.textin")].find(
      (input) => (input as HTMLInputElement).placeholder === "Add translation",
    ) as HTMLInputElement;
    act(() => {
      setInput(translation, "nonsense");
    });

    expect(
      [...container.querySelectorAll("button")].some((btn) => btn.textContent?.startsWith("Add 2 word")),
    ).toBe(true);

    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent?.startsWith("Add 2 word"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(saved).toHaveLength(2);
    expect(container.textContent).toContain("Added 2 words");
  });

  it("keeps finished results when cancel aborts a run", async () => {
    const runImport = vi.fn((input: BulkRunInput) => {
      return new Promise<BulkRunResult>((resolve) => {
        const finish = () =>
          resolve({
            items: [readyItem("pies", "dog")],
            memoryExhausted: false,
          });
        if (input.signal?.aborted) {
          finish();
          return;
        }
        input.signal?.addEventListener("abort", finish);
      });
    });

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[]}
        runImport={runImport}
        onSaveWords={() => undefined}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "pies\ndom");
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Looking up");
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Cancel")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Ready");
    const lemmaInputs = [...container.querySelectorAll("input.textin")].map(
      (input) => (input as HTMLInputElement).value,
    );
    expect(lemmaInputs).toContain("pies");
  });

  it("resumes a saved draft after reload", () => {
    localStorage.setItem(
      BULK_DRAFT_STORAGE_KEY,
      JSON.stringify({
        "en-pl": {
          pair: ["en", "pl"],
          source: "pl",
          mode: "list",
          text: "pies",
          items: [readyItem("pies", "dog")],
          edits: { pies: { lemma: "pies", translation: "dog", selected: true } },
          memoryExhausted: true,
          phase: "review",
          progress: null,
          summary: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    );

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[]}
        onSaveWords={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(container.textContent).toContain("MyMemory translation quota");
    expect(container.textContent).toContain("Ready");
    expect(readBulkDraft(["en", "pl"])?.items[0]?.lemma).toBe("pies");
  });

  it("skips duplicates when the same text is imported again", async () => {
    const existing = createCustomWord({
      pos: "noun",
      pair: ["en", "pl"],
      forms: {
        pl: { text: "pies", accepted: [{ text: "pies" }] },
        en: { text: "dog", accepted: [{ text: "dog" }] },
      },
    });
    const saved: unknown[] = [];
    const runImport = vi.fn(async (): Promise<BulkRunResult> => ({
      items: [readyItem("pies", "dog")],
      memoryExhausted: false,
    }));

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[existing]}
        runImport={runImport}
        onSaveWords={async (words) => {
          saved.push(...words);
        }}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "pies");
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent?.startsWith("Add 1"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(saved).toHaveLength(0);
    expect(container.textContent).toContain("Added 0 words");
    expect(container.textContent).toContain("skipped 1 already in My words");
  });

  it("saves offline / signed-out through onSaveWords (localStorage path)", async () => {
    writeWordStore({ words: [], tombstones: [], accountRevision: {} });
    const runImport = vi.fn(async (): Promise<BulkRunResult> => ({
      items: [readyItem("dom", "house")],
      memoryExhausted: false,
    }));

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[]}
        runImport={runImport}
        onSaveWords={async (words) => {
          const store = readWordStore();
          writeWordStore({
            words: [...store.words, ...words],
            tombstones: store.tombstones,
            accountRevision: store.accountRevision,
          });
        }}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "dom");
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent?.startsWith("Add 1"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(readWordStore().words.map((word) => word.forms.pl?.text)).toEqual(["dom"]);
    expect(localStorage.getItem(WORD_STORAGE_KEY)).toContain("dom");
  });

  it("lists each lookup sense on the review screen and saves them separately", async () => {
    const saved: ReturnType<typeof createCustomWord>[] = [];
    const runImport = vi.fn(async (): Promise<BulkRunResult> => ({
      items: [
        {
          key: "chłodzić",
          surfaces: ["chłodzić"],
          lemma: "chłodzić",
          pos: "verb",
          forms: {
            pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
            en: {
              text: "to cool / to chill / to refrigerate",
              accepted: [{ text: "to cool" }, { text: "to chill" }, { text: "to refrigerate" }],
            },
          },
          status: "ready",
        },
      ],
      memoryExhausted: false,
    }));

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="pl"
        to="en"
        customWords={[]}
        runImport={runImport}
        onSaveWords={async (words) => {
          saved.push(...words);
        }}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "chłodzić");
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    const answers = [...container.querySelectorAll("input.textin")]
      .map((input) => (input as HTMLInputElement).value)
      .filter((value) => value === "to cool" || value === "to chill" || value === "to refrigerate");
    expect(answers).toEqual(["to cool", "to chill", "to refrigerate"]);
    expect(container.textContent).not.toContain("to cool / to chill / to refrigerate");

    const first = [...container.querySelectorAll("input.textin")].find(
      (input) => (input as HTMLInputElement).value === "to cool",
    ) as HTMLInputElement;
    act(() => {
      setInput(first, "to cool, to freeze");
    });
    expect(
      [...container.querySelectorAll("input.textin")].map((input) => (input as HTMLInputElement).value),
    ).toEqual(expect.arrayContaining(["to cool", "to freeze", "to chill", "to refrigerate"]));

    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent?.startsWith("Add 1"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(saved[0]?.forms.en?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to freeze",
      "to chill",
      "to refrigerate",
    ]);
  });

  it("shows a quota error when saving hits storage quota", async () => {
    const runImport = vi.fn(async (): Promise<BulkRunResult> => ({
      items: [readyItem("dom", "house")],
      memoryExhausted: false,
    }));

    const { container } = mount(
      <ImportWords
        deck={[]}
        from="en"
        to="pl"
        customWords={[]}
        runImport={runImport}
        onSaveWords={async () => {
          const quota = new Error("full");
          quota.name = "QuotaExceededError";
          throw quota;
        }}
        onCancel={() => undefined}
      />,
    );

    await act(async () => {
      setArea(container.querySelector("#import-text") as HTMLTextAreaElement, "dom");
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent === "Look up")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((btn) => btn.textContent?.startsWith("Add 1"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("out of storage space");
  });
});
