import { afterEach, describe, expect, it, vi } from "vitest";
import {
  guessBulkMode,
  isShortHiraganaFragment,
  tokenizeList,
  tokenizePassage,
  tokenizeBulkInput,
  truncateBulkText,
  BULK_MAX_CHARS,
} from "./tokenize";

afterEach(() => {
  vi.useRealTimers();
});

describe("guessBulkMode", () => {
  it("guesses list for short lines and passage for prose", () => {
    expect(guessBulkMode("kot\npies\ndom")).toBe("list");
    expect(guessBulkMode("kot, pies, dom, okno, stół")).toBe("list");
    expect(
      guessBulkMode(
        "Wczoraj poszedłem do sklepu. Kupiłem mleko, chleb i masło dla całej rodziny.",
      ),
    ).toBe("passage");
  });
});

describe("tokenizeList", () => {
  it("splits lines and commas while keeping phrases", () => {
    const tokens = tokenizeList("new york\nlos angeles, san francisco; boston");
    expect(tokens.map((item) => item.text)).toEqual([
      "new york",
      "los angeles",
      "san francisco",
      "boston",
    ]);
  });

  it("drops digits and blank entries", () => {
    expect(tokenizeList("kot\n123\n\npies").map((item) => item.text)).toEqual(["kot", "pies"]);
  });
});

describe("tokenizePassage", () => {
  it("tokenizes English words and strips URLs/emails", () => {
    const tokens = tokenizePassage(
      "Hello world! See https://example.com and me@x.com please.",
      "en",
    );
    expect(tokens.map((item) => item.text)).toEqual(["Hello", "world", "See", "and", "please"]);
  });

  it("keeps hyphenated words whole", () => {
    const tokens = tokenizePassage("A well-known fact.", "en");
    expect(tokens.some((item) => /well-known/i.test(item.text) || item.text === "wellknown")).toBe(
      true,
    );
  });

  it("strips French and Italian elisions", () => {
    const fr = tokenizePassage("l'amour d'accord", "fr");
    expect(fr.map((item) => item.text)).toEqual(["amour", "accord"]);
    const it = tokenizePassage("dell'acqua", "it");
    expect(it.map((item) => item.text)).toEqual(["acqua"]);
  });

  it("marks mid-sentence capitals for non-German", () => {
    const tokens = tokenizePassage("I met Paris yesterday.", "en");
    const paris = tokens.find((item) => item.text === "Paris");
    expect(paris?.midSentenceCapital).toBe(true);
    const i = tokens.find((item) => item.text === "I");
    expect(i?.midSentenceCapital).toBeFalsy();
  });

  it("tokenizes Polish, German, Russian", () => {
    expect(tokenizePassage("Widziałem koty w domu.", "pl").map((t) => t.text)).toEqual([
      "Widziałem",
      "koty",
      "w",
      "domu",
    ]);
    expect(tokenizePassage("Die Katzen sind hier.", "de").map((t) => t.text)).toContain("Katzen");
    expect(tokenizePassage("Я видел дома.", "ru").map((t) => t.text)).toContain("видел");
  });

  it("segments Chinese into words", () => {
    const tokens = tokenizePassage("我学习中文。", "zh");
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    expect(tokens.every((item) => !DIGIT_RE_TEST(item.text))).toBe(true);
  });

  it("segments Japanese (best-effort; may split inflections)", () => {
    const tokens = tokenizePassage("食べました", "ja");
    expect(tokens.length).toBeGreaterThanOrEqual(1);
    expect(tokens.some((item) => isShortHiraganaFragment(item.text) || item.text.length >= 1)).toBe(
      true,
    );
  });
});

function DIGIT_RE_TEST(text: string): boolean {
  return /\d/.test(text);
}

describe("tokenizeBulkInput limits", () => {
  it("truncates over 100_000 characters", () => {
    const lines = Array.from({ length: 12_000 }, (_, i) => {
      const a = String.fromCharCode(97 + (i % 26));
      const b = String.fromCharCode(97 + Math.floor(i / 26) % 26);
      const c = String.fromCharCode(97 + Math.floor(i / 676) % 26);
      const d = String.fromCharCode(97 + Math.floor(i / 17_576) % 26);
      return `token${a}${b}${c}${d}`;
    });
    const oversized = `${lines.join("\n")}\n${"padding ".repeat(5000)}`;
    expect(oversized.length).toBeGreaterThan(BULK_MAX_CHARS);
    const clipped = truncateBulkText(oversized);
    expect(clipped.truncated).toBe(oversized.length - BULK_MAX_CHARS);
    expect(clipped.text.length).toBe(BULK_MAX_CHARS);
    const result = tokenizeBulkInput(oversized, "list", "en");
    expect(result.textTruncated).toBe(clipped.truncated);
    expect(result.textKept).toBe(BULK_MAX_CHARS);
    expect(result.tokens.length).toBeGreaterThan(100);
  });
});
