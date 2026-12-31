import { normalizeAnswer } from "./match";
import type { AcceptedAnswer, Form, LangCode } from "../types";
import type { LangPair } from "./languages";

const MAX_ANSWERS = 8;

/** Display join used by buildForm, and the old bulk-import save path. */
export const ANSWER_DISPLAY_JOIN = " / ";

/**
 * Split a typed translation on the separators Add a word already understands
 * for a single display string (`/`), plus comma and semicolon for pasted lists.
 */
export function splitAnswerList(text: string): AcceptedAnswer[] {
  return text
    .split(/[/;,]/)
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .map((part) => ({ text: part }));
}

/** Expand any accepted row that still contains a list separator. */
export function expandAcceptedAnswers(rows: AcceptedAnswer[]): AcceptedAnswer[] {
  const out: AcceptedAnswer[] = [];
  for (const row of rows) {
    const text = row.text.trim();
    if (!text) continue;
    const parts = splitAnswerList(text);
    if (parts.length > 1 && !row.context?.trim()) {
      out.push(...parts);
      continue;
    }
    const context = row.context?.trim();
    out.push(context ? { text, context } : { text });
  }
  return out;
}

export function buildForm(answers: AcceptedAnswer[], display?: string): Form | null {
  const accepted: AcceptedAnswer[] = [];
  const seen = new Set<string>();
  for (const item of answers) {
    const text = item.text.trim().replace(/\s+/g, " ");
    const key = normalizeAnswer(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const context = item.context?.trim();
    accepted.push(context ? { text, context } : { text });
    if (accepted.length >= MAX_ANSWERS) break;
  }
  if (accepted.length === 0) return null;
  const fallback = accepted.map((item) => item.text).join(ANSWER_DISPLAY_JOIN);
  const text = (display?.trim() || fallback).replace(/\s+/g, " ");
  return { text, accepted };
}

/** Prefer edited answer rows. If they are empty, split the card text on slashes. */
export function finalizeLanguage(display: string, rows: AcceptedAnswer[]): Form | null {
  const filled = rows
    .map((row) => ({
      text: row.text,
      context: row.context?.trim() || undefined,
    }))
    .filter((row) => row.text.trim());
  if (filled.length > 0) return buildForm(filled, display);
  return buildForm(
    display.split("/").map((text) => ({ text })),
    display,
  );
}

export function cloneForm(form: Form): Form {
  return {
    text: form.text,
    accepted: form.accepted.map((item) =>
      item.context ? { text: item.text, context: item.context } : { text: item.text },
    ),
  };
}

/**
 * Finalize each language on a pair the same way Add a word does on save:
 * keep every accepted answer, and use the card display text when present.
 */
export function finalizePairForms(
  forms: Partial<Record<LangCode, { text: string; accepted: AcceptedAnswer[] }>>,
  pair: LangPair,
): Partial<Record<LangCode, Form>> {
  const next: Partial<Record<LangCode, Form>> = {};
  for (const code of pair) {
    const form = forms[code];
    if (!form) continue;
    const finalized = finalizeLanguage(form.text, form.accepted);
    if (finalized) next[code] = finalized;
  }
  return next;
}
