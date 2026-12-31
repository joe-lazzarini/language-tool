import { describe, expect, it } from "vitest";
import type { BulkItem } from "../bulk/types";
import {
  BULK_DRAFT_STORAGE_KEY,
  clearBulkDraft,
  defaultEditForItem,
  emptyBulkDraft,
  mergeEditsForItems,
  readBulkDraft,
  StorageQuotaError,
  writeBulkDraft,
} from "./bulkDraft";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem(key: string) {
      return key in data ? data[key]! : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
    removeItem(key: string) {
      delete data[key];
    },
    data,
  };
}

const item: BulkItem = {
  key: "pies",
  surfaces: ["pies"],
  lemma: "pies",
  pos: "noun",
  forms: {
    pl: { text: "pies", accepted: [{ text: "pies" }] },
    en: { text: "dog", accepted: [{ text: "dog" }] },
  },
  status: "ready",
};

describe("bulkDraft", () => {
  it("round-trips a draft per language pair", () => {
    const storage = memoryStorage();
    const draft = {
      ...emptyBulkDraft(["en", "pl"], "pl"),
      text: "pies\ndom",
      items: [item],
      edits: mergeEditsForItems([item], "pl", "en"),
      phase: "review" as const,
    };
    writeBulkDraft(draft, storage);
    const loaded = readBulkDraft(["en", "pl"], storage);
    expect(loaded?.text).toBe("pies\ndom");
    expect(loaded?.items).toHaveLength(1);
    expect(loaded?.edits.pies?.selected).toBe(true);
    expect(storage.data[BULK_DRAFT_STORAGE_KEY]).toBeTruthy();
  });

  it("keeps other pairs when clearing one draft", () => {
    const storage = memoryStorage();
    writeBulkDraft({ ...emptyBulkDraft(["en", "pl"], "en"), text: "cat" }, storage);
    writeBulkDraft({ ...emptyBulkDraft(["de", "en"], "de"), text: "Hund" }, storage);
    clearBulkDraft(["en", "pl"], storage);
    expect(readBulkDraft(["en", "pl"], storage)).toBeNull();
    expect(readBulkDraft(["de", "en"], storage)?.text).toBe("Hund");
  });

  it("resumes a running draft as review", () => {
    const storage = memoryStorage();
    writeBulkDraft(
      {
        ...emptyBulkDraft(["en", "pl"], "pl"),
        text: "pies",
        items: [item],
        edits: mergeEditsForItems([item], "pl", "en"),
        phase: "running",
        progress: { done: 1, total: 2 },
      },
      storage,
    );
    const loaded = readBulkDraft(["en", "pl"], storage);
    expect(loaded?.phase).toBe("review");
    expect(loaded?.progress).toBeNull();
  });

  it("surfaces quota errors from draft writes", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        const err = new Error("quota");
        err.name = "QuotaExceededError";
        throw err;
      },
    };
    expect(() => writeBulkDraft(emptyBulkDraft(["en", "pl"], "en"), storage)).toThrow(StorageQuotaError);
  });

  it("defaults ready rows selected when both sides exist", () => {
    const edit = defaultEditForItem(item, "pl", "en");
    expect(edit).toEqual({
      lemma: "pies",
      translation: "dog",
      selected: true,
      lemmaAnswers: [{ text: "pies" }],
      translationAnswers: [{ text: "dog" }],
    });
  });
});
