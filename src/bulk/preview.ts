import { buildKnownSet, isKnownSurface } from "./known";
import { guessBulkMode, tokenizeBulkInput, BULK_MAX_UNKNOWN } from "./tokenize";
import type { BulkPreview, BulkRunInput } from "./types";

export type BulkPreviewInput = Pick<
  BulkRunInput,
  "text" | "mode" | "source" | "pair" | "deck" | "myWords"
>;

/** Counts and token list only — no network. */
export function previewBulkInput(input: BulkPreviewInput): BulkPreview {
  const guessedMode = guessBulkMode(input.text);
  const { tokens, textTruncated, textKept } = tokenizeBulkInput(
    input.text,
    input.mode,
    input.source,
  );
  const known = buildKnownSet(input.deck, input.myWords, input.pair, input.source);

  let knownCount = 0;
  const unknown: typeof tokens = [];
  const seenUnknown = new Set<string>();
  for (const token of tokens) {
    if (isKnownSurface(known, token.text, input.source)) {
      knownCount += 1;
      continue;
    }
    const key = token.text.toLocaleLowerCase();
    if (seenUnknown.has(key)) continue;
    seenUnknown.add(key);
    unknown.push(token);
  }

  const unknownTruncated = Math.max(0, unknown.length - BULK_MAX_UNKNOWN);
  const keptUnknown = unknown.slice(0, BULK_MAX_UNKNOWN);

  return {
    mode: input.mode,
    guessedMode,
    tokens: keptUnknown,
    knownCount,
    unknownCount: unknown.length,
    limits: {
      textKept,
      textTruncated,
      unknownKept: keptUnknown.length,
      unknownTruncated,
    },
  };
}
