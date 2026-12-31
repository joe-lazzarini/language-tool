import { createCustomWord, type CustomWord } from "./customWords";
import { finalizePairForms } from "./forms";
import type { LookupDraft } from "./translate";
import type { LangPair } from "./languages";

/**
 * Build a My-words card from a lookup draft with the same form mapping
 * Add a word uses after Look up → Save card.
 */
export function customWordFromLookup(
  draft: Pick<LookupDraft, "pos" | "forms">,
  pair: LangPair,
  extra?: { id?: string; createdAt?: string },
  now?: string,
): CustomWord | null {
  const forms = finalizePairForms(draft.forms, pair);
  if (!forms[pair[0]] || !forms[pair[1]]) return null;
  return createCustomWord(
    {
      id: extra?.id,
      pos: draft.pos || "word",
      forms,
      pair,
      createdAt: extra?.createdAt,
    },
    now,
  );
}
