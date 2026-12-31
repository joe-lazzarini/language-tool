import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("firestore accuracy rules", () => {
  const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");

  it("isolates accuracy documents and caps each primary or shard doc", () => {
    expect(rules).toContain("match /users/{userId}/accuracy/{dirId}");
    expect(rules).toContain("isOwner(userId)");
    expect(rules).toContain("data.words.size() <= 1500");
    expect(rules).toContain("request.resource.size() < 200000");
    expect(rules).toContain("dirId[0:2] != dirId[3:5]");
    expect(rules).toContain("^[a-z]{2}_[a-z]{2}(_[1-7])?$");
  });

  it("documents overflow shards without raising the per-document word cap", () => {
    expect(rules).toMatch(/en_pl_1/);
    expect(rules).toMatch(/_7/);
    expect(rules).not.toMatch(/words\.size\(\)\s*<=\s*12000/);
    expect(rules).not.toMatch(/words\.size\(\)\s*<=\s*5000/);
  });
});
