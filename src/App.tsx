import { FormEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { AccountBar } from "./components/AccountBar";
import { AddWord } from "./components/AddWord";
import { AnswerReveal } from "./components/AnswerReveal";
import { formatWeekGoalLine } from "./components/GoalPanel";
import { ImportWords } from "./components/ImportWords";
import { Progress } from "./components/Progress";
import { SpecialKeys } from "./components/SpecialKeys";
import { WordList } from "./components/WordList";
import { customWordsForPair, withCustomEntries, toEntry, type CustomWord } from "./lib/customWords";
import {
  acceptedFor,
  entriesForPair,
  expectedFor,
  formText,
  promptFor,
  RANGES,
  revealAnswers,
  sessionKicker,
  wordsForRange,
} from "./lib/deck";
import { assembleEntries, hasLangPack, loadCatalog, loadLangPack, peekLangPack } from "./lib/loadDeck";
import { useCustomWords } from "./lib/useCustomWords";
import {
  answerPlaceholder,
  isLangCode,
  LANG_CODES,
  languageByCode,
  languageName,
  languageOptionLabel,
  LANGUAGES,
  otherLanguage,
  pairHint,
  pairLabel,
  pairNames,
  SPECIAL_LETTERS,
} from "./lib/languages";
import {
  otherPairsWithWords,
  practiceRanges,
  rangeChoiceLabel,
  startActionLabel,
  type OtherPairWords,
} from "./lib/practiceSetup";
import {
  combinePairStat,
  focusHint,
  isNoveltyBias,
  NOVELTY_BIAS_OPTIONS,
  noveltyBiasHint,
  recordAttempt,
  selectCards,
  weakCount,
} from "./accuracy/stats";
import { useAccuracy } from "./accuracy/useAccuracy";
import { isActiveGoal } from "./plan/goals";
import { buildPlanReport } from "./plan/report";
import { usePlan } from "./plan/usePlan";
import {
  advanceKeyId,
  applyAdvanceKey,
  isAdvanceKey,
  keyTargetKind,
  releaseAdvanceKey,
  type AdvanceKeyHold,
} from "./lib/advanceKey";
import { isComposingKeyEvent, shouldBlockGradeOrAdvance } from "./lib/ime";
import { isCorrectAnswer } from "./lib/match";
import { canAdvanceAfterReveal, mustConfirmRetype } from "./lib/retypeGate";
import { scoreSummary } from "./lib/sessionResults";
import { SentenceCard } from "./sentence/SentenceCard";
import { SentenceQuiz } from "./sentence/SentenceQuiz";
import { useSentenceStatus } from "./sentence/useSentenceStatus";
import type { CardResult, Catalog, Entry, Focus, LangCode, LangPack, Mode, NoveltyBias, Settings } from "./types";

const STORAGE_KEY = "slowka-settings-v2";
const LEGACY_STORAGE_KEY = "slowka-settings-v1";

const defaultSettings: Settings = {
  mode: "quiz",
  from: "en",
  to: "pl",
  range: "top100",
  size: 10,
  focus: "all",
  noveltyBias: "medium",
};

const NOVELTY_BIAS_LABELS: Record<NoveltyBias, string> = {
  off: "Off",
  light: "Light",
  medium: "Medium",
  strong: "Strong",
};

function migrateLegacy(raw: string): Partial<Settings> | null {
  try {
    const parsed = JSON.parse(raw) as Partial<Settings> & { direction?: string };
    if (parsed.from && parsed.to) return parsed;
    if (parsed.direction === "pl-en") return { ...parsed, from: "pl", to: "en" };
    if (parsed.direction === "en-pl") return { ...parsed, from: "en", to: "pl" };
    return parsed;
  } catch {
    return null;
  }
}

function loadSettings(): Settings {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    const parsed = current ? migrateLegacy(current) : legacy ? migrateLegacy(legacy) : null;
    if (!parsed) return defaultSettings;
    const from = parsed.from && isLangCode(parsed.from) ? parsed.from : defaultSettings.from;
    const to = parsed.to && isLangCode(parsed.to) ? parsed.to : defaultSettings.to;
    const range = parsed.range && RANGES.some((item) => item.id === parsed.range) ? parsed.range : defaultSettings.range;
    const focus: Focus = parsed.focus === "weak" ? "weak" : "all";
    const noveltyBias: NoveltyBias = isNoveltyBias(parsed.noveltyBias)
      ? parsed.noveltyBias
      : defaultSettings.noveltyBias;
    return {
      ...defaultSettings,
      ...parsed,
      from,
      to: to === from ? otherLanguage(from) : to,
      range,
      focus,
      noveltyBias,
    };
  } catch {
    return defaultSettings;
  }
}

function LanguagePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: LangCode;
  onChange: (code: LangCode) => void;
}) {
  const id = `lang-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="textin"
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          if (isLangCode(next)) onChange(next);
        }}
      >
        {LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {languageOptionLabel(lang)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Home({
  settings,
  setSettings,
  pairCount,
  pool,
  customCount,
  otherPairs,
  weakInBand,
  sentence,
  weekGoalLine,
  onStart,
  onAdd,
  onImport,
  onList,
  onProgress,
  onSentence,
}: {
  settings: Settings;
  setSettings: (next: Settings) => void;
  pairCount: number;
  pool: number;
  customCount: number;
  otherPairs: OtherPairWords[];
  weakInBand: number;
  sentence: {
    loading: boolean;
    error: string | null;
    known: number;
    ready: number;
    unlockHint: string;
  };
  weekGoalLine?: string | null;
  onStart: () => void;
  onAdd: () => void;
  onImport: () => void;
  onList: () => void;
  onProgress: () => void;
  onSentence: () => void;
}) {
  const sameLanguage = settings.from === settings.to;
  const mineEmpty = settings.range === "mine" && customCount === 0;
  const startLabel = startActionLabel(settings.mode, settings.range, customCount);

  function setFrom(from: LangCode) {
    const to = from === settings.to ? otherLanguage(from) : settings.to;
    setSettings({ ...settings, from, to });
  }

  function setTo(to: LangCode) {
    const from = to === settings.from ? otherLanguage(to) : settings.from;
    setSettings({ ...settings, from, to });
  }

  function swap() {
    // Urgent: pickers flip immediately. Derived deck/sentence work is deferred in App.
    setSettings({ ...settings, from: settings.to, to: settings.from });
  }

  function switchPair(pair: OtherPairWords["pair"]) {
    const [a, b] = pair;
    // Prefer keeping the current prompt language when it is on the target pair.
    if (settings.from === a || settings.from === b) {
      const to = settings.from === a ? b : a;
      setSettings({ ...settings, from: settings.from, to, range: "mine" });
      return;
    }
    if (settings.to === a || settings.to === b) {
      const from = settings.to === a ? b : a;
      setSettings({ ...settings, from, to: settings.to, range: "mine" });
      return;
    }
    setSettings({ ...settings, from: a, to: b, range: "mine" });
  }

  return (
    <div className="stack">
      <header className="hero">
        <p className="eyebrow">Any two languages</p>
        <h1>Słówka</h1>
        <p className="lede">
          Practice common lemmas in their dictionary form. Choose any prompt and answer language,
          type any accepted translation, and see each valid form with a short gloss.
        </p>
      </header>

      <section className="panel">
        <div className="tool-row words-tools">
          <button type="button" className="mine-add" onClick={onAdd}>
            Add a word
          </button>
          <button type="button" className="mine-list" onClick={onImport}>
            Import words
          </button>
          <button type="button" className="mine-list" onClick={onList}>
            Your words{customCount ? ` (${customCount})` : ""}
          </button>
          <button type="button" className="mine-list" onClick={onProgress}>
            Progress
          </button>
        </div>
        {weekGoalLine ? <p className="hint progress-week-line">{weekGoalLine}</p> : null}

        <SentenceCard
          from={settings.from}
          to={settings.to}
          loading={sentence.loading}
          error={sentence.error}
          known={sentence.known}
          ready={sentence.ready}
          unlockHint={sentence.unlockHint}
          onOpen={onSentence}
        />

        <div className="field">
          <span className="label">Mode</span>
          <div className="segment">
            {(
              [
                ["study", "Study"],
                ["quiz", "Quiz"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={settings.mode === value ? "on" : ""}
                onClick={() => setSettings({ ...settings, mode: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="hint">
            {settings.mode === "study"
              ? "Flip or type to check. No score — just practice."
              : "Type every answer. Your score is counted at the end."}
          </p>
        </div>

        <div className="field">
          <span className="label">Focus</span>
          <div className="segment">
            {(
              [
                ["all", "All"],
                ["weak", "Weak words"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={settings.focus === value ? "on" : ""}
                onClick={() => setSettings({ ...settings, focus: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="hint">{focusHint(settings.focus, weakInBand)}</p>
        </div>

        <div className="field">
          <span className="label">Newer words</span>
          <div className="segment" role="group" aria-label="Newer words bias">
            {NOVELTY_BIAS_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={settings.noveltyBias === value ? "on" : ""}
                onClick={() => setSettings({ ...settings, noveltyBias: value })}
              >
                {NOVELTY_BIAS_LABELS[value]}
              </button>
            ))}
          </div>
          <p className="hint">{noveltyBiasHint(settings.noveltyBias, settings.focus)}</p>
        </div>

        <div className="pair-grid">
          <LanguagePicker label="Prompt" value={settings.from} onChange={setFrom} />
          <div className="pair-swap">
            <button type="button" className="swap" onClick={swap} aria-label="Swap languages">
              ⇄
            </button>
          </div>
          <LanguagePicker label="Answer" value={settings.to} onChange={setTo} />
        </div>
        <p className="hint pair-hint">
          {pairLabel(settings.from, settings.to)} — {pairHint(settings.from, settings.to)} Saved in this browser.
          A new visit starts from English to Polish.
        </p>

        <div className="field">
          <span className="label">Which words</span>
          <div className="chips" role="group" aria-label="Practice from">
            {practiceRanges().map((range) => (
              <button
                key={range.id}
                type="button"
                className={[
                  "chip",
                  range.id === "mine" ? "chip-mine" : "",
                  settings.range === range.id ? "on" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-pressed={settings.range === range.id}
                onClick={() => setSettings({ ...settings, range: range.id })}
              >
                {rangeChoiceLabel(range.id, customCount)}
              </button>
            ))}
          </div>
          <p className="hint">
            Practice from {rangeChoiceLabel(settings.range, customCount)}
            {settings.range === "mine" ? ` for ${pairNames(settings.from, settings.to)}` : ""}.
          </p>
        </div>

        <div className="field">
          <span className="label">Cards this round</span>
          <div className="segment">
            {([10, 20, 50, "all"] as const).map((size) => (
              <button
                key={String(size)}
                type="button"
                className={settings.size === size ? "on" : ""}
                onClick={() => setSettings({ ...settings, size })}
              >
                {size === "all" ? "All" : size}
              </button>
            ))}
          </div>
          <p className="hint">
            {settings.range === "mine"
              ? pool === 0
                ? "You haven't added words for this pair yet."
                : `${pool} saved ${pool === 1 ? "word" : "words"} for ${pairLabel(settings.from, settings.to)}.`
              : `${pairCount} usable ${pairLabel(settings.from, settings.to)} cards; ${pool} in this band, shuffled each round.`}
            {customCount > 0 && settings.range !== "mine" && settings.range !== "all"
              ? " Your words for this pair are in All and in My words."
              : ""}
          </p>
        </div>

        {mineEmpty ? (
          <div className="mine-empty" role="status">
            <p className="mine-empty-title">No words for {pairNames(settings.from, settings.to)} yet</p>
            <p className="hint">
              Words you add are kept per language pair. Add one for this prompt and answer pair, or switch to a
              pair that already has saved words.
            </p>
            {otherPairs.length > 0 ? (
              <div className="field">
                <span className="label">Saved on other pairs</span>
                <div className="chips">
                  {otherPairs.map((item) => (
                    <button
                      key={`${item.pair[0]}-${item.pair[1]}`}
                      type="button"
                      className="chip"
                      onClick={() => switchPair(item.pair)}
                    >
                      {item.label} ({item.count})
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <button type="button" className="mine-add" onClick={onAdd}>
              Add a word
            </button>
          </div>
        ) : (
          <button type="button" className="primary" onClick={onStart} disabled={pool === 0 || sameLanguage}>
            {startLabel}
          </button>
        )}
      </section>
    </div>
  );
}

export function Session({
  words,
  mode,
  from,
  to,
  onExit,
  onGraded,
}: {
  words: Entry[];
  mode: Mode;
  from: LangCode;
  to: LangCode;
  onExit: () => void;
  onGraded?: (wordId: string, correct: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [input, setInput] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [showingBack, setShowingBack] = useState(false);
  const [correct, setCorrect] = useState<boolean | null>(null);
  const [retypeConfirmed, setRetypeConfirmed] = useState(false);
  const [retypeHint, setRetypeHint] = useState<string | null>(null);
  const [results, setResults] = useState<CardResult[]>([]);
  const [done, setDone] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const heldKeys = useRef(new Map<string, AdvanceKeyHold>());
  const nextRef = useRef<() => void>(() => {});
  const flipRef = useRef<() => void>(() => {});
  const composingRef = useRef(false);
  /** Mirrors results so Finish / Exit never read a stale closure array. */
  const resultsRef = useRef<CardResult[]>([]);
  const indexRef = useRef(0);

  const word = words[index];
  const total = words.length;
  const prompt = word ? promptFor(word, from) : "";
  const expected = word ? expectedFor(word, to) : "";
  const specials = SPECIAL_LETTERS[to] ?? [];
  const awaitingRetype = mustConfirmRetype(revealed, correct, retypeConfirmed);
  const canAdvance = canAdvanceAfterReveal(revealed, correct, retypeConfirmed);

  useEffect(() => {
    if (done) return;
    if (canAdvance) {
      inputRef.current?.blur();
      return;
    }
    inputRef.current?.focus();
  }, [index, done, canAdvance, awaitingRetype]);

  function commitResult(entry: Entry, ok: boolean, given: string) {
    const row: CardResult = { word: entry, correct: ok, given };
    resultsRef.current = [...resultsRef.current, row];
    setResults(resultsRef.current);
    onGraded?.(entry.id, ok);
  }

  function insertLetter(letter: string) {
    if (canAdvance) return;
    const field = inputRef.current;
    if (!field) {
      setInput((value) => value + letter);
      return;
    }
    const start = field.selectionStart ?? input.length;
    const end = field.selectionEnd ?? input.length;
    const next = input.slice(0, start) + letter + input.slice(end);
    setInput(next);
    requestAnimationFrame(() => {
      field.focus();
      const pos = start + letter.length;
      field.setSelectionRange(pos, pos);
    });
  }

  function beginMissRetype() {
    setRetypeConfirmed(false);
    setRetypeHint(null);
    setInput("");
  }

  function check(given = input) {
    if (!word || revealed || shouldBlockGradeOrAdvance(composingRef.current)) return;
    const ok = isCorrectAnswer(given, expected, acceptedFor(word, to), to);
    setCorrect(ok);
    setRevealed(true);
    setShowingBack(true);
    commitResult(word, ok, given.trim());
    if (!ok) beginMissRetype();
    else {
      setRetypeConfirmed(false);
      setRetypeHint(null);
    }
  }

  function reveal() {
    if (!word || revealed) return;
    // Quiz skip means "not known" — record as a miss. Study uses flip instead.
    setCorrect(false);
    setRevealed(true);
    setShowingBack(true);
    commitResult(word, false, input.trim());
    beginMissRetype();
  }

  function flipCard() {
    if (mode !== "study" || !word) return;
    // Flip to the back is the study reveal: show the answer, do not grade.
    // Flipping back keeps the reveal so Next stays available.
    setShowingBack((back) => !back);
    setRevealed(true);
  }

  function confirmRetype(given = input) {
    if (!word || !awaitingRetype || shouldBlockGradeOrAdvance(composingRef.current)) return;
    if (!given.trim()) return;
    const ok = isCorrectAnswer(given, expected, acceptedFor(word, to), to);
    if (!ok) {
      setRetypeHint("Not quite — type one of the answers above.");
      // Confirm was likely tapped; restore focus so the mobile keyboard stays up.
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    // Retype only unlocks advance; the miss already recorded stays a miss.
    setRetypeConfirmed(true);
    setRetypeHint(null);
  }

  function finish() {
    setResults(resultsRef.current);
    setDone(true);
  }

  function next() {
    if (!canAdvanceAfterReveal(revealed, correct, retypeConfirmed)) return;
    if (indexRef.current + 1 >= total) {
      finish();
      return;
    }
    indexRef.current += 1;
    setIndex(indexRef.current);
    setInput("");
    setRevealed(false);
    setShowingBack(false);
    setCorrect(null);
    setRetypeConfirmed(false);
    setRetypeHint(null);
  }

  function requestExit() {
    if (resultsRef.current.length > 0) {
      finish();
      return;
    }
    onExit();
  }

  nextRef.current = next;
  flipRef.current = flipCard;

  useEffect(() => {
    if (done) return;

    function onKeyDown(event: KeyboardEvent) {
      const composing = isComposingKeyEvent(event) || composingRef.current;
      const kind = keyTargetKind(event.target);
      // Study: Space / Enter flip when focus is not in a text field and the
      // card cannot yet advance. After a flip or a correct check, the same
      // keys keep the existing Next shortcut. Typing in the answer box is left alone.
      if (
        mode === "study" &&
        isAdvanceKey(event.key) &&
        !event.repeat &&
        !composing &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        kind !== "typing" &&
        kind !== "activation" &&
        !canAdvance
      ) {
        event.preventDefault();
        heldKeys.current.set(advanceKeyId(event.key), { preventRepeat: true });
        flipRef.current();
        return;
      }
      const result = applyAdvanceKey(heldKeys.current, {
        key: event.key,
        repeat: event.repeat,
        // Treat unconfirmed misses as not-yet-revealed for advance shortcuts,
        // so Space cannot skip the required retype.
        revealed: canAdvance,
        composing,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        typingTarget: kind === "typing",
        activationTarget: kind === "activation",
      });
      if (result.preventDefault) event.preventDefault();
      if (result.advance) nextRef.current();
    }

    function onKeyUp(event: KeyboardEvent) {
      releaseAdvanceKey(heldKeys.current, event.key);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canAdvance, done, mode]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (shouldBlockGradeOrAdvance(composingRef.current)) return;
    if (!revealed) {
      if (!input.trim()) return;
      check();
      return;
    }
    if (awaitingRetype) {
      confirmRetype();
      return;
    }
    next();
  }

  if (done) {
    const scored = resultsRef.current.length > 0 ? resultsRef.current : results;
    const { right, total: graded, missed } = scoreSummary(scored);
    return (
      <div className="stack">
        <header className="hero compact">
          <p className="eyebrow">{mode === "quiz" ? "Quiz complete" : "Study complete"}</p>
          <h1>{mode === "quiz" ? `${right} / ${graded}` : "Round finished"}</h1>
          <p className="lede">
            {mode === "quiz"
              ? right === graded
                ? "Every lemma matched. Nice work."
                : "Review the misses, then run another round."
              : missed.length > 0
                ? "Review the cards you missed, then start another set whenever you like."
                : "You walked through the cards. Start another set whenever you like."}
          </p>
        </header>
        {missed.length > 0 && (
          <section className="panel">
            <h2>Missed ({missed.length})</h2>
            <ul className="misses">
              {missed.map((item, missIndex) => (
                <li key={`${item.word.id}-${missIndex}`}>
                  <strong>{formText(item.word, to)}</strong>
                  <span>{formText(item.word, from)}</span>
                  {item.given ? <em>you: {item.given}</em> : <em>skipped</em>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <button type="button" className="primary" onClick={onExit}>
          Back to setup
        </button>
      </div>
    );
  }

  if (!word) return null;

  const flipButton =
    mode === "study" ? (
      <button
        type="button"
        className="secondary"
        onClick={flipCard}
        aria-pressed={showingBack}
        aria-label={showingBack ? "Showing translation. Flip to prompt" : "Showing prompt. Flip to translation"}
      >
        Flip
      </button>
    ) : null;

  return (
    <div className="stack session">
      <div className="topbar">
        <button type="button" className="ghost" onClick={requestExit}>
          Exit
        </button>
        <p className="progress-label">
          {index + 1} / {total}
          {mode === "quiz" && (
            <span>
              {" "}
              · {results.filter((item) => item.correct).length} correct
            </span>
          )}
        </p>
      </div>
      <div className="progress" aria-hidden="true">
        <span style={{ width: `${((index + (revealed ? 1 : 0)) / total) * 100}%` }} />
      </div>

      {mode === "study" ? (
        <div className="flip-scene">
          <article
            className={`card flip-card ${showingBack ? "is-flipped" : ""} ${
              revealed ? (correct === true ? "ok" : correct === false ? "bad" : "open") : ""
            }`}
            onClick={flipCard}
          >
            <div className="flip-inner">
              <div className="flip-face flip-front" aria-hidden={showingBack}>
                <p className="card-kicker">
                  {sessionKicker(from, to)}
                  <span className="pos">{word.custom ? "your word · " : ""}{word.pos}</span>
                </p>
                <p className="prompt" lang={languageByCode(from).locale}>
                  {prompt}
                </p>
              </div>
              <div className="flip-face flip-back" aria-hidden={!showingBack}>
                <p className="card-kicker">
                  {sessionKicker(from, to)}
                  <span className="pos">{word.custom ? "your word · " : ""}{word.pos}</span>
                </p>
                <div className="feedback" role={showingBack ? "status" : undefined}>
                  {correct === true && <p className="ok-text">Correct</p>}
                  {correct === false && <p className="bad-text">Incorrect</p>}
                  {correct === null && <p className="open-text">Answer</p>}
                  <AnswerReveal answers={revealAnswers(word, to)} />
                  <p className="also">{formText(word, from)}</p>
                </div>
              </div>
            </div>
          </article>
        </div>
      ) : (
        <article className={`card ${revealed ? (correct === true ? "ok" : correct === false ? "bad" : "open") : ""}`}>
          <p className="card-kicker">
            {sessionKicker(from, to)}
            <span className="pos">{word.custom ? "your word · " : ""}{word.pos}</span>
          </p>
          <p className="prompt" lang={languageByCode(from).locale}>
            {prompt}
          </p>
          {revealed && (
            <div className="feedback" role="status">
              {correct === true && <p className="ok-text">Correct</p>}
              {correct === false && <p className="bad-text">Incorrect</p>}
              {correct === null && <p className="open-text">Answer</p>}
              <AnswerReveal answers={revealAnswers(word, to)} />
              <p className="also">{formText(word, from)}</p>
            </div>
          )}
        </article>
      )}

      <form className="answer" onSubmit={onSubmit}>
        <label className="sr" htmlFor="answer">
          {awaitingRetype ? "Retype the correct answer" : "Your translation"}
        </label>
        <input
          id="answer"
          ref={inputRef}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            if (retypeHint) setRetypeHint(null);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            // CompositionEnd can fire before the Enter that committed the IME.
            requestAnimationFrame(() => {
              composingRef.current = false;
            });
          }}
          onKeyDown={(event) => {
            if (isComposingKeyEvent(event)) composingRef.current = true;
          }}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint={canAdvance ? "go" : "done"}
          lang={languageByCode(to).locale}
          placeholder={awaitingRetype ? "Type the correct answer" : answerPlaceholder(to)}
          disabled={canAdvance}
          aria-invalid={retypeHint ? true : undefined}
        />
        {languageByCode(to).answerHint && !canAdvance ? (
          <p className="hint">{languageByCode(to).answerHint}</p>
        ) : null}
        <SpecialKeys
          letters={!canAdvance ? specials : []}
          label={`${languageName(to)} letters`}
          onInsert={insertLetter}
        />
        <div className="actions">
          {!revealed ? (
            <>
              <button type="submit" className="primary" disabled={!input.trim()}>
                Check
              </button>
              {mode === "quiz" ? (
                <button type="button" className="secondary" onClick={reveal}>
                  Skip
                </button>
              ) : (
                flipButton
              )}
            </>
          ) : awaitingRetype ? (
            <div className="next-row">
              <button type="submit" className="primary" disabled={!input.trim()}>
                Confirm
              </button>
              {flipButton}
              <p className="hint retype-hint">Type the correct answer to continue</p>
              {retypeHint ? (
                <p className="bad-text retype-feedback" role="status">
                  {retypeHint}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="next-row">
              <button type="submit" className="primary">
                {index + 1 >= total ? "Finish" : "Next"}
              </button>
              {flipButton}
              <p className="hint advance-hint">Press Enter or Space</p>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

type Screen = "home" | "add" | "import" | "list" | "progress" | "sentence";

function sentenceHash(): boolean {
  return typeof location !== "undefined" && location.hash === "#sentence";
}

export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [packs, setPacks] = useState<Partial<Record<LangCode, LangPack>>>({});
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [session, setSession] = useState<Entry[] | null>(null);
  const [screen, setScreen] = useState<Screen>(sentenceHash() ? "sentence" : "home");
  const [editing, setEditing] = useState<CustomWord | null>(null);
  const wordsApi = useCustomWords();
  const accuracy = useAccuracy(wordsApi.account?.uid ?? null);
  const plan = usePlan(wordsApi.account?.uid ?? null);

  // After remote accuracy/ledger merges, stamp learnedAt for rows that are
  // currently learned on the combined pair but still have learnedAt = -1.
  useEffect(() => {
    plan.reconcileAll(accuracy.read);
    // plan / accuracy.read are stable enough across a revision; re-run only on bumps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accuracy.revision, plan.revision]);

  useEffect(() => {
    function onHash() {
      if (sentenceHash()) {
        setScreen("sentence");
        return;
      }
      setScreen((current) => (current === "sentence" ? "home" : current));
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then((next) => {
        if (!cancelled) setCatalog(next);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    function mergePacks(rows: readonly (readonly [LangCode, LangPack])[]) {
      if (cancelled || rows.length === 0) return;
      setPacks((prev) => {
        let changed = false;
        const next: Partial<Record<LangCode, LangPack>> = prev;
        let copy: Partial<Record<LangCode, LangPack>> | null = null;
        for (const [code, pack] of rows) {
          if (prev[code] === pack) continue;
          if (!copy) {
            copy = { ...prev };
          }
          copy[code] = pack;
          changed = true;
        }
        return changed && copy ? copy : next;
      });
    }

    async function ensure(codes: readonly LangCode[]) {
      // Hydrate from the module cache synchronously when possible (swap reuse).
      const warm: [LangCode, LangPack][] = [];
      const missing: LangCode[] = [];
      for (const code of codes) {
        const peeked = peekLangPack(code);
        if (peeked) warm.push([code, peeked]);
        else if (!hasLangPack(code)) missing.push(code);
      }
      if (warm.length) mergePacks(warm);
      if (missing.length === 0) return;
      const rows = await Promise.all(missing.map(async (code) => [code, await loadLangPack(code)] as const));
      mergePacks(rows);
    }

    const pair: LangCode[] = [settings.from, settings.to];
    const rest = LANG_CODES.filter((code) => code !== settings.from && code !== settings.to);
    ensure(pair)
      .then(() => ensure(rest))
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [settings.from, settings.to]);

  function persistSettings(next: Settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / private-mode failures; in-memory settings still apply.
    }
  }

  function setSettings(next: Settings) {
    setSettingsState(next);
    // Do not block the swap paint on synchronous localStorage I/O.
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => persistSettings(next), { timeout: 500 });
    } else {
      window.setTimeout(() => persistSettings(next), 0);
    }
  }

  const entries = useMemo(() => (catalog ? assembleEntries(catalog, packs) : []), [catalog, packs]);
  const pairReady = Boolean(catalog && packs[settings.from] && packs[settings.to]);
  // Unordered pair key so EN↔PL swaps reuse the same custom/study entry arrays
  // (keeps entriesForPair WeakMap hits instead of rebuilding ~2k cards).
  const unorderedPairKey =
    settings.from <= settings.to ? `${settings.from}_${settings.to}` : `${settings.to}_${settings.from}`;
  const pairWords = useMemo(() => {
    const [a, b] = unorderedPairKey.split("_") as [typeof settings.from, typeof settings.to];
    return customWordsForPair(wordsApi.words, a, b);
  }, [wordsApi.words, unorderedPairKey]);
  const otherPairs = useMemo(
    () => otherPairsWithWords(wordsApi.words, settings.from, settings.to),
    [wordsApi.words, settings.from, settings.to],
  );
  const customEntries = useMemo(() => pairWords.map(toEntry), [pairWords]);
  const studyEntries = useMemo(
    () => (catalog ? withCustomEntries(entries, customEntries) : customEntries),
    [catalog, entries, customEntries],
  );
  // Pickers update on urgent settings; deck-derived counts may lag one frame.
  const deferredFrom = useDeferredValue(settings.from);
  const deferredTo = useDeferredValue(settings.to);
  const deferredRange = useDeferredValue(settings.range);
  /** All pair vocabulary for sentence quiz (deck + add-a-word), not the study band. */
  const sentenceEntries = useMemo(
    () => entriesForPair(studyEntries, settings.from, settings.to),
    [studyEntries, settings.from, settings.to],
  );
  const sentenceStatus = useSentenceStatus(
    settings.from,
    settings.to,
    accuracy.revision,
    accuracy.read,
    sentenceEntries,
  );
  const pairEntries = useMemo(() => {
    const source = deferredRange === "mine" ? customEntries : studyEntries;
    return entriesForPair(source, deferredFrom, deferredTo);
  }, [customEntries, studyEntries, deferredFrom, deferredTo, deferredRange]);
  const rangeBand = useMemo(
    () => wordsForRange(pairEntries, deferredRange),
    [pairEntries, deferredRange],
  );
  const pool = rangeBand.length;
  const weakInBand = useMemo(
    () => weakCount(rangeBand, accuracy.read(deferredFrom, deferredTo)),
    [rangeBand, accuracy.read, accuracy.revision, deferredFrom, deferredTo],
  );
  const deckPairEntries = useMemo(
    () => entriesForPair(entries, settings.from, settings.to),
    [entries, settings.from, settings.to],
  );
  const planGoalRaw = plan.readGoal(settings.from, settings.to);
  const planGoal = isActiveGoal(planGoalRaw) ? planGoalRaw : undefined;
  const planReport = useMemo(
    () =>
      buildPlanReport({
        goal: planGoalRaw,
        pairWords,
        deckEntries: deckPairEntries,
        ledger: plan.readLedger(settings.from, settings.to),
        forward: accuracy.read(settings.from, settings.to),
        reverse: accuracy.read(settings.to, settings.from),
        now: Date.now(),
      }),
    // accuracy/plan revision + pair identity drive refreshes without remounting Progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      planGoalRaw,
      pairWords,
      deckPairEntries,
      settings.from,
      settings.to,
      accuracy.revision,
      plan.revision,
    ],
  );
  const weekGoalLine = planGoal ? formatWeekGoalLine(planReport) : null;

  /** Reverse-direction stats only matter for All-focus novelty weighting. */
  function selectOptionsFor(next: Settings) {
    const noveltyBias = next.noveltyBias;
    if (next.focus === "weak" || noveltyBias === "off") {
      return { noveltyBias };
    }
    return {
      noveltyBias,
      reverseStats: accuracy.read(next.to, next.from),
    };
  }

  function start() {
    const band = wordsForRange(
      entriesForPair(
        settings.range === "mine" ? customEntries : studyEntries,
        settings.from,
        settings.to,
      ),
      settings.range,
    );
    const forward = accuracy.read(settings.from, settings.to);
    setSession(
      selectCards(band, forward, settings.focus, settings.size, Math.random, selectOptionsFor(settings)),
    );
  }

  /** Quiz only the user's words for the current pair (Weak focus still applies). */
  function quizMyWords(extra?: CustomWord) {
    const next: Settings = { ...settings, range: "mine", mode: "quiz" };
    setSettings(next);
    const customs = customWordsForPair(wordsApi.words, settings.from, settings.to).map(toEntry);
    if (extra && !customs.some((entry) => entry.id === extra.id)) customs.push(toEntry(extra));
    const usable = entriesForPair(customs, settings.from, settings.to);
    const band = wordsForRange(usable, "mine");
    if (band.length === 0) {
      setSession(null);
      setScreen("home");
      return;
    }
    const forward = accuracy.read(settings.from, settings.to);
    setSession(
      selectCards(band, forward, next.focus, next.size, Math.random, selectOptionsFor(next)),
    );
    setScreen("home");
  }

  function openSentence() {
    if (!sentenceHash()) location.hash = "sentence";
    setScreen("sentence");
  }

  function closeSentence() {
    if (sentenceHash()) history.pushState(null, "", `${location.pathname}${location.search}`);
    setScreen("home");
  }

  return (
    <div className="page">
      <div className="shell">
        {error && <p className="banner">{error}</p>}
        {accuracy.error && <p className="banner">{accuracy.error}</p>}
        {plan.error && <p className="banner">{plan.error}</p>}
        {!session && (
          <AccountBar
            configured={wordsApi.configured}
            account={wordsApi.account}
            ready={wordsApi.ready}
            status={wordsApi.status}
            error={wordsApi.error}
            signingIn={wordsApi.signingIn}
            onSignIn={() => void wordsApi.signIn()}
            onSignOut={() => void wordsApi.signOut()}
          />
        )}
        {!pairReady && !error && (screen === "home" || screen === "add" || screen === "import") && (
          <p className="lede">Loading the decks…</p>
        )}
        {pairReady && !session && screen === "home" && (
          <Home
            settings={settings}
            setSettings={setSettings}
            pairCount={pairEntries.length}
            pool={pool}
            customCount={pairWords.length}
            otherPairs={otherPairs}
            weakInBand={weakInBand}
            sentence={sentenceStatus}
            weekGoalLine={weekGoalLine}
            onStart={start}
            onSentence={openSentence}
            onAdd={() => {
              setEditing(null);
              setScreen("add");
            }}
            onImport={() => setScreen("import")}
            onList={() => setScreen("list")}
            onProgress={() => setScreen("progress")}
          />
        )}
        {!session && screen === "add" && !pairReady && !error && (
          <p className="lede">Loading dictionaries…</p>
        )}
        {!session && screen === "add" && pairReady && (
          <AddWord
            deck={entries}
            from={settings.from}
            to={settings.to}
            initial={editing}
            customWords={pairWords}
            onCancel={() => {
              setEditing(null);
              setScreen(editing ? "list" : "home");
            }}
            onSave={async (word) => {
              await wordsApi.saveWord(word);
              setEditing(null);
            }}
            onViewList={() => setScreen("list")}
            onQuizMyWords={(word) => quizMyWords(word)}
            onOpenExisting={(hit) => {
              if (hit.word) quizMyWords(hit.word);
            }}
          />
        )}
        {!session && screen === "import" && !pairReady && !error && (
          <p className="lede">Loading dictionaries…</p>
        )}
        {!session && screen === "import" && pairReady && (
          <ImportWords
            deck={entries}
            from={settings.from}
            to={settings.to}
            customWords={pairWords}
            onCancel={() => setScreen("home")}
            onViewList={() => setScreen("list")}
            onSaveWords={async (words) => {
              await wordsApi.saveWords(words);
            }}
          />
        )}
        {!session && screen === "list" && (
          <WordList
            words={pairWords}
            from={settings.from}
            to={settings.to}
            onAdd={() => {
              setEditing(null);
              setScreen("add");
            }}
            onImport={() => setScreen("import")}
            onEdit={(word) => {
              setEditing(word);
              setScreen("add");
            }}
            onDelete={(id) => void wordsApi.deleteWord(id)}
            onQuizMyWords={() => quizMyWords()}
            onBack={() => setScreen("home")}
          />
        )}
        {!session && screen === "progress" && (
          pairReady ? (
            <Progress
              key={`progress-${unorderedPairKey}`}
              entries={sentenceEntries}
              from={settings.from}
              to={settings.to}
              forward={accuracy.read(settings.from, settings.to)}
              reverse={accuracy.read(settings.to, settings.from)}
              planReport={planReport}
              goal={planGoal}
              onSetGoal={(input) => plan.setGoal(settings.from, settings.to, input)}
              onRemoveGoal={() => plan.removeGoal(settings.from, settings.to)}
              onPracticeWeak={() => {
                const next: Settings = { ...settings, focus: "weak", mode: "quiz", range: "all" };
                setSettings(next);
                const band = wordsForRange(
                  entriesForPair(studyEntries, settings.from, settings.to),
                  "all",
                );
                const forward = accuracy.read(settings.from, settings.to);
                setSession(
                  selectCards(band, forward, "weak", next.size, Math.random, selectOptionsFor(next)),
                );
                setScreen("home");
              }}
              onBack={() => setScreen("home")}
            />
          ) : (
            <p className="lede">Loading the decks…</p>
          )
        )}
        {!session && screen === "sentence" && (
          <SentenceQuiz
            from={settings.from}
            to={settings.to}
            studyEntries={sentenceEntries}
            revision={accuracy.revision}
            read={accuracy.read}
            onExit={closeSentence}
          />
        )}
        {session && (
          <Session
            words={session}
            mode={settings.mode}
            from={settings.from}
            to={settings.to}
            onExit={() => setSession(null)}
            onGraded={(wordId, correct) => {
              const from = settings.from;
              const to = settings.to;
              const now = Date.now();
              const forward = accuracy.read(from, to);
              const reverse = accuracy.read(to, from);
              const before = combinePairStat(forward.get(wordId), reverse.get(wordId));
              accuracy.record(from, to, wordId, correct);
              const afterForward = recordAttempt(forward.get(wordId), correct, now);
              const after = combinePairStat(afterForward, reverse.get(wordId));
              plan.observeAnswer(from, to, wordId, before, after, now);
            }}
          />
        )}
        <footer className="foot">
          <p>
            {catalog
              ? Object.values(catalog.meta.sources).map((source, index) => (
                  <span key={source.name}>
                    {index > 0 ? " · " : "Sources: "}
                    <a href={source.url}>{source.name}</a>
                  </span>
                ))
              : "Sources load with the deck."}{" "}
            Words you add are looked up in that deck, then English Wiktionary and{" "}
            <a href="https://mymemory.translated.net/">MyMemory</a>.
          </p>
        </footer>
      </div>
    </div>
  );
}
