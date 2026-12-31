import { describe, expect, it } from "vitest";
import { createCustomWord } from "../lib/customWords";
import { foldLemmaKey } from "../lib/lemma";
import { normalizeAnswer } from "../lib/match";
import type { Entry } from "../types";
import { buildKnownSet, isKnownSurface } from "./known";

const deck: Entry[] = [
  {
    id: "pl-kot",
    pos: "noun",
    ranks: { pl: 1 },
    forms: {
      pl: { text: "kot", accepted: [{ text: "kot" }, { text: "koty" }] },
      en: { text: "cat", accepted: [{ text: "cat" }, { text: "cats" }] },
    },
  },
  {
    id: "de-schon",
    pos: "adverb",
    ranks: { de: 1 },
    forms: {
      de: { text: "schon", accepted: [{ text: "schon" }] },
      en: { text: "already", accepted: [{ text: "already" }] },
    },
  },
  {
    id: "es-ano",
    pos: "noun",
    ranks: { es: 1 },
    forms: {
      es: { text: "año", accepted: [{ text: "año" }] },
      en: { text: "year", accepted: [{ text: "year" }] },
    },
  },
  {
    id: "zh-nihao",
    pos: "phrase",
    ranks: { zh: 1 },
    forms: {
      zh: {
        text: "你好",
        accepted: [{ text: "你好" }, { text: "nǐ hǎo", context: "pinyin" }],
      },
      en: { text: "hello", accepted: [{ text: "hello" }] },
    },
  },
  {
    // Present in a language pack sense but NOT in en-pl pair (only de forms + en).
    id: "de-only-extra",
    pos: "noun",
    ranks: { de: 99 },
    forms: {
      de: { text: "Fenster", accepted: [{ text: "Fenster" }] },
      en: { text: "window", accepted: [{ text: "window" }] },
      // no pl — excluded from en-pl pair deck
    },
  },
];

describe("buildKnownSet", () => {
  it("indexes pair deck citations with normalizeAnswer, not foldLemmaKey", () => {
    const known = buildKnownSet(deck, [], ["en", "de"], "de");
    expect(isKnownSurface(known, "schon", "de")).toBe(true);
    expect(isKnownSurface(known, "schön", "de")).toBe(false);
    expect(foldLemmaKey("schon", "de")).toBe(foldLemmaKey("schön", "de"));
    expect(normalizeAnswer("schon", "de")).not.toBe(normalizeAnswer("schön", "de"));
  });

  it("keeps Japanese dakuten pairs distinct under normalizeAnswer", () => {
    // foldLemmaKey strips dakuten (か/が); known-set must not.
    expect(foldLemmaKey("か", "ja")).toBe(foldLemmaKey("が", "ja"));
    expect(normalizeAnswer("か", "ja")).not.toBe(normalizeAnswer("が", "ja"));
  });

  it("keeps Spanish ano/año distinct", () => {
    const known = buildKnownSet(deck, [], ["en", "es"], "es");
    expect(isKnownSurface(known, "año", "es")).toBe(true);
    expect(isKnownSurface(known, "ano", "es")).toBe(false);
  });

  it("skips pinyin/romanization accepted answers", () => {
    const known = buildKnownSet(deck, [], ["en", "zh"], "zh");
    expect(isKnownSurface(known, "你好", "zh")).toBe(true);
    expect(isKnownSurface(known, "nǐ hǎo", "zh")).toBe(false);
  });

  it("includes My words for the pair and ignores off-pair deck entries", () => {
    const mine = [
      createCustomWord({
        pos: "noun",
        pair: ["en", "pl"],
        forms: {
          pl: { text: " Compputer", accepted: [{ text: " Compputer" }] },
          en: { text: "computer", accepted: [{ text: "computer" }] },
        },
      }),
    ];
    const known = buildKnownSet(deck, mine, ["en", "pl"], "pl");
    expect(isKnownSurface(known, "kot", "pl")).toBe(true);
    expect(isKnownSurface(known, "koty", "pl")).toBe(true);
    expect(isKnownSurface(known, " Compputer", "pl")).toBe(true);
    // de-only card is not in en-pl pair
    expect(isKnownSurface(known, "Fenster", "pl")).toBe(false);
  });
});
