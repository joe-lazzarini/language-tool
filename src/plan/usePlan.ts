import { useCallback, useEffect, useRef, useState } from "react";
import type { WordStat } from "../accuracy/stats";
import { createFlushQueue } from "../accuracy/schedule";
import type { LangCode } from "../lib/languages";
import { createGoal, parsePlanPairKey, planPairKey, tombstoneGoal, type GoalInput } from "./goals";
import { observeAnswer, putLedgerWord, reconcileLedgerDoc } from "./ledger";
import { loadRemotePlan, mergeRemotePlan, persistRemoteGoal, persistRemoteLedger } from "./remote";
import { readPlanStore, writePlanStore } from "./storage";
import type { Goal, LedgerDoc, PlanStore } from "./types";

const SAVE_WAIT_MS = 1000;

type FlushPayload =
  | { kind: "ledger"; from: LangCode; to: LangCode; doc: LedgerDoc }
  | { kind: "goal"; from: LangCode; to: LangCode; goal: Goal };

export function usePlan(uid: string | null) {
  const storeRef = useRef<PlanStore>(readPlanStore());
  const uidRef = useRef<string | null>(uid);
  uidRef.current = uid;
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<string | null>(null);

  const queueRef = useRef(
    createFlushQueue<FlushPayload>(async (_key, payload) => {
      const current = uidRef.current;
      if (!current) return;
      if (payload.kind === "ledger") {
        await persistRemoteLedger(current, payload.from, payload.to, payload.doc);
      } else {
        await persistRemoteGoal(current, payload.from, payload.to, payload.goal);
      }
    }, SAVE_WAIT_MS),
  );

  const bump = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  const fail = useCallback((message: string) => {
    if (errorRef.current === message) return;
    errorRef.current = message;
    setError(message);
  }, []);

  const persistLocal = useCallback(
    (next: PlanStore) => {
      storeRef.current = next;
      writePlanStore(next);
      bump();
    },
    [bump],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        void queueRef.current.flush().catch(() => {
          fail("Learning plan stays on this device until the next sign-in.");
        });
      }
    };
    const onPageHide = () => {
      void queueRef.current.flush().catch(() => {
        fail("Learning plan stays on this device until the next sign-in.");
      });
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      void queueRef.current.flush().catch(() => undefined);
    };
  }, [fail]);

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    void loadRemotePlan(uid)
      .then((remote) => {
        if (cancelled || uidRef.current !== uid) return;
        const merged = mergeRemotePlan(storeRef.current, remote);
        storeRef.current = merged;
        writePlanStore(merged);

        for (const [key, doc] of Object.entries(merged.ledgers)) {
          const remoteDoc = remote.ledgers[key];
          const [a, b] = key.split("-") as [LangCode, LangCode];
          if (JSON.stringify(doc.words) !== JSON.stringify(remoteDoc?.words ?? {})) {
            queueRef.current.schedule(`ledger:${key}`, {
              kind: "ledger",
              from: a,
              to: b,
              doc,
            });
          }
        }
        for (const [key, goal] of Object.entries(merged.goals)) {
          const remoteGoal = remote.goals[key];
          if (!remoteGoal || goal.updatedAt > remoteGoal.updatedAt) {
            const [a, b] = key.split("-") as [LangCode, LangCode];
            queueRef.current.schedule(`goal:${key}`, { kind: "goal", from: a, to: b, goal });
          }
        }
        bump();
      })
      .catch(() => {
        if (!cancelled) fail("Learning plan stays on this device until the next sign-in.");
      });
    return () => {
      cancelled = true;
    };
  }, [uid, bump, fail]);

  function readLedger(from: LangCode, to: LangCode): LedgerDoc | undefined {
    const key = planPairKey(from, to);
    if (!key) return undefined;
    return storeRef.current.ledgers[key];
  }

  function readGoal(from: LangCode, to: LangCode): Goal | undefined {
    const key = planPairKey(from, to);
    if (!key) return undefined;
    return storeRef.current.goals[key];
  }

  function observe(
    from: LangCode,
    to: LangCode,
    wordId: string,
    before: WordStat | undefined,
    after: WordStat | undefined,
    now = Date.now(),
  ) {
    if (!wordId || wordId.length > 80 || from === to) return;
    const key = planPairKey(from, to);
    if (!key) return;
    const current = storeRef.current.ledgers[key];
    const nextTuple = observeAnswer(current?.words[wordId], before, after, now);
    const updatedAt = new Date(now).toISOString();
    const doc = putLedgerWord(current, wordId, nextTuple, updatedAt);
    const next: PlanStore = {
      ...storeRef.current,
      ledgers: { ...storeRef.current.ledgers, [key]: doc },
    };
    persistLocal(next);
    if (uidRef.current) {
      queueRef.current.schedule(`ledger:${key}`, { kind: "ledger", from, to, doc });
    }
  }

  function reconcilePair(
    from: LangCode,
    to: LangCode,
    forward: ReadonlyMap<string, WordStat>,
    reverse: ReadonlyMap<string, WordStat>,
  ) {
    const key = planPairKey(from, to);
    if (!key) return;
    const current = storeRef.current.ledgers[key];
    if (!current) return;
    const doc = reconcileLedgerDoc(current, forward, reverse);
    if (!doc) return;
    persistLocal({
      ...storeRef.current,
      ledgers: { ...storeRef.current.ledgers, [key]: doc },
    });
    if (uidRef.current) {
      queueRef.current.schedule(`ledger:${key}`, { kind: "ledger", from, to, doc });
    }
  }

  /**
   * After remote accuracy or ledger merges, stamp learnedAt for rows that are
   * currently learned on the combined pair but still have learnedAt = -1.
   */
  function reconcileAll(read: (from: LangCode, to: LangCode) => ReadonlyMap<string, WordStat>) {
    for (const key of Object.keys(storeRef.current.ledgers)) {
      const pair = parsePlanPairKey(key);
      if (!pair) continue;
      reconcilePair(pair[0], pair[1], read(pair[0], pair[1]), read(pair[1], pair[0]));
    }
  }

  function setGoal(from: LangCode, to: LangCode, input: GoalInput) {
    const key = planPairKey(from, to);
    if (!key) return null;
    const goal = createGoal(input);
    if (!goal) return null;
    const next: PlanStore = {
      ...storeRef.current,
      goals: { ...storeRef.current.goals, [key]: goal },
    };
    persistLocal(next);
    if (uidRef.current) {
      queueRef.current.schedule(`goal:${key}`, { kind: "goal", from, to, goal });
    }
    return goal;
  }

  function removeGoal(from: LangCode, to: LangCode) {
    const key = planPairKey(from, to);
    if (!key) return;
    const previous = storeRef.current.goals[key];
    const goal = tombstoneGoal(previous);
    const next: PlanStore = {
      ...storeRef.current,
      goals: { ...storeRef.current.goals, [key]: goal },
    };
    persistLocal(next);
    if (uidRef.current) {
      queueRef.current.schedule(`goal:${key}`, { kind: "goal", from, to, goal });
    }
  }

  return {
    observeAnswer: observe,
    reconcilePair,
    reconcileAll,
    readLedger,
    readGoal,
    setGoal,
    removeGoal,
    revision,
    error,
  };
}
