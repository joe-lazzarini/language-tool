import { describe, expect, it } from "vitest";
import type { BulkItem } from "../bulk/types";
import { mondayOfWeek } from "../plan/dates";
import { buildPlanReport } from "../plan/report";
import { commitBulkSelection } from "./bulkCommit";
import type { BulkRowEdit } from "./bulkDraft";

function ready(key: string, gloss: string): BulkItem {
  return {
    key,
    surfaces: [key],
    lemma: key,
    pos: "noun",
    forms: {
      pl: { text: key, accepted: [{ text: key }] },
      en: { text: gloss, accepted: [{ text: gloss }] },
    },
    status: "ready",
  };
}

/**
 * Imported My-words cards use createdAt = save time and do not write the
 * planner ledger. buildPlanReport still counts them in "added this week"
 * via customCreatedAtMs / effectiveImportedAt.
 */
describe("bulk import × planner", () => {
  it("raises week.added by the number of newly imported words", () => {
    const weekStart = mondayOfWeek(new Date(2026, 5, 10, 12));
    const saveAt = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 2, 15).toISOString();
    const items = [ready("rower", "bicycle"), ready("lampa", "lamp"), ready("żaba", "frog")];
    const edits: Record<string, BulkRowEdit> = Object.fromEntries(
      items.map((item) => [
        item.key,
        {
          lemma: item.lemma,
          translation: item.forms.en!.text,
          selected: true,
        },
      ]),
    );

    const before = buildPlanReport({
      goal: undefined,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(2026, 5, 10, 12),
    });
    expect(before.week.added.done).toBe(0);

    const committed = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: [],
      now: saveAt,
    });
    expect(committed.added).toBe(3);
    expect(committed.words.every((word) => word.createdAt === saveAt)).toBe(true);

    const after = buildPlanReport({
      goal: undefined,
      pairWords: committed.words,
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(2026, 5, 10, 12),
    });
    expect(after.week.added.done).toBe(before.week.added.done + committed.added);
    expect(after.week.added.done).toBe(3);
  });

  it("does not count a duplicate re-import toward added this week", () => {
    const weekStart = mondayOfWeek(new Date(2026, 5, 10, 12));
    const saveAt = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 1, 10).toISOString();
    const items = [ready("rower", "bicycle")];
    const edits: Record<string, BulkRowEdit> = {
      rower: { lemma: "rower", translation: "bicycle", selected: true },
    };
    const first = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: [],
      now: saveAt,
    });
    const second = commitBulkSelection({
      items,
      edits,
      source: "pl",
      pair: ["en", "pl"],
      customWords: first.words,
      now: new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 3, 10).toISOString(),
    });
    expect(second.added).toBe(0);
    expect(second.duplicates).toBe(1);

    const report = buildPlanReport({
      goal: undefined,
      pairWords: first.words,
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(2026, 5, 10, 12),
    });
    expect(report.week.added.done).toBe(1);
  });
});
