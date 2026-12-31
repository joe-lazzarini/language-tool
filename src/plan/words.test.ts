import { describe, expect, it } from "vitest";
import type { CustomWord, Entry, Form } from "../types";
import { effectiveImportedAt, listPairWords } from "./words";

function form(text: string): Form {
  return { text, accepted: [{ text }] };
}

describe("listPairWords", () => {
  it("counts a soft-repeating custom card as the deck word once", () => {
    const deck: Entry = {
      id: "de-9",
      pos: "noun",
      ranks: {},
      forms: { en: form("house"), de: form("Haus") },
    };
    const copy: CustomWord = {
      id: "custom-house",
      pos: "noun",
      forms: { en: form("house"), de: form("Haus") },
      pair: ["de", "en"],
      createdAt: "2026-01-15T12:00:00.000Z",
      updatedAt: "2026-01-15T12:00:00.000Z",
    };
    const words = listPairWords([deck], [copy]);
    expect(words).toHaveLength(1);
    expect(words[0]?.id).toBe("de-9");
    expect(words[0]?.customCreatedAtMs).toBe(Date.parse(copy.createdAt));
  });

  it("keeps distinct custom words", () => {
    const custom: CustomWord = {
      id: "custom-1",
      pos: "noun",
      forms: { en: form("gadget"), de: form("Gerät") },
      pair: ["de", "en"],
      createdAt: "2026-02-01T00:00:00.000Z",
      updatedAt: "2026-02-01T00:00:00.000Z",
    };
    expect(listPairWords([], [custom])).toEqual([
      { id: "custom-1", customCreatedAtMs: Date.parse(custom.createdAt) },
    ]);
  });
});

describe("effectiveImportedAt", () => {
  it("uses the earliest real timestamp of ledger and custom createdAt", () => {
    expect(effectiveImportedAt([200, -1], 100)).toBe(100);
    expect(effectiveImportedAt([50, -1], 100)).toBe(50);
    // importedAt=0 is a before-tracking sentinel, not a real time — use createdAt.
    expect(effectiveImportedAt([0, -1], 100)).toBe(100);
    expect(effectiveImportedAt(undefined, 100)).toBe(100);
    expect(effectiveImportedAt([0, -1], undefined)).toBe(0);
    expect(effectiveImportedAt(undefined, undefined)).toBe(0);
  });
});
