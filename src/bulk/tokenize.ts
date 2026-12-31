import { languageByCode, type LangCode } from "../lib/languages";
import type { BulkMode, BulkToken } from "./types";

export const BULK_MAX_CHARS = 100_000;
export const BULK_MAX_UNKNOWN = 3000;

const URL_RE = /https?:\/\/[^\s]+|www\.[^\s]+/gi;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const DIGIT_RE = /\d/;
/** French / Italian elision clitics: l'amour, d'accord, dell'acqua, … */
const ELISION_RE = /^(?:l|d|dell|all|nell|sull|coll|gl|un|j|c|m|t|s|n)'/i;
const HIRAGANA_RE = /^[\u3040-\u309F]+$/u;
const PURE_PUNCT_RE = /^[\p{P}\p{S}\p{Z}]+$/u;
/** Skip pathological single tokens (keeps list mode responsive near the char cap). */
const MAX_TOKEN_CHARS = 200;

function isPurePunctuation(token: string): boolean {
  if (token.length > MAX_TOKEN_CHARS) return false;
  return PURE_PUNCT_RE.test(token);
}

export function truncateBulkText(text: string): { text: string; truncated: number } {
  if (text.length <= BULK_MAX_CHARS) return { text, truncated: 0 };
  return { text: text.slice(0, BULK_MAX_CHARS), truncated: text.length - BULK_MAX_CHARS };
}

/** Strip URLs and emails before word segmentation. */
export function stripUrlsAndEmails(text: string): string {
  return text.replace(URL_RE, " ").replace(EMAIL_RE, " ");
}

function stripElision(token: string): string {
  const match = ELISION_RE.exec(token);
  if (!match) return token;
  return token.slice(match[0].length);
}

function isSentenceStart(prev: string | undefined): boolean {
  if (prev == null || prev === "") return true;
  return /[.!?…。！？\n\r]/.test(prev);
}

/**
 * Guess list vs passage: many short line/comma entries → list; prose → passage.
 */
export function guessBulkMode(text: string): BulkMode {
  const trimmed = text.trim();
  if (!trimmed) return "list";
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length >= 3) {
    const shortLines = lines.filter((line) => line.length <= 40 && !/[.!?。！？]/.test(line));
    if (shortLines.length / lines.length >= 0.6) return "list";
  }
  const commaParts = trimmed.split(/[,;，；]/).map((part) => part.trim()).filter(Boolean);
  if (lines.length <= 2 && commaParts.length >= 4) {
    const short = commaParts.filter((part) => part.split(/\s+/).length <= 4);
    if (short.length / commaParts.length >= 0.7) return "list";
  }
  if (lines.length === 1 && !/[,;，；]/.test(trimmed) && trimmed.split(/\s+/).length > 8) {
    return "passage";
  }
  if (/[.!?。！？]/.test(trimmed) && trimmed.length > 80) return "passage";
  if (lines.length >= 2 && lines.every((line) => line.length <= 60)) return "list";
  return lines.length <= 1 && trimmed.length > 40 ? "passage" : "list";
}

/** List mode: one entry per line; also split on commas/semicolons. Phrases kept. */
export function tokenizeList(text: string): BulkToken[] {
  const { text: clipped } = truncateBulkText(text);
  const cleaned = stripUrlsAndEmails(clipped);
  const out: BulkToken[] = [];
  const seen = new Set<string>();
  for (const line of cleaned.split(/\r?\n/)) {
    for (const part of line.split(/[,;，；]/)) {
      const token = part.trim().replace(/\s+/g, " ");
      if (!token) continue;
      if (token.length > MAX_TOKEN_CHARS) continue;
      if (DIGIT_RE.test(token)) continue;
      if (isPurePunctuation(token)) continue;
      const key = token.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text: token });
    }
  }
  return out;
}

/**
 * Passage mode: Intl.Segmenter word granularity, isWordLike only.
 * Keeps hyphenated words; strips French/Italian elisions; drops digits/punct.
 */
export function tokenizePassage(text: string, source: LangCode): BulkToken[] {
  const { text: clipped } = truncateBulkText(text);
  const cleaned = stripUrlsAndEmails(clipped);
  const locale = languageByCode(source).locale;
  const out: BulkToken[] = [];
  const seen = new Set<string>();

  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) {
    // Rare fallback for older runtimes: whitespace split.
    for (const raw of cleaned.split(/\s+/)) {
      const token = stripElision(raw.trim());
      if (!token || DIGIT_RE.test(token) || PURE_PUNCT_RE.test(token)) continue;
      const key = token.toLocaleLowerCase(locale);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text: token });
    }
    return out;
  }

  const segmenter = new Intl.Segmenter(locale, { granularity: "word" });
  let prevChar = "";
  let pendingHyphen: string | null = null;

  const push = (raw: string, midSentenceCapital?: boolean) => {
    let token = stripElision(raw.trim());
    if (!token) return;
    if (token.length > MAX_TOKEN_CHARS) return;
    if (DIGIT_RE.test(token)) return;
    if (isPurePunctuation(token)) return;
    // Japanese: drop lone 1–2 mora hiragana particles/fragments later at lookup;
    // still emit them so the engine can decide.
    const key = token.toLocaleLowerCase(locale);
    if (seen.has(key)) {
      // Merge capitalization flag if we see the same token again.
      if (midSentenceCapital) {
        const existing = out.find((item) => item.text.toLocaleLowerCase(locale) === key);
        if (existing) existing.midSentenceCapital = true;
      }
      return;
    }
    seen.add(key);
    out.push(midSentenceCapital ? { text: token, midSentenceCapital: true } : { text: token });
  };

  for (const { segment, isWordLike } of segmenter.segment(cleaned)) {
    if (!isWordLike) {
      if (segment === "-" || segment === "‑" || segment === "–") {
        // Keep hyphenated compounds whole when the segmenter splits on '-'.
        if (out.length > 0 && pendingHyphen == null) {
          pendingHyphen = out[out.length - 1]!.text;
          out.pop();
          seen.delete(pendingHyphen.toLocaleLowerCase(locale));
        }
      } else {
        if (pendingHyphen != null) {
          push(pendingHyphen);
          pendingHyphen = null;
        }
        prevChar = segment.slice(-1) || prevChar;
      }
      continue;
    }

    const mid =
      source !== "de" &&
      segment.length > 1 &&
      segment[0] !== segment[0]!.toLocaleLowerCase(locale) &&
      segment[0] === segment[0]!.toLocaleUpperCase(locale) &&
      !isSentenceStart(prevChar);

    if (pendingHyphen != null) {
      const combined = `${pendingHyphen}-${segment}`;
      pendingHyphen = null;
      push(combined, mid || undefined);
    } else {
      push(segment, mid || undefined);
    }
    prevChar = segment.slice(-1);
  }
  if (pendingHyphen != null) push(pendingHyphen);
  return out;
}

export function tokenizeBulkInput(
  text: string,
  mode: BulkMode,
  source: LangCode,
): { tokens: BulkToken[]; textTruncated: number; textKept: number } {
  const { text: clipped, truncated } = truncateBulkText(text);
  const tokens = mode === "list" ? tokenizeList(clipped) : tokenizePassage(clipped, source);
  return { tokens, textTruncated: truncated, textKept: clipped.length };
}

/** True for short hiragana-only fragments that are usually inflection glue. */
export function isShortHiraganaFragment(text: string): boolean {
  return text.length <= 2 && HIRAGANA_RE.test(text);
}
