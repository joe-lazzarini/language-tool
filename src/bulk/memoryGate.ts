import type { AcceptedAnswer } from "../types";
import type { LangCode } from "../lib/languages";
import { pickMemoryTranslations, type MemoryPayload } from "../lib/mymemory";

const MEMORY_API = "https://api.mymemory.translated.net/get";
export const MEMORY_RESET_STORAGE_KEY = "slowka-mymemory-reset-v1";

export type MemoryGate = {
  fetchMemory: (text: string, from: LangCode, to: LangCode, signal?: AbortSignal) => Promise<AcceptedAnswer[]>;
  /** True after an HTTP or body 429 this run (or a stored reset still in the future). */
  isExhausted: () => boolean;
  /** Unix ms when MyMemory may be called again, if known. */
  resetAt: () => number | null;
};

export type MemoryGateOptions = {
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  now?: () => number;
};

function readResetAt(storage: MemoryGateOptions["storage"], now: () => number): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(MEMORY_RESET_STORAGE_KEY);
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    if (value <= now()) {
      storage.setItem(MEMORY_RESET_STORAGE_KEY, "");
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function writeResetAt(storage: MemoryGateOptions["storage"], resetAt: number): void {
  if (!storage) return;
  try {
    storage.setItem(MEMORY_RESET_STORAGE_KEY, String(resetAt));
  } catch {
    // ignore quota / private mode
  }
}

function defaultStorage(): MemoryGateOptions["storage"] {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * MyMemory: one request at a time. On HTTP 429 or responseStatus 429, stop for
 * the rest of the run and remember a reset time in localStorage.
 * Never sends the user's email (anonymous quota ~5000 chars/day).
 */
export function createMemoryGate(options: MemoryGateOptions = {}): MemoryGate {
  const baseFetch = options.fetchImpl ?? fetch;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const now = options.now ?? Date.now;

  let exhausted = false;
  let resetAtMs = readResetAt(storage, now);
  if (resetAtMs != null && resetAtMs > now()) exhausted = true;

  let chain: Promise<unknown> = Promise.resolve();

  const isExhausted = () => {
    if (resetAtMs != null && resetAtMs <= now()) {
      resetAtMs = null;
      exhausted = false;
    }
    return exhausted;
  };

  const trip = (retryAfterSec?: number) => {
    exhausted = true;
    const delaySec =
      retryAfterSec != null && Number.isFinite(retryAfterSec) && retryAfterSec >= 0
        ? retryAfterSec
        : 60 * 60 * 24;
    resetAtMs = now() + delaySec * 1000;
    writeResetAt(storage, resetAtMs);
  };

  const fetchMemory = (text: string, from: LangCode, to: LangCode, signal?: AbortSignal) => {
    const run = async (): Promise<AcceptedAnswer[]> => {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (isExhausted()) return [];

      const url = new URL(MEMORY_API);
      url.searchParams.set("q", text);
      url.searchParams.set("langpair", `${from}|${to}`);
      // Do not send de= email — stay on the anonymous quota.

      const response = await baseFetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal,
      });

      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("Retry-After"));
        trip(Number.isFinite(retryAfter) ? retryAfter : undefined);
        return [];
      }
      if (!response.ok) {
        throw new Error(`MyMemory HTTP ${response.status}`);
      }

      const payload = (await response.json()) as MemoryPayload & {
        responseStatus?: number | string;
        QuotaFinished?: boolean;
      };
      const status = Number(payload.responseStatus);
      if (status === 429 || payload.QuotaFinished) {
        trip(undefined);
        return [];
      }
      return pickMemoryTranslations(payload, text);
    };

    const next = chain.then(run, run);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    fetchMemory,
    isExhausted,
    resetAt: () => (isExhausted() ? resetAtMs : null),
  };
}
