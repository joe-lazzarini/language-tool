import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("firestore accuracy rules", () => {
  const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");

  it("isolates accuracy documents and caps their size", () => {
    expect(rules).toContain("match /users/{userId}/accuracy/{dirId}");
    expect(rules).toContain("isOwner(userId)");
    expect(rules).toContain("data.words.size() <= 1500");
    expect(rules).toContain("request.resource.size() < 200000");
    expect(rules).toContain("dirId[0:2] != dirId[3:5]");
  });
});

describe("firestore word pack rules", () => {
  const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");

  it("isolates wordPacks, keeps legacy words, and caps pack size", () => {
    expect(rules).toContain("match /users/{userId}/wordPacks/{packId}");
    expect(rules).toContain("match /users/{userId}/words/{wordId}");
    expect(rules).toContain("isWordPack(request.resource.data)");
    expect(rules).toContain("isWordPackMeta(request.resource.data)");
    expect(rules).toContain("data.words.size() <= 500");
    expect(rules).toContain("request.resource.size() < 900000");
    expect(rules).toContain("packId == 'meta'");
    expect(rules).toContain("packId.matches('^[0-9]+$')");
  });
});
