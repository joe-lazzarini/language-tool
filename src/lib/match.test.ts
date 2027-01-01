import { describe, expect, it } from "vitest";
import { isCorrectAnswer, normalizeAnswer } from "./match";

describe("normalizeAnswer", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeAnswer("  to   be  ")).toBe("to be");
  });

  it("is case-insensitive for Polish", () => {
    expect(normalizeAnswer("BYĆ")).toBe("być");
    expect(normalizeAnswer("Łódź")).toBe("łódź");
  });
});

describe("isCorrectAnswer", () => {
  it("accepts the lemma ignoring case and spaces", () => {
    expect(isCorrectAnswer("  Być ", "być")).toBe(true);
    expect(isCorrectAnswer("byc", "być")).toBe(false);
  });

  it("accepts any listed English gloss", () => {
    expect(isCorrectAnswer("can", "to be able to, can", ["can", "be able"])).toBe(true);
    expect(isCorrectAnswer("to be able", "to be able to, can", ["can", "to be able"])).toBe(true);
    expect(isCorrectAnswer("able", "to be able to, can", ["can", "be able"])).toBe(false);
  });

  it("accepts any structured answer object, case-insensitive and trimmed", () => {
    const accepted = [
      { text: "ten", context: "masculine" },
      { text: "ta", context: "feminine" },
      { text: "to", context: "neuter" },
    ];
    expect(isCorrectAnswer("  TA ", "ten / ta / to", accepted)).toBe(true);
    expect(isCorrectAnswer("Ten", "ten / ta / to", accepted)).toBe(true);
    expect(isCorrectAnswer("to", "ten / ta / to", accepted)).toBe(true);
    expect(isCorrectAnswer("tamten", "ten / ta / to", accepted)).toBe(false);
  });

  it("treats a leading to as optional on expected verbs", () => {
    expect(isCorrectAnswer("want", "to want")).toBe(true);
    expect(isCorrectAnswer("to want", "to want")).toBe(true);
  });

  it("rejects empty input", () => {
    expect(isCorrectAnswer("   ", "być")).toBe(false);
  });

  it("is case-insensitive for German and requires ß / umlauts", () => {
    expect(isCorrectAnswer("  Straße ", "Straße")).toBe(true);
    expect(isCorrectAnswer("STRASSE", "Straße")).toBe(false);
    expect(isCorrectAnswer("Konnen", "können")).toBe(false);
    expect(isCorrectAnswer("KÖNNEN", "können")).toBe(true);
    expect(isCorrectAnswer("uber", "über")).toBe(false);
    expect(isCorrectAnswer("über", "über")).toBe(true);
  });

  it("matches any listed German or Polish lemma for a pair", () => {
    expect(isCorrectAnswer("sein", "sein", ["sein"])).toBe(true);
    expect(isCorrectAnswer("Być", "być", ["być"])).toBe(true);
    expect(isCorrectAnswer("to be", "to be", ["be", "exist"])).toBe(true);
    expect(isCorrectAnswer("be", "to be", ["be", "exist"])).toBe(true);
  });

  it("folds Japanese romaji macrons without folding kana", () => {
    expect(isCorrectAnswer("tokyo", "東京", [{ text: "東京" }, { text: "tōkyō", context: "romanization" }], "ja")).toBe(
      true,
    );
    expect(isCorrectAnswer("toukyou", "東京", [{ text: "東京" }, { text: "toukyou", context: "romanization" }], "ja")).toBe(
      true,
    );
    expect(isCorrectAnswer("か", "が", [], "ja")).toBe(false);
    expect(isCorrectAnswer("が", "が", [], "ja")).toBe(true);
  });

  it("ignores Russian stress and treats ё as е", () => {
    expect(isCorrectAnswer("кот", "ко́т", [], "ru")).toBe(true);
    expect(isCorrectAnswer("ее", "её", [], "ru")).toBe(true);
    expect(isCorrectAnswer("eto", "это", [{ text: "это" }, { text: "eto", context: "romanization" }], "ru")).toBe(true);
  });

  it("still requires Polish and French diacritics", () => {
    expect(isCorrectAnswer("byc", "być", [], "pl")).toBe(false);
    expect(isCorrectAnswer("cafe", "café", [], "fr")).toBe(false);
    expect(isCorrectAnswer("café", "café", [], "fr")).toBe(true);
  });

  it("accepts Simplified Chinese Hanzi and pinyin with or without tones", () => {
    const accepted = [
      { text: "你好", context: "nǐ hǎo" },
      { text: "nǐ hǎo", context: "pinyin" },
    ];
    expect(isCorrectAnswer("你好", "你好", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("nǐ hǎo", "你好", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("ni3 hao3", "你好", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("nihao", "你好", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("Ni Hao", "你好", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("您好", "你好", accepted, "zh")).toBe(false);
    // The context label "pinyin" must not become an accepted typed answer.
    expect(isCorrectAnswer("pinyin", "你好", accepted, "zh")).toBe(false);
  });

  it("reads tone-marked pinyin from Hanzi context before a sense gloss", () => {
    const accepted = [{ text: "你", context: "nǐ · informal" }];
    expect(isCorrectAnswer("ni", "你", accepted, "zh")).toBe(true);
    expect(isCorrectAnswer("informal", "你", accepted, "zh")).toBe(false);
  });

  it("accepts Chinese answers without Wiktionary slot ellipses", () => {
    expect(isCorrectAnswer("在期间", "在……期间", [], "zh")).toBe(true);
    expect(isCorrectAnswer("没有人", "没有人", [{ text: "没人" }], "zh")).toBe(true);
  });

  it("strips a leading to only for English answers", () => {
    expect(isCorrectAnswer("want", "to want", [], "en")).toBe(true);
    expect(isCorrectAnswer("to być", "być", [], "pl")).toBe(false);
  });

  it("accepts English infinitives with or without a leading to", () => {
    expect(isCorrectAnswer("cool", "to cool", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to cool", "to cool", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to cool", "cool", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("cool", "cool", [], "en", "verb")).toBe(true);
  });

  it("applies the English infinitive rule to every accepted answer on a card", () => {
    const accepted = ["to cool", "to chill"];
    expect(isCorrectAnswer("cool", "to cool", accepted, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("chill", "to cool", accepted, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to cool", "to cool", accepted, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to chill", "to cool", accepted, "en", "verb")).toBe(true);

    const bare = ["cool", "chill"];
    expect(isCorrectAnswer("to cool", "cool", bare, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to chill", "cool", bare, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("cool", "cool", bare, "en", "verb")).toBe(true);
    expect(isCorrectAnswer("chill", "cool", bare, "en", "verb")).toBe(true);
  });

  it("ignores case and extra spaces around a leading English to", () => {
    expect(isCorrectAnswer("  TO   COOL ", "cool", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("  Cool  ", "to cool", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to  cool", "to cool", [], "en", "verb")).toBe(true);
  });

  it("does not treat tomato or toast as a leading to", () => {
    expect(isCorrectAnswer("mato", "tomato", [], "en", "noun")).toBe(false);
    expect(isCorrectAnswer("tomato", "tomato", [], "en", "noun")).toBe(true);
    expect(isCorrectAnswer("ast", "toast", [], "en", "noun")).toBe(false);
    expect(isCorrectAnswer("toast", "toast", [], "en", "noun")).toBe(true);
    expect(isCorrectAnswer("to mato", "tomato", [], "en", "verb")).toBe(false);
  });

  it("does not drop or require to except as a single leading English word", () => {
    expect(isCorrectAnswer("get used", "get used to", [], "en", "verb")).toBe(false);
    expect(isCorrectAnswer("get used to", "get used to", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("to get used to", "get used to", [], "en", "verb")).toBe(true);
    expect(isCorrectAnswer("used to", "get used to", [], "en", "verb")).toBe(false);
  });

  it("does not add a leading to for a known non-verb English POS", () => {
    expect(isCorrectAnswer("to cool", "cool", [], "en", "noun")).toBe(false);
    expect(isCorrectAnswer("cool", "cool", [], "en", "noun")).toBe(true);
    expect(isCorrectAnswer("to toe", "toe", [], "en", "noun")).toBe(false);
    expect(isCorrectAnswer("cool", "to cool", [], "en", "noun")).toBe(true);
  });

  it("adds a leading to when English POS is verb or unknown", () => {
    expect(isCorrectAnswer("to cool", "cool", [], "en")).toBe(true);
    expect(isCorrectAnswer("to cool", "cool", [], "en", "word")).toBe(true);
    expect(isCorrectAnswer("to cool", "cool", [], "en", "verb")).toBe(true);
  });

  it("does not apply the English infinitive rule to other languages", () => {
    expect(isCorrectAnswer("to chłodzić", "chłodzić", [], "pl", "verb")).toBe(false);
    expect(isCorrectAnswer("chłodzić", "to chłodzić", [], "pl", "verb")).toBe(false);
    expect(isCorrectAnswer("to kühlen", "kühlen", [], "de", "verb")).toBe(false);
  });

  it("accepts der, die, or das for the German article", () => {
    const accepted = [
      { text: "der", context: "masculine" },
      { text: "die", context: "feminine / plural" },
      { text: "das", context: "neuter" },
    ];
    expect(isCorrectAnswer("die", "der / die / das", accepted)).toBe(true);
    expect(isCorrectAnswer("Das", "der / die / das", accepted)).toBe(true);
    expect(isCorrectAnswer("den", "der / die / das", accepted)).toBe(false);
  });
});
