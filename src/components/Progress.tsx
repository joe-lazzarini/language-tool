import {
  formatAccuracyPercent,
  hardestWords,
  progressBarSegments,
  summarizePairProgress,
  type PairProgressCounts,
} from "../accuracy/progress";
import type { WordStat } from "../accuracy/stats";
import { pairNames, type LangCode } from "../lib/languages";
import type { GoalInput } from "../plan/goals";
import type { Goal, PlanReport } from "../plan/types";
import type { Entry } from "../types";
import { GoalPanel } from "./GoalPanel";

function CountTile({ label, value, tone }: { label: string; value: number; tone?: "known" | "learning" | "fresh" }) {
  return (
    <div className={`progress-tile${tone ? ` progress-tile-${tone}` : ""}`}>
      <p className="progress-tile-value">{value}</p>
      <p className="progress-tile-label">{label}</p>
    </div>
  );
}

function StackedBar({ counts }: { counts: PairProgressCounts }) {
  const segments = progressBarSegments(counts);
  const empty = counts.total === 0;
  return (
    <div
      className="progress-stack"
      role="img"
      aria-label={
        empty
          ? "No words in this pair deck"
          : `${counts.known} known, ${counts.learning} learning, ${counts.unpracticed} not yet practiced of ${counts.total}`
      }
    >
      {empty ? (
        <span className="progress-stack-empty" />
      ) : (
        <>
          <span className="progress-stack-known" style={{ width: `${segments.known}%` }} />
          <span className="progress-stack-learning" style={{ width: `${segments.learning}%` }} />
          <span className="progress-stack-fresh" style={{ width: `${segments.unpracticed}%` }} />
        </>
      )}
    </div>
  );
}

export function Progress({
  entries,
  from,
  to,
  forward,
  reverse,
  planReport,
  goal,
  onSetGoal,
  onRemoveGoal,
  onPracticeWeak,
  onBack,
}: {
  entries: Entry[];
  from: LangCode;
  to: LangCode;
  forward: ReadonlyMap<string, WordStat>;
  reverse: ReadonlyMap<string, WordStat>;
  planReport: PlanReport;
  goal: Goal | undefined;
  onSetGoal: (input: GoalInput) => Goal | null;
  onRemoveGoal: () => void;
  onPracticeWeak?: () => void;
  onBack: () => void;
}) {
  const label = pairNames(from, to);
  const counts = summarizePairProgress(entries, forward, reverse);
  const hardest = hardestWords(entries, forward, reverse, from, to);
  const practiced = counts.known + counts.learning;
  const emptyPractice = practiced === 0;

  return (
    <div className="stack">
      <header className="hero compact">
        <p className="eyebrow">{label}</p>
        <h1>Progress</h1>
        <p className="lede">
          How many words you know for this pair, which ones you are still learning, and where you miss most.
        </p>
      </header>

      <section className="panel">
        <GoalPanel goal={goal} report={planReport} onSetGoal={onSetGoal} onRemoveGoal={onRemoveGoal} />

        <div className="progress-summary">
          <div className="progress-tiles" role="group" aria-label="Word counts">
            <CountTile label="Known" value={counts.known} tone="known" />
            <CountTile label="Learning" value={counts.learning} tone="learning" />
            <CountTile label="Not yet" value={counts.unpracticed} tone="fresh" />
            <CountTile label="Total" value={counts.total} />
          </div>
          <StackedBar counts={counts} />
          <p className="hint progress-legend">
            <span className="progress-swatch progress-swatch-known" aria-hidden="true" /> Known
            <span className="progress-swatch progress-swatch-learning" aria-hidden="true" /> Learning
            <span className="progress-swatch progress-swatch-fresh" aria-hidden="true" /> Not yet practiced
          </p>
          <p className="hint">
            Known means the last two answers for this pair were correct (both directions combined).
          </p>
        </div>

        {emptyPractice ? (
          <div className="progress-empty" role="status">
            <p className="mine-empty-title">No practice yet</p>
            <p className="hint">
              Start a quiz or study round for {label}. Known status comes from your answers across both directions of
              this pair.
            </p>
          </div>
        ) : null}

        <div className="progress-hardest">
          <div className="progress-hardest-head">
            <h2>Hardest words</h2>
            {counts.weak > 0 && onPracticeWeak ? (
              <button type="button" className="secondary" onClick={onPracticeWeak}>
                Practice weak words ({counts.weak})
              </button>
            ) : null}
          </div>
          <p className="hint">
            Ranked by lowest accuracy on this pair (both directions combined). Needs at least 3 attempts so a single
            miss does not dominate.
          </p>
          {hardest.length === 0 ? (
            <p className="hint">
              {emptyPractice
                ? "Hardest words appear after you practice a few cards."
                : "Keep practicing — no word has enough attempts yet to rank here."}
            </p>
          ) : (
            <ul className="progress-hard-list">
              {hardest.map((row) => (
                <li key={row.id} className={row.weak ? "weak" : undefined}>
                  <div className="progress-hard-main">
                    <strong>{row.prompt}</strong>
                    <span>{row.answer}</span>
                    {row.custom ? <em className="pos">your word</em> : null}
                    {row.weak ? <em className="progress-weak-tag">weak</em> : null}
                  </div>
                  <p className="hint progress-hard-meta">
                    {formatAccuracyPercent(row.accuracy)} · {row.correct}/{row.attempts} correct
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="actions">
          <button type="button" className="secondary" onClick={onBack}>
            Back
          </button>
        </div>
      </section>
    </div>
  );
}
