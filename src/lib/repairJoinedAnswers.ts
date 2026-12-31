import { ANSWER_DISPLAY_JOIN, buildForm } from "./forms";
import type { CustomWord } from "./customWords";
import type { Form, LangCode } from "../types";

/**
 * Old bulk import saved the lookup display string as a single accepted answer,
 * e.g. accepted: [{ text: "to cool / to chill / to refrigerate" }].
 * Add a word stores each sense separately and only joins them for display.
 *
 * Cards are identifiable when a form has exactly one accepted answer, that
 * answer equals the display text, and the string contains the ` / ` join
 * buildForm uses. Slash-only tokens such as "and/or" are left alone.
 */
export function repairJoinedForm(form: Form | undefined): Form | undefined {
  if (!form) return form;
  if (form.accepted.length !== 1) return form;
  const only = form.accepted[0];
  if (!only || only.context?.trim()) return form;
  const joined = only.text.trim();
  if (!joined.includes(ANSWER_DISPLAY_JOIN)) return form;
  if (form.text.trim() !== joined) return form;
  const parts = joined
    .split(ANSWER_DISPLAY_JOIN)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return form;
  return buildForm(
    parts.map((text) => ({ text })),
    form.text,
  ) ?? form;
}

export function repairJoinedWord(
  word: CustomWord,
  now = new Date().toISOString(),
): CustomWord {
  let changed = false;
  const forms: CustomWord["forms"] = { ...word.forms };
  for (const code of Object.keys(forms) as LangCode[]) {
    const current = forms[code];
    const next = repairJoinedForm(current);
    if (next && next !== current) {
      forms[code] = next;
      changed = true;
    }
  }
  if (!changed) return word;
  return { ...word, forms, updatedAt: now };
}

export function repairJoinedWords(
  words: CustomWord[],
  now = new Date().toISOString(),
): { words: CustomWord[]; repairedIds: string[] } {
  const repairedIds: string[] = [];
  const next = words.map((word) => {
    const repaired = repairJoinedWord(word, now);
    if (repaired !== word) repairedIds.push(word.id);
    return repaired;
  });
  return { words: next, repairedIds };
}
