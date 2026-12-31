import { describe, expect, it } from "vitest";
import {
  parseWordStore,
  planSync,
  readWordStore,
  WORD_STORAGE_KEY,
  writeWordStore,
  type CustomWord,
  type WordStore,
} from "./customWords";
import { repairJoinedForm, repairJoinedWord, repairJoinedWords } from "./repairJoinedAnswers";
import { ACCURACY_STORAGE_KEY } from "../accuracy/storage";

function joinedCard(id = "custom-joined"): CustomWord {
  return {
    id,
    pos: "verb",
    pair: ["en", "pl"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    forms: {
      pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
      en: {
        text: "to cool / to chill / to refrigerate",
        accepted: [{ text: "to cool / to chill / to refrigerate" }],
      },
    },
  };
}

function splitCard(): CustomWord {
  return {
    id: "custom-split",
    pos: "verb",
    pair: ["en", "pl"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    forms: {
      pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
      en: {
        text: "to cool / to chill / to refrigerate",
        accepted: [{ text: "to cool" }, { text: "to chill" }, { text: "to refrigerate" }],
      },
    },
  };
}

function store(words: CustomWord[]): WordStore {
  return { words, tombstones: [], accountRevision: {} };
}

describe("repairJoinedAnswers", () => {
  it("splits a joined bulk translation into separate accepted answers", () => {
    const repaired = repairJoinedForm(joinedCard().forms.en);
    expect(repaired?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to chill",
      "to refrigerate",
    ]);
    expect(repaired?.text).toBe("to cool / to chill / to refrigerate");
  });

  it("leaves already-split cards, slash tokens, and context rows alone", () => {
    const already = splitCard();
    expect(repairJoinedWord(already)).toBe(already);

    const slash: CustomWord = {
      ...joinedCard("custom-and-or"),
      forms: {
        pl: { text: "i/lub", accepted: [{ text: "i/lub" }] },
        en: { text: "and/or", accepted: [{ text: "and/or" }] },
      },
    };
    expect(repairJoinedWord(slash)).toBe(slash);

    const withContext: CustomWord = {
      ...joinedCard("custom-ctx"),
      forms: {
        pl: { text: "chłodzić", accepted: [{ text: "chłodzić" }] },
        en: {
          text: "to cool / to chill",
          accepted: [{ text: "to cool / to chill", context: "note" }],
        },
      },
    };
    expect(repairJoinedWord(withContext)).toBe(withContext);
  });

  it("is idempotent and does not rewrite a store twice", () => {
    const first = repairJoinedWords([joinedCard()], "2026-04-01T00:00:00.000Z");
    expect(first.repairedIds).toEqual(["custom-joined"]);
    const second = repairJoinedWords(first.words, "2026-04-02T00:00:00.000Z");
    expect(second.repairedIds).toEqual([]);
    expect(second.words[0]?.updatedAt).toBe("2026-04-01T00:00:00.000Z");
    expect(second.words[0]?.forms.en?.accepted).toHaveLength(3);
  });

  it("repairs local storage once and leaves accuracy stats untouched", () => {
    const memory = {
      data: {
        [WORD_STORAGE_KEY]: JSON.stringify(store([joinedCard()])),
        [ACCURACY_STORAGE_KEY]: JSON.stringify({
          en_pl: { updatedAt: "2026-01-01T00:00:00.000Z", words: { "custom-joined": [1, 1, 0, 0, 0, 0] } },
        }),
      } as Record<string, string>,
      getItem(key: string) {
        return key in this.data ? this.data[key]! : null;
      },
      setItem(key: string, value: string) {
        this.data[key] = value;
      },
    };
    const statsBefore = memory.data[ACCURACY_STORAGE_KEY];
    const loaded = readWordStore(memory);
    expect(loaded.words[0]?.forms.en?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to chill",
      "to refrigerate",
    ]);
    expect(memory.data[ACCURACY_STORAGE_KEY]).toBe(statsBefore);
    const written = memory.data[WORD_STORAGE_KEY];
    const again = readWordStore(memory);
    expect(again.words[0]?.forms.en?.accepted).toHaveLength(3);
    expect(memory.data[WORD_STORAGE_KEY]).toBe(written);
    expect(memory.data[ACCURACY_STORAGE_KEY]).toBe(statsBefore);
  });

  it("uploads a repaired card that lived only on the account", () => {
    const remote = joinedCard("custom-remote");
    const plan = planSync(store([]), [remote]);
    expect(plan.nextWords[0]?.forms.en?.accepted.map((row) => row.text)).toEqual([
      "to cool",
      "to chill",
      "to refrigerate",
    ]);
    expect(plan.upload.map((word) => word.id)).toContain("custom-remote");
    const again = planSync(store(plan.nextWords), plan.nextWords);
    expect(again.upload).toEqual([]);
  });

  it("does not treat a normal parse of a split card as joined", () => {
    const parsed = parseWordStore(JSON.stringify(store([splitCard()])));
    expect(repairJoinedWords(parsed.words).repairedIds).toEqual([]);
  });
});
