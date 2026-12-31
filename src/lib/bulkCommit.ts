import type { BulkItem } from "../bulk/types";
import { findDraftDuplicate } from "./duplicates";
import { finalizeLanguage } from "./forms";
import { createCustomWord, type CustomWord } from "./customWords";
import type { LangCode, LangPair } from "./languages";
import type { BulkRowEdit } from "./bulkDraft";

export type BulkCommitResult = {
  words: CustomWord[];
  added: number;
  duplicates: number;
  incomplete: number;
};

function targetOf(pair: LangPair, source: LangCode): LangCode {
  return pair[0] === source ? pair[1] : pair[0];
}

/** Both sides filled after edits — ready to select / save. */
export function rowIsComplete(edit: BulkRowEdit): boolean {
  return Boolean(edit.lemma.trim() && edit.translation.trim());
}

/**
 * Whether the row may be checked for "Add N words".
 * Needs-translation / unrecognized become selectable once both fields are filled.
 */
export function rowIsSelectable(item: BulkItem, edit: BulkRowEdit): boolean {
  if (item.status === "failed" || item.status === "skipped") return false;
  if (item.status === "ready" || item.status === "check") return rowIsComplete(edit);
  if (item.status === "needs-translation" || item.status === "unrecognized") return rowIsComplete(edit);
  return false;
}

export function selectedCount(
  items: BulkItem[],
  edits: Record<string, BulkRowEdit>,
): number {
  let count = 0;
  for (const item of items) {
    const edit = edits[item.key];
    if (!edit?.selected) continue;
    if (rowIsSelectable(item, edit)) count += 1;
  }
  return count;
}

/**
 * Build CustomWord cards for the checked rows. Rechecks duplicates against
 * existing My words and against earlier rows in this batch. createdAt is save time.
 */
export function commitBulkSelection(input: {
  items: BulkItem[];
  edits: Record<string, BulkRowEdit>;
  source: LangCode;
  pair: LangPair;
  customWords: CustomWord[];
  now?: string;
}): BulkCommitResult {
  const now = input.now ?? new Date().toISOString();
  const target = targetOf(input.pair, input.source);
  const words: CustomWord[] = [];
  let duplicates = 0;
  let incomplete = 0;
  const known = [...input.customWords];

  for (const item of input.items) {
    const edit = input.edits[item.key];
    if (!edit?.selected) continue;
    if (!rowIsSelectable(item, edit)) {
      incomplete += 1;
      continue;
    }

    const sourceForm = finalizeLanguage(edit.lemma, [{ text: edit.lemma }]);
    const targetForm = finalizeLanguage(edit.translation, [{ text: edit.translation }]);
    if (!sourceForm || !targetForm) {
      incomplete += 1;
      continue;
    }

    const forms = {
      [input.source]: sourceForm,
      [target]: targetForm,
    } as CustomWord["forms"];

    const dup = findDraftDuplicate({
      forms,
      pos: item.pos || "word",
      pair: input.pair,
      source: input.source,
      customWords: known,
    });
    if (dup) {
      duplicates += 1;
      continue;
    }

    const word = createCustomWord(
      {
        pos: item.pos || "word",
        forms,
        pair: input.pair,
        createdAt: now,
      },
      now,
    );
    words.push(word);
    known.push(word);
  }

  return {
    words,
    added: words.length,
    duplicates,
    incomplete,
  };
}

export const REVIEW_PAGE_SIZE = 100;

export const STATUS_ORDER: BulkItem["status"][] = [
  "ready",
  "check",
  "needs-translation",
  "unrecognized",
  "failed",
  "skipped",
];

export const STATUS_LABELS: Record<BulkItem["status"], string> = {
  ready: "Ready",
  check: "Check",
  "needs-translation": "Needs translation",
  unrecognized: "Unrecognized",
  failed: "Failed",
  skipped: "Skipped",
};

export function groupItemsByStatus(items: BulkItem[]): Record<BulkItem["status"], BulkItem[]> {
  const groups = {
    ready: [] as BulkItem[],
    check: [] as BulkItem[],
    "needs-translation": [] as BulkItem[],
    unrecognized: [] as BulkItem[],
    failed: [] as BulkItem[],
    skipped: [] as BulkItem[],
  };
  for (const item of items) {
    groups[item.status].push(item);
  }
  return groups;
}
