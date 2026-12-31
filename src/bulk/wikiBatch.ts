/**
 * Batched Wiktionary fetch: intercepts action=parse&page=X requests, coalesces
 * them for a few ms, and answers from action=query&prop=revisions (≤50 titles,
 * URL ≲ 6000 chars). Max 2 in-flight requests and ~100/min; honors Retry-After.
 */

const WIKI_HOST = "en.wiktionary.org";
const WIKI_API = "https://en.wiktionary.org/w/api.php";
const MAX_TITLES = 50;
const MAX_URL_LEN = 6000;
const MAX_CONCURRENT = 2;
const MAX_PER_MINUTE = 100;
const COALESCE_MS = 8;

export type WikiPageResult = {
  title: string;
  wikitext: string | null;
  /** Resolved title after redirects / normalization. */
  resolvedTitle?: string;
  missing?: boolean;
};

type Pending = {
  page: string;
  resolve: (value: Response) => void;
  reject: (reason?: unknown) => void;
  signal?: AbortSignal;
};

export type WikiBatchOptions = {
  fetchImpl?: typeof fetch;
  /** Override coalesce window (tests). */
  coalesceMs?: number;
  maxConcurrent?: number;
  maxPerMinute?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

function parsePageFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes(WIKI_HOST)) return null;
    if (parsed.searchParams.get("action") !== "parse") return null;
    return parsed.searchParams.get("page");
  } catch {
    return null;
  }
}

function parseResponseFor(page: string, result: WikiPageResult): Response {
  if (result.missing || result.wikitext == null) {
    return {
      ok: true,
      json: async () => ({
        error: { code: "missingtitle", info: `The page "${page}" does not exist.` },
      }),
    } as Response;
  }
  return {
    ok: true,
    json: async () => ({
      parse: {
        title: result.resolvedTitle || result.title || page,
        wikitext: { "*": result.wikitext },
      },
    }),
  } as Response;
}

