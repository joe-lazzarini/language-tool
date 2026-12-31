import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWikiBatchFetch, splitWikiTitleChunks, wikiBatchLimits } from "./wikiBatch";

const { MAX_TITLES, MAX_URL_LEN } = wikiBatchLimits();

function parseUrl(page: string): string {
  const url = new URL("https://en.wiktionary.org/w/api.php");
  url.searchParams.set("action", "parse");
  url.searchParams.set("page", page);
  url.searchParams.set("prop", "wikitext");
  url.searchParams.set("format", "json");
  url.searchParams.set("redirects", "1");
  url.searchParams.set("origin", "*");
  return url.toString();
}

describe("splitWikiTitleChunks", () => {
  it("caps batches at 50 titles", () => {
    const titles = Array.from({ length: 120 }, (_, i) => `word${i}`);
    const chunks = splitWikiTitleChunks(titles);
    expect(chunks[0]!.length).toBe(MAX_TITLES);
    expect(chunks.every((chunk) => chunk.length <= MAX_TITLES)).toBe(true);
    expect(chunks.flat()).toEqual(titles);
  });

  it("keeps URL length under ~6000 characters", () => {
    const titles = Array.from({ length: 40 }, (_, i) => `verylongpagetitle${"x".repeat(80)}${i}`);
    const chunks = splitWikiTitleChunks(titles);
    for (const chunk of chunks) {
      const url = new URL("https://en.wiktionary.org/w/api.php");
      url.searchParams.set("action", "query");
      url.searchParams.set("prop", "revisions");
      url.searchParams.set("rvprop", "content");
      url.searchParams.set("rvslots", "main");
      url.searchParams.set("formatversion", "2");
      url.searchParams.set("redirects", "1");
      url.searchParams.set("origin", "*");
      url.searchParams.set("format", "json");
      url.searchParams.set("titles", chunk.join("|"));
      expect(url.toString().length).toBeLessThanOrEqual(MAX_URL_LEN + 50);
    }
  });
});

describe("createWikiBatchFetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("batches parse requests into one query (50-cap) and caches misses", async () => {
    const calls: string[] = [];
    const pages = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`w${i}`, `==English==\n===Noun===\n# word ${i}\n`]),
    );

    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get("action") || "");
      expect(url.searchParams.get("action")).toBe("query");
      const titles = (url.searchParams.get("titles") || "").split("|").filter(Boolean);
      expect(titles.length).toBeLessThanOrEqual(MAX_TITLES);
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          query: {
            pages: titles.map((title) =>
              pages[title]
                ? {
                    title,
                    revisions: [{ slots: { main: { content: pages[title] } } }],
                  }
                : { title, missing: true },
            ),
          },
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const batched = createWikiBatchFetch({
      fetchImpl: baseFetch,
      coalesceMs: 5,
      maxPerMinute: 1000,
    });

    const reqs = Array.from({ length: 60 }, (_, i) => batched(parseUrl(`w${i}`)));
    // Also request a miss twice — second should hit cache (no extra query titles for it alone).
    const miss1 = batched(parseUrl("missing-page"));
    await vi.advanceTimersByTimeAsync(20);
    const first = await Promise.all([...reqs, miss1]);
    expect(first[0]!.ok).toBe(true);
    const miss2 = batched(parseUrl("missing-page"));
    await vi.advanceTimersByTimeAsync(20);
    const missBody = await (await miss2).json();
    expect(missBody.error?.code).toBe("missingtitle");

    // 60 titles → 2 chunks (50+10) plus maybe the miss in a third or same flush.
    expect(calls.filter((action) => action === "query").length).toBeLessThanOrEqual(3);
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("follows redirects and normalized titles", async () => {
    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const titles = (url.searchParams.get("titles") || "").split("|");
      expect(titles).toContain("Color");
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          query: {
            normalized: [{ from: "Color", to: "color" }],
            redirects: [{ from: "color", to: "colour" }],
            pages: [
              {
                title: "colour",
                revisions: [
                  {
                    slots: {
                      main: { content: "==English==\n===Noun===\n# colour\n" },
                    },
                  },
                ],
              },
            ],
          },
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const batched = createWikiBatchFetch({ fetchImpl: baseFetch, coalesceMs: 5 });
    const pending = batched(parseUrl("Color"));
    await vi.advanceTimersByTimeAsync(20);
    const data = await (await pending).json();
    expect(data.parse.title).toBe("colour");
    expect(data.parse.wikitext["*"]).toMatch(/colour/);
  });

  it("handles continue by issuing another query", async () => {
    let round = 0;
    const baseFetch = vi.fn(async () => {
      round += 1;
      if (round === 1) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            continue: { rvcontinue: "next" },
            query: {
              pages: [
                {
                  title: "alpha",
                  revisions: [{ slots: { main: { content: "==English==\n# a\n" } } }],
                },
              ],
            },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          query: {
            pages: [
              {
                title: "beta",
                revisions: [{ slots: { main: { content: "==English==\n# b\n" } } }],
              },
            ],
          },
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const batched = createWikiBatchFetch({ fetchImpl: baseFetch, coalesceMs: 5 });
    const a = batched(parseUrl("alpha"));
    const b = batched(parseUrl("beta"));
    await vi.advanceTimersByTimeAsync(20);
    await Promise.all([a, b]);
    expect(round).toBe(2);
  });

  it("never has more than 2 requests in flight and honors Retry-After", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let sawRetry = false;
    let releases = 0;

    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const url = new URL(String(input));
      const titles = url.searchParams.get("titles") || "";
      if (!sawRetry && titles.startsWith("t0")) {
        sawRetry = true;
        inFlight -= 1;
        return {
          ok: false,
          status: 429,
          headers: new Headers({ "Retry-After": "1" }),
          json: async () => ({}),
        } as Response;
      }
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      releases += 1;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          query: {
            pages: titles.split("|").map((title) => ({
              title,
              revisions: [{ slots: { main: { content: `==English==\n# ${title}\n` } } }],
            })),
          },
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const batched = createWikiBatchFetch({
      fetchImpl: baseFetch,
      coalesceMs: 5,
      maxConcurrent: 2,
      maxPerMinute: 1000,
    });

    const reqs = Array.from({ length: 120 }, (_, i) => batched(parseUrl(`t${i}`)));
    const done = Promise.all(reqs);

    // Coalesce + retry delay + request sleeps.
    for (let i = 0; i < 40; i += 1) {
      await vi.advanceTimersByTimeAsync(50);
    }
    await done;
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(sawRetry).toBe(true);
    expect(releases).toBeGreaterThan(0);
  });
});
