import type { BulkItem } from "../bulk/types";
import { findDraftDuplicate } from "./duplicates";
import { expandAcceptedAnswers, finalizePairForms, splitAnswerList } from "./forms";
import { createCustomWord, type CustomWord } from "./customWords";
import type { LangCode, LangPair } from "./languages";
import { joinAnswerTexts, type BulkRowEdit } from "./bulkDraft";
import type { AcceptedAnswer } from "../types";

export type BulkCommitResult = {
  words: CustomWord[];
  added: number;
  duplicates: number;
  incomplete: number;
};

function targetOf(pair: LangPair, source: LangCode): LangCode {
  return pair[0] === source ? pair[1] : pair[0];
}

function filledAnswers(rows: AcceptedAnswer[] | undefined): AcceptedAnswer[] {
  return expandAcceptedAnswers(rows ?? []).filter((row) => row.text.trim());
}

function answersFromEdit(
  edit: BulkRowEdit,
  item: BulkItem,
  lang: LangCode,
  side: "lemma" | "translation",
): AcceptedAnswer[] {
  const edited = filledAnswers(side === "lemma" ? edit.lemmaAnswers : edit.translationAnswers);
  if (edited.length > 0) return edited;

  const typed = (side === "lemma" ? edit.lemma : edit.translation).trim();
  const form = item.forms[lang];
  if (form?.accepted.length) {
    const joined = joinAnswerTexts(form.accepted);
    if (!typed || typed === form.text.trim() || typed === joined) {
      return form.accepted.map((item) => ({ ...item }));
    }
  }
  const split = splitAnswerList(typed);
  if (split.length > 0) return split;
  return typed ? [{ text: typed }] : [];
}

/** Both sides filled after edits — ready to select / save. */
export function rowIsComplete(edit: BulkRowEdit): boolean {
  const lemmaFilled =
    Boolean(edit.lemma.trim()) || filledAnswers(edit.lemmaAnswers).length > 0;
  const translationFilled =
    Boolean(edit.translation.trim()) || filledAnswers(edit.translationAnswers).length > 0;
  return lemmaFilled && translationFilled;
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
 * Uses the same lookup-form mapping as Add a word: each translation is its own
 * accepted answer.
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

    const sourceAnswers = answersFromEdit(edit, item, input.source, "lemma");
    const targetAnswers = answersFromEdit(edit, item, target, "translation");
    const sourceDisplay = edit.lemma.trim() || sourceAnswers[0]?.text || "";
    const targetDisplay =
      edit.translation.trim() || joinAnswerTexts(targetAnswers) || targetAnswers[0]?.text || "";

    const forms = finalizePairForms(
      {
        [input.source]: { text: sourceDisplay, accepted: sourceAnswers },
        [target]: { text: targetDisplay, accepted: targetAnswers },
      },
      input.pair,
    ) as CustomWord["forms"];

    if (!forms[input.source] || !forms[target]) {
      incomplete += 1;
      continue;
    }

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