function chunkTitles(titles: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let urlLen = 0;
  const baseLen = `${WIKI_API}?action=query&prop=revisions&rvprop=content&rvslots=main&formatversion=2&redirects=1&origin=*&format=json&titles=`.length;

  for (const title of titles) {
    const encoded = encodeURIComponent(title);
    const extra = (current.length === 0 ? 0 : 1) + encoded.length;
    if (
      current.length >= MAX_TITLES ||
      (current.length > 0 && baseLen + urlLen + extra > MAX_URL_LEN)
    ) {
      chunks.push(current);
      current = [];
      urlLen = 0;
    }
    current.push(title);
    urlLen += extra;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

type QueryPage = {
  title?: string;
  missing?: boolean;
  invalid?: boolean;
  revisions?: { slots?: { main?: { content?: string } }; content?: string }[];
};

type QueryPayload = {
  continue?: Record<string, string>;
  query?: {
    pages?: QueryPage[];
    redirects?: { from: string; to: string }[];
    normalized?: { from: string; to: string }[];
  };
};

export function createWikiBatchFetch(options: WikiBatchOptions = {}): typeof fetch {
  const baseFetch = options.fetchImpl ?? fetch;
  const coalesceMs = options.coalesceMs ?? COALESCE_MS;
  const maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT;
  const maxPerMinute = options.maxPerMinute ?? MAX_PER_MINUTE;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const cache = new Map<string, WikiPageResult>();
  const pending = new Map<string, Pending[]>();
  let coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = 0;
  const requestTimes: number[] = [];
  const waitQueue: Array<() => void> = [];

  const wakeOne = () => {
    const next = waitQueue.shift();
    if (next) next();
  };

  const acquireSlot = async (signal?: AbortSignal): Promise<() => void> => {
    for (;;) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const t = now();
      while (requestTimes.length && t - requestTimes[0]! >= 60_000) requestTimes.shift();

      if (inFlight < maxConcurrent && requestTimes.length < maxPerMinute) {
        inFlight += 1;
        requestTimes.push(now());
        return () => {
          inFlight = Math.max(0, inFlight - 1);
          wakeOne();
        };
      }

      if (inFlight >= maxConcurrent) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
          if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          signal?.addEventListener("abort", onAbort, { once: true });
          waitQueue.push(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          });
        });
        continue;
      }

      const oldest = requestTimes[0] ?? t;
      const wait = Math.max(5, 60_000 - (t - oldest) + 1);
      await sleep(wait);
    }
  };

  async function fetchQuery(
    titles: string[],
    signal?: AbortSignal,
  ): Promise<Map<string, WikiPageResult>> {
    const results = new Map<string, WikiPageResult>();
    let continueParams: Record<string, string> | undefined;

    const requested = new Set(titles);
    /** Maps any seen title (normalized / redirect target) → original request titles. */
    const toRequested = new Map<string, Set<string>>();
    for (const title of titles) toRequested.set(title, new Set([title]));

    const link = (from: string, to: string) => {
      const fromSet = toRequested.get(from) ?? new Set<string>([from]);
      const toSet = toRequested.get(to) ?? new Set<string>();
      for (const item of fromSet) toSet.add(item);
      toRequested.set(to, toSet);
      toRequested.set(from, fromSet);
    };

    do {
      const release = await acquireSlot(signal);
      let released = false;
      const done = () => {
        if (released) return;
        released = true;
        release();
      };
      try {
        const url = new URL(WIKI_API);
        url.searchParams.set("action", "query");
        url.searchParams.set("prop", "revisions");
        url.searchParams.set("rvprop", "content");
        url.searchParams.set("rvslots", "main");
        url.searchParams.set("formatversion", "2");
        url.searchParams.set("redirects", "1");
        url.searchParams.set("origin", "*");
        url.searchParams.set("format", "json");
        url.searchParams.set("titles", titles.join("|"));
        if (continueParams) {
          for (const [key, value] of Object.entries(continueParams)) {
            url.searchParams.set(key, value);
          }
        }

        const response = await baseFetch(url.toString(), {
          headers: { Accept: "application/json" },
          signal,
        });

        if (response.status === 429 || response.status === 503) {
          const retryAfter = response.headers.get("Retry-After");
          const seconds = retryAfter ? Number(retryAfter) : NaN;
          const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 2000;
          done();
          await sleep(delay);
          continue;
        }
        if (!response.ok) {
          throw new Error(`Wiktionary HTTP ${response.status}`);
        }

        const payload = (await response.json()) as QueryPayload;
        done();

        for (const row of payload.query?.normalized ?? []) link(row.from, row.to);
        for (const row of payload.query?.redirects ?? []) link(row.from, row.to);

        for (const page of payload.query?.pages ?? []) {
          const title = page.title || "";
          const content =
            page.revisions?.[0]?.slots?.main?.content ?? page.revisions?.[0]?.content ?? null;
          const missing = Boolean(page.missing || page.invalid || content == null);
          const result: WikiPageResult = {
            title,
            wikitext: missing ? null : content,
            resolvedTitle: title,
            missing,
          };
          const aliases = toRequested.get(title) ?? new Set<string>();
          for (const req of aliases) {
            if (requested.has(req)) results.set(req, { ...result, title: req });
          }
          results.set(title, result);
        }

        continueParams = payload.continue;
      } catch (error) {
        done();
        throw error;
      }
    } while (continueParams);

    for (const title of titles) {
      if (!results.has(title)) {
        results.set(title, { title, wikitext: null, missing: true });
      }
    }
    return results;
  }

  async function flush(): Promise<void> {
    coalesceTimer = null;
    const pages = [...pending.keys()];
    if (pages.length === 0) return;

    const batch = new Map<string, Pending[]>();
    for (const page of pages) {
      const waiters = pending.get(page);
      if (!waiters?.length) continue;
      batch.set(page, waiters);
      pending.delete(page);
    }

    const titles = [...batch.keys()];
    const chunks = chunkTitles(titles);
    // Prefer any non-aborted signal from the batch for the HTTP call.
    const signal = [...batch.values()].flat().find((item) => item.signal)?.signal;

    try {
      for (const chunk of chunks) {
        const uncached = chunk.filter((title) => !cache.has(title));
        if (uncached.length > 0) {
          const fetched = await fetchQuery(uncached, signal);
          for (const [title, result] of fetched) {
            cache.set(title, result);
            if (result.resolvedTitle && result.resolvedTitle !== title) {
              cache.set(result.resolvedTitle, { ...result, title: result.resolvedTitle });
            }
          }
        }
        for (const title of chunk) {
          const result = cache.get(title) ?? { title, wikitext: null, missing: true };
          cache.set(title, result);
          for (const waiter of batch.get(title) ?? []) {
            if (waiter.signal?.aborted) {
              waiter.reject(new DOMException("Aborted", "AbortError"));
            } else {
              waiter.resolve(parseResponseFor(title, result));
            }
          }
        }
      }
    } catch (error) {
      for (const waiters of batch.values()) {
        for (const waiter of waiters) waiter.reject(error);
      }
    }
  }

  const scheduleFlush = () => {
    if (coalesceTimer != null) return;
    coalesceTimer = setTimeout(() => {
      void flush();
    }, coalesceMs);
  };

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const page = parsePageFromUrl(url);
    if (page == null) {
      return baseFetch(input, init);
    }

    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const cached = cache.get(page);
    if (cached) return parseResponseFor(page, cached);

    return new Promise<Response>((resolve, reject) => {
      const list = pending.get(page) ?? [];
      const waiter: Pending = { page, resolve, reject, signal };
      list.push(waiter);
      pending.set(page, list);
      const onAbort = () => {
        const waiters = pending.get(page);
        if (!waiters) return;
        const remaining = waiters.filter((item) => item !== waiter);
        if (remaining.length) pending.set(page, remaining);
        else pending.delete(page);
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      scheduleFlush();
    });
  }) as typeof fetch;
}

/** Exported for tests — split titles the same way production does. */
export function splitWikiTitleChunks(titles: string[]): string[][] {
  return chunkTitles(titles);
}

export function wikiBatchLimits() {
  return { MAX_TITLES, MAX_URL_LEN, MAX_CONCURRENT, MAX_PER_MINUTE, COALESCE_MS };
}
