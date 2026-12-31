import { describe, expect, it, vi } from "vitest";
import { createMemoryGate, MEMORY_RESET_STORAGE_KEY } from "./memoryGate";

function memoryStorage(initial?: Record<string, string>) {
  const data = { ...(initial ?? {}) };
  return {
    getItem: (key: string) => (key in data ? data[key]! : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
    data,
  };
}

describe("createMemoryGate", () => {
  it("serializes requests one at a time", async () => {
    let inFlight = 0;
    let max = 0;
    const fetchImpl = vi.fn(async () => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight -= 1;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          responseStatus: 200,
          responseData: { translatedText: "cat" },
          matches: [{ translation: "cat", match: 1 }],
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const gate = createMemoryGate({ fetchImpl, storage: memoryStorage() });
    const results = await Promise.all([
      gate.fetchMemory("kot", "pl", "en"),
      gate.fetchMemory("pies", "pl", "en"),
      gate.fetchMemory("dom", "pl", "en"),
    ]);
    expect(max).toBe(1);
    expect(results[0]![0]?.text).toBe("cat");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("trips the circuit breaker on HTTP 429 and stores reset time", async () => {
    const storage = memoryStorage();
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return {
        ok: false,
        status: 429,
        headers: new Headers({ "Retry-After": "3600" }),
        json: async () => ({}),
      } as Response;
    }) as unknown as typeof fetch;

    const now = vi.fn(() => 1_000_000);
    const gate = createMemoryGate({ fetchImpl, storage, now });
    expect(await gate.fetchMemory("kot", "pl", "en")).toEqual([]);
    expect(gate.isExhausted()).toBe(true);
    expect(Number(storage.data[MEMORY_RESET_STORAGE_KEY])).toBe(1_000_000 + 3600_000);

    expect(await gate.fetchMemory("pies", "pl", "en")).toEqual([]);
    expect(calls).toBe(1);
  });

  it("trips on responseStatus 429 in the JSON body", async () => {
    const fetchImpl = vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          responseStatus: 429,
          responseData: { translatedText: "MYMEMORY WARNING" },
          matches: [],
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const gate = createMemoryGate({ fetchImpl, storage: memoryStorage() });
    await gate.fetchMemory("kot", "pl", "en");
    expect(gate.isExhausted()).toBe(true);
    await gate.fetchMemory("pies", "pl", "en");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("respects a stored future reset without calling the network", async () => {
    const storage = memoryStorage({ [MEMORY_RESET_STORAGE_KEY]: String(Date.now() + 60_000) });
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const gate = createMemoryGate({ fetchImpl, storage });
    expect(gate.isExhausted()).toBe(true);
    expect(await gate.fetchMemory("kot", "pl", "en")).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
