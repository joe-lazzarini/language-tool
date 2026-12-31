/** @vitest-environment jsdom */
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { WordStat } from "../accuracy/stats";
import { PLAN_STORAGE_KEY } from "./storage";
import { usePlan } from "./usePlan";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function eligible(lastSeen: number): WordStat {
  return {
    correct: 4,
    attempts: 4,
    lastSeen,
    windowBits: 0b1111,
    windowLen: 4,
    manual: false,
  };
}

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

describe("usePlan.reconcileAll", () => {
  it("stamps learnedAt after stats catch up (remote accuracy merge)", async () => {
    localStorage.setItem(
      PLAN_STORAGE_KEY,
      JSON.stringify({
        ledgers: {
          "de-en": {
            words: { cat: [1_700_000_000_000, -1] },
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        goals: {},
      }),
    );

    let api: ReturnType<typeof usePlan> | null = null;
    function Probe() {
      const plan = usePlan(null);
      useEffect(() => {
        api = plan;
      }, [plan]);
      return null;
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<Probe />);
    });

    expect(api).toBeTruthy();
    expect(api!.readLedger("de", "en")?.words.cat).toEqual([1_700_000_000_000, -1]);

    const forward = new Map([["cat", eligible(1_700_000_000_500)]]);
    await act(async () => {
      api!.reconcileAll((from, to) => (from === "de" && to === "en" ? forward : new Map()));
    });

    expect(api!.readLedger("de", "en")?.words.cat).toEqual([1_700_000_000_000, 1_700_000_000_500]);
    act(() => root.unmount());
  });
});
