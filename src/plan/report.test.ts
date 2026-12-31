import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { WordStat } from "../accuracy/stats";
import type { CustomWord, Entry, Form } from "../types";
import { addDays, mondayOfWeek, parseDay } from "./dates";
import { buildPlanReport, weeksThrough } from "./report";
import type { Goal, LedgerDoc } from "./types";

function form(text: string): Form {
  return { text, accepted: [{ text }] };
}

function deck(id: string, en: string, de: string): Entry {
  return {
    id,
    pos: "noun",
    ranks: { de: 1 },
    forms: { en: form(en), de: form(de) },
  };
}

function custom(id: string, en: string, de: string, createdAt: string): CustomWord {
  return {
    id,
    pos: "noun",
    forms: { en: form(en), de: form(de) },
    pair: ["de", "en"],
    createdAt,
    updatedAt: createdAt,
  };
}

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

function learning(lastSeen: number): WordStat {
  return {
    correct: 1,
    attempts: 1,
    lastSeen,
    windowBits: 0b1,
    windowLen: 1,
    manual: false,
  };
}

function ms(day: string, hour = 12): number {
  const d = parseDay(day)!;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime();
}

describe("week boundaries (DST, Europe/Warsaw)", () => {
  it("keeps Monday–Sunday calendar weeks across the spring DST shift", () => {
    // Node reads TZ at process start — spawn a child so Europe/Warsaw applies.
    const script = `
      const mondayOfWeek = (date) => {
        const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const dow = day.getDay();
        const offset = dow === 0 ? -6 : 1 - dow;
        return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset);
      };
      const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
      const fmt = (d) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return y + "-" + m + "-" + day;
      };
      const sunday = new Date(2026, 2, 29, 15, 0, 0);
      const monday = mondayOfWeek(sunday);
      if (fmt(monday) !== "2026-03-23") throw new Error("monday=" + fmt(monday));
      if (fmt(addDays(monday, 6)) !== "2026-03-29") throw new Error("sunday=" + fmt(addDays(monday, 6)));
      if (fmt(addDays(monday, 7)) !== "2026-03-30") throw new Error("next=" + fmt(addDays(monday, 7)));
      const msWalk = new Date(monday.getTime() + 7 * 86400000);
      if (fmt(msWalk) === "2026-03-30" && msWalk.getHours() === monday.getHours()) {
        throw new Error("expected 7*86400000 to drift across the spring-forward");
      }
      console.log("warsaw-ok");
    `;
    const out = execFileSync(process.execPath, ["-e", script], {
      env: { ...process.env, TZ: "Europe/Warsaw" },
      encoding: "utf8",
    });
    expect(out).toContain("warsaw-ok");
  });
});

