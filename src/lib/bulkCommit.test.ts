import { describe, expect, it } from "vitest";
import type { BulkItem } from "../bulk/types";
import { createCustomWord } from "./customWords";
import { commitBulkSelection, rowIsSelectable, selectedCount } from "./bulkCommit";
import type { BulkRowEdit } from "./bulkDraft";

function item(partial: Partial<BulkItem> & Pick<BulkItem, "key" | "status">): BulkItem {
  return {
    surfaces: [partial.key],
    lemma: partial.key,
    pos: "noun",
    forms: {
      pl: { text: partial.key, accepted: [{ text: partial.key }] },
      en: { text: "x", accepted: [{ text: "x" }] },
    },
    ...partial,
  };
}

describe("bulkCommit", () => {
  it("builds cards with save-time createdAt and both pair languages", () => {
    const items = [item({ key: "pies", status: "ready", lemma: "pies" })];
    const edits: Record<string, BulkRowEdit> = {
      pies: { lemma: "pies", translation: "dog", selected: true },
    };
    const result = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: [],
      now: "2026-03-01T12:00:00.000Z",
    });
    expect(result.added).toBe(1);
    expect(result.words[0]?.createdAt).toBe("2026-03-01T12:00:00.000Z");
    expect(result.words[0]?.forms.pl?.text).toBe("pies");
    expect(result.words[0]?.forms.en?.text).toBe("dog");
  });

  it("rechecks duplicates against My words and within the batch", () => {
    const existing = createCustomWord({
      pos: "noun",
      pair: ["en", "pl"],
      forms: {
        pl: { text: "pies", accepted: [{ text: "pies" }] },
        en: { text: "dog", accepted: [{ text: "dog" }] },
      },
    });
    const items = [
      item({ key: "pies", status: "ready" }),
      item({ key: "pies2", status: "ready", lemma: "pies" }),
    ];
    const edits: Record<string, BulkRowEdit> = {
      pies: { lemma: "pies", translation: "dog", selected: true },
      pies2: { lemma: "dom", translation: "house", selected: true },
    };
    const once = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: [existing],
    });
    expect(once.added).toBe(1);
    expect(once.duplicates).toBe(1);

    const again = commitBulkSelection({
      items: [
        item({ key: "a", status: "ready" }),
        item({ key: "b", status: "ready" }),
      ],
      edits: {
        a: { lemma: "kot", translation: "cat", selected: true },
        b: { lemma: "kot", translation: "cat", selected: true },
      },
      source: "pl",
      pair: ["en", "pl"],
      customWords: [],
    });
    expect(again.added).toBe(1);
    expect(again.duplicates).toBe(1);
  });

  it("keeps each lookup sense as its own accepted answer", () => {
    const items = [
      item({
        key: "chłodzić",
        status: "ready",
        lemma: "chłodzić",
        pos: "verb",
        forms: {
          pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
          en: {
            text: "to cool / to chill / to refrigerate",
            accepted: [{ text: "to cool" }, { text: "to chill" }, { text: "to refrigerate" }],
          },
        },
      }),
    ];
    const edits: Record<string, BulkRowEdit> = {
      chłodzić: {
        lemma: "chłodzić",
        translation: "to cool / to chill / to refrigerate",
        selected: true,
        lemmaAnswers: [{ text: "chłodzić" }],
        translationAnswers: [{ text: "to cool" }, { text: "to chill" }, { text: "to refrigerate" }],
      },
    };
    const result = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: [],
    });
    expect(result.words[0]?.forms.en?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to chill",
      "to refrigerate",
    ]);
    expect(result.words[0]?.forms.en?.text).toBe("to cool / to chill / to refrigerate");
  });

  it("needs-translation becomes selectable only when filled", () => {
    const row = item({
      key: "xyz",
      status: "needs-translation",
      forms: { pl: { text: "xyz", accepted: [{ text: "xyz" }] } },
    });
    const empty: BulkRowEdit = { lemma: "xyz", translation: "", selected: false };
    const filled: BulkRowEdit = { lemma: "xyz", translation: "thing", selected: true };
    expect(rowIsSelectable(row, empty)).toBe(false);
    expect(rowIsSelectable(row, filled)).toBe(true);
    expect(selectedCount([row], { xyz: filled })).toBe(1);
  });
});