describe("buildPlanReport", () => {
  it("returns week counts without targets when there is no goal", () => {
    const weekStart = mondayOfWeek(new Date(2026, 5, 10));
    const imported = addDays(weekStart, 1);
    const ledger: LedgerDoc = {
      words: {
        a: [imported.getTime(), -1],
        b: [imported.getTime(), imported.getTime()],
      },
      updatedAt: "2026-06-10T00:00:00.000Z",
    };
    const forward = new Map<string, WordStat>([["b", eligible(imported.getTime())]]);
    const report = buildPlanReport({
      goal: undefined,
      pairWords: [],
      deckEntries: [deck("a", "a", "a"), deck("b", "b", "b")],
      ledger,
      forward,
      reverse: new Map(),
      now: new Date(2026, 5, 10, 12),
    });
    expect(report.state).toBe("none");
    expect(report.week.added.done).toBe(2);
    expect(report.week.learned.done).toBe(1);
    expect(report.week.added.target).toBeUndefined();
    expect(report.week.learned.target).toBeUndefined();
  });

  it("is direction-independent and counts a soft-repeat custom+deck word once", () => {
    const created = "2026-02-01T00:00:00.000Z";
    const deckCard = deck("de-1", "cat", "Katze");
    const copy = custom("custom-cat", "cat", "Katze", created);
    const learnAt = ms("2026-02-10");
    const ledger: LedgerDoc = {
      words: { "de-1": [ms("2026-02-05"), learnAt] },
      updatedAt: created,
    };
    const forward = new Map([["de-1", eligible(learnAt)]]);
    const goal: Goal = {
      kind: "weekly",
      target: 5,
      startDay: "2026-02-01",
      updatedAt: created,
    };
    const a = buildPlanReport({
      goal,
      pairWords: [copy],
      deckEntries: [deckCard],
      ledger,
      forward,
      reverse: new Map(),
      now: new Date(2026, 1, 11, 12),
    });
    const b = buildPlanReport({
      goal,
      pairWords: [copy],
      deckEntries: [deckCard],
      ledger,
      forward: new Map(),
      reverse: forward,
      now: new Date(2026, 1, 11, 12),
    });
    expect(a.overall.added).toBe(1);
    expect(a.overall.learned).toBe(1);
    expect(a.overall).toEqual(b.overall);
  });

  it("drops deleted custom words from every count", () => {
    const ledger: LedgerDoc = {
      words: {
        "custom-keep": [ms("2026-03-01"), ms("2026-03-02")],
        "custom-gone": [ms("2026-03-01"), ms("2026-03-02")],
      },
      updatedAt: "2026-03-03T00:00:00.000Z",
    };
    const forward = new Map<string, WordStat>([
      ["custom-keep", eligible(ms("2026-03-02"))],
      ["custom-gone", eligible(ms("2026-03-02"))],
    ]);
    const goal: Goal = {
      kind: "weekly",
      target: 10,
      startDay: "2026-03-01",
      updatedAt: "2026-03-01T00:00:00.000Z",
    };
    const report = buildPlanReport({
      goal,
      pairWords: [custom("custom-keep", "keep", "behalten", "2026-03-01T00:00:00.000Z")],
      deckEntries: [],
      ledger,
      forward,
      reverse: new Map(),
      now: new Date(2026, 2, 4, 12),
    });
    expect(report.overall.added).toBe(1);
    expect(report.overall.learned).toBe(1);
  });

  it("counts a custom word added after the goal start even when ledger importedAt is 0", () => {
    const created = "2026-04-10T12:00:00.000Z";
    const goal: Goal = {
      kind: "total",
      target: 10,
      startDay: "2026-04-01",
      endDay: "2026-06-30",
      updatedAt: "2026-04-01T00:00:00.000Z",
    };
    const word = custom("custom-new", "gadget", "Gerät", created);
    const ledger: LedgerDoc = {
      // Pre-tracking sentinel on the custom id (e.g. practiced before plan tracking existed).
      words: { "custom-new": [0, -1] },
      updatedAt: created,
    };
    const report = buildPlanReport({
      goal,
      pairWords: [word],
      deckEntries: [],
      ledger,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(2026, 3, 12, 12),
    });
    expect(report.overall.added).toBe(1);
    expect(report.week.added.done).toBe(1);
  });

  it("counts slipped words and learnedBeforeGoal", () => {
    const goal: Goal = {
      kind: "total",
      target: 10,
      startDay: "2026-04-01",
      endDay: "2026-06-30",
      updatedAt: "2026-04-01T00:00:00.000Z",
    };
    const ledger: LedgerDoc = {
      words: {
        slipped: [ms("2026-04-02"), ms("2026-04-03")],
        before: [0, 0],
        fresh: [ms("2026-04-05"), ms("2026-04-06")],
      },
      updatedAt: "2026-04-07T00:00:00.000Z",
    };
    const forward = new Map<string, WordStat>([
      ["slipped", learning(ms("2026-04-10"))],
      ["before", eligible(ms("2026-03-01"))],
      ["fresh", eligible(ms("2026-04-06"))],
    ]);
    const report = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [deck("slipped", "s", "s"), deck("before", "b", "b"), deck("fresh", "f", "f")],
      ledger,
      forward,
      reverse: new Map(),
      now: new Date(2026, 3, 10, 12),
    });
    expect(report.overall.slipped).toBe(1);
    expect(report.overall.learnedBeforeGoal).toBe(1);
    expect(report.overall.learned).toBe(1);
    expect(report.overall.added).toBe(2);
  });

  it("computes ahead / behind / reached / ended for total goals", () => {
    const goal: Goal = {
      kind: "total",
      target: 100,
      startDay: "2026-01-01",
      endDay: "2026-01-10",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const words = Array.from({ length: 100 }, (_, i) => deck(`w${i}`, `e${i}`, `d${i}`));
    const learnedN = (n: number) => {
      const ledger: LedgerDoc = { words: {}, updatedAt: "2026-01-05T00:00:00.000Z" };
      const forward = new Map<string, WordStat>();
      for (let i = 0; i < n; i += 1) {
        const t = ms("2026-01-02") + i;
        ledger.words[`w${i}`] = [t, t];
        forward.set(`w${i}`, eligible(t));
      }
      return { ledger, forward };
    };

    const ahead = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: words,
      ...learnedN(60),
      reverse: new Map(),
      now: new Date(2026, 0, 3, 12), // day 3 of 10
    });
    expect(ahead.state).toBe("active");
    expect(ahead.overall.paceDelta).toBeGreaterThan(0);

    const behind = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: words,
      ...learnedN(5),
      reverse: new Map(),
      now: new Date(2026, 0, 8, 12),
    });
    expect(behind.overall.paceDelta).toBeLessThan(0);

    const reached = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: words,
      ...learnedN(100),
      reverse: new Map(),
      now: new Date(2026, 0, 5, 12),
    });
    expect(reached.state).toBe("reached");

    const ended = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: words,
      ...learnedN(40),
      reverse: new Map(),
      now: new Date(2026, 0, 12, 12),
    });
    expect(ended.state).toBe("ended");
  });

  it("prorates the first partial week and holds ~193/week over 6 months for 5000 words", () => {
    const startDay = "2026-01-07"; // Wednesday
    const endDay = "2026-07-07"; // ~6 months later
    const T = 5000;
    const goal: Goal = {
      kind: "total",
      target: T,
      startDay,
      endDay,
      updatedAt: "2026-01-07T00:00:00.000Z",
    };
    const start = parseDay(startDay)!;
    const firstMonday = mondayOfWeek(start);
    const firstFullMonday = addDays(firstMonday, 7); // 2026-01-12

    // On the start Wednesday, no progress yet → smaller partial-week target.
    const atStart = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(2026, 0, 7, 12),
    });
    expect(atStart.week.learned.target).toBeLessThan(193);
    expect(atStart.week.learned.target).toBeGreaterThan(0);

    // On-pace progress before a mid-span full week → ~193 remaining for that week.
    const midMonday = addDays(firstMonday, 70);
    const endExclusive = addDays(parseDay(endDay)!, 1);
    const elapsedDays = (() => {
      let n = 0;
      for (let d = start; d < midMonday; d = addDays(d, 1)) n += 1;
      return n;
    })();
    const totalDays = (() => {
      let n = 0;
      for (let d = start; d < endExclusive; d = addDays(d, 1)) n += 1;
      return n;
    })();
    const doneBeforeWeek = Math.floor((T * elapsedDays) / totalDays);

    const ledger: LedgerDoc = { words: {}, updatedAt: "x" };
    const forward = new Map<string, WordStat>();
    const deckEntries: Entry[] = [];
    for (let i = 0; i < doneBeforeWeek; i += 1) {
      const id = `p${i}`;
      deckEntries.push(deck(id, id, id));
      const t = start.getTime() + i * 1000;
      ledger.words[id] = [t, t];
      forward.set(id, eligible(t));
    }

    const mid = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries,
      ledger,
      forward,
      reverse: new Map(),
      now: new Date(midMonday.getFullYear(), midMonday.getMonth(), midMonday.getDate(), 12),
    });
    expect(mid.week.learned.target).toBeGreaterThanOrEqual(190);
    expect(mid.week.learned.target).toBeLessThanOrEqual(196);

    // First full week with nothing done is in the same ballpark (~198).
    const firstFull = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now: new Date(
        firstFullMonday.getFullYear(),
        firstFullMonday.getMonth(),
        firstFullMonday.getDate(),
        12,
      ),
    });
    expect(firstFull.week.learned.target).toBeGreaterThan(atStart.week.learned.target!);

    // Progress during the week must not change that week's target.
    const during = { words: { ...ledger.words }, updatedAt: "x" } satisfies LedgerDoc;
    const duringForward = new Map(forward);
    const duringDeck = [...deckEntries];
    for (let i = 0; i < 50; i += 1) {
      const id = `m${i}`;
      duringDeck.push(deck(id, id, id));
      const t = midMonday.getTime() + i * 1000;
      during.words[id] = [t, t];
      duringForward.set(id, eligible(t));
    }
    const midWithProgress = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: duringDeck,
      ledger: during,
      forward: duringForward,
      reverse: new Map(),
      now: new Date(midMonday.getFullYear(), midMonday.getMonth(), midMonday.getDate() + 3, 12),
    });
    expect(midWithProgress.week.learned.target).toBe(mid.week.learned.target);
    expect(midWithProgress.week.learned.done).toBe(50);
  });

  it("uses a flat weekly target with no carry-over", () => {
    const goal: Goal = {
      kind: "weekly",
      target: 20,
      startDay: "2026-02-04", // Wednesday
      updatedAt: "2026-02-04T00:00:00.000Z",
    };
    const now = new Date(2026, 1, 18, 12); // two weeks later (Wed)
    const report = buildPlanReport({
      goal,
      pairWords: [],
      deckEntries: [],
      ledger: undefined,
      forward: new Map(),
      reverse: new Map(),
      now,
    });
    expect(report.week.added.target).toBe(20);
    expect(report.week.learned.target).toBe(20);
    expect(report.overall.expectedSoFar).toBe(20 * weeksThrough("2026-02-04", now));
    expect(weeksThrough("2026-02-04", now)).toBe(3);
  });
});
