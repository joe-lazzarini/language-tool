import { useEffect, useMemo, useRef, useState } from "react";
import {
  guessBulkMode,
  previewBulkInput,
  runBulkImport,
  type BulkItem,
  type BulkPreview,
} from "../bulk";
import {
  clearBulkDraft,
  defaultEditForItem,
  emptyBulkDraft,
  isQuotaExceededError,
  mergeEditsForItems,
  readBulkDraft,
  StorageQuotaError,
  withLemmaAnswers,
  withTranslationAnswers,
  writeBulkDraft,
  type BulkImportDraft,
  type BulkRowEdit,
} from "../lib/bulkDraft";
import { expandAcceptedAnswers } from "../lib/forms";
import {
  commitBulkSelection,
  groupItemsByStatus,
  REVIEW_PAGE_SIZE,
  rowIsComplete,
  rowIsSelectable,
  selectedCount,
  STATUS_LABELS,
  STATUS_ORDER,
} from "../lib/bulkCommit";
import { createCustomWord, type CustomWord } from "../lib/customWords";
import {
  canonicalPair,
  languageByCode,
  languageName,
  languageOptionLabel,
  pairNames,
  type LangCode,
  type LangPair,
} from "../lib/languages";
import type { Entry } from "../types";

function targetOf(pair: LangPair, source: LangCode): LangCode {
  return pair[0] === source ? pair[1] : pair[0];
}

function previewSummary(preview: BulkPreview): string {
  const found = preview.knownCount + preview.unknownCount;
  const parts = [
    `${found} word${found === 1 ? "" : "s"} found`,
    `${preview.knownCount} already in deck or My words`,
    `${preview.unknownCount} to look up`,
  ];
  const trunc: string[] = [];
  if (preview.limits.textTruncated > 0) {
    trunc.push(`text truncated by ${preview.limits.textTruncated.toLocaleString()} characters`);
  }
  if (preview.limits.unknownTruncated > 0) {
    trunc.push(`${preview.limits.unknownTruncated} unknown words beyond the per-run cap`);
  }
  return trunc.length > 0 ? `${parts.join(", ")}. (${trunc.join("; ")})` : `${parts.join(", ")}.`;
}

export function ImportWords({
  deck,
  from,
  to,
  customWords,
  onSaveWords,
  onCancel,
  onViewList,
  runImport = runBulkImport,
}: {
  deck: Entry[];
  from: LangCode;
  to: LangCode;
  customWords: CustomWord[];
  onSaveWords: (words: CustomWord[]) => Promise<void> | void;
  onCancel: () => void;
  onViewList?: () => void;
  runImport?: typeof runBulkImport;
}) {
  const pair = useMemo(() => canonicalPair(from, to) ?? (["en", "pl"] as LangPair), [from, to]);
  const pairLabel = pairNames(from, to);
  const fieldOrder: LangCode[] = from !== to ? [from, to] : [from];

  const [draft, setDraft] = useState<BulkImportDraft>(() => {
    const saved = readBulkDraft(pair);
    if (saved) return saved;
    return emptyBulkDraft(pair, fieldOrder[0]!);
  });
  const [modeTouched, setModeTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [groupPages, setGroupPages] = useState<Partial<Record<BulkItem["status"], number>>>({});
  const [skippedOpen, setSkippedOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const source = draft.source;
  const target = targetOf(pair, source);

  const preview = useMemo(() => {
    if (!draft.text.trim()) return null;
    return previewBulkInput({
      text: draft.text,
      mode: draft.mode,
      source,
      pair,
      deck,
      myWords: customWords,
    });
  }, [draft.text, draft.mode, source, pair, deck, customWords]);

  useEffect(() => {
    if (modeTouched || !draft.text.trim()) return;
    const guessed = guessBulkMode(draft.text);
    if (guessed !== draft.mode) {
      setDraft((current) => ({ ...current, mode: guessed }));
    }
  }, [draft.text, draft.mode, modeTouched]);

  useEffect(() => {
    // Summary means the job finished — do not re-persist over clearBulkDraft.
    if (draft.phase === "running" || draft.phase === "summary") return;
    try {
      writeBulkDraft(draft);
    } catch (err) {
      if (err instanceof StorageQuotaError || isQuotaExceededError(err)) {
        setError(err instanceof Error ? err.message : "This browser is out of storage space.");
      }
    }
  }, [draft]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function patchDraft(patch: Partial<BulkImportDraft>) {
    setDraft((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }));
  }

  function setEdit(key: string, patch: Partial<BulkRowEdit>) {
    setDraft((current) => {
      const prev = current.edits[key] ?? defaultEditForItem(
        current.items.find((item) => item.key === key)!,
        current.source,
        targetOf(current.pair, current.source),
      );
      const nextEdit = { ...prev, ...patch };
      if (
        "lemma" in patch ||
        "translation" in patch ||
        "lemmaAnswers" in patch ||
        "translationAnswers" in patch
      ) {
        const item = current.items.find((row) => row.key === key);
        if (item && nextEdit.selected && !rowIsSelectable(item, nextEdit)) {
          nextEdit.selected = false;
        }
      }
      return {
        ...current,
        edits: { ...current.edits, [key]: nextEdit },
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async function startLookup(resumeItems?: BulkItem[]) {
    setError(null);
    if (!draft.text.trim()) {
      setError("Paste a word list or a short passage first.");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    patchDraft({
      phase: "running",
      progress: { done: 0, total: preview?.unknownCount ?? 0 },
      summary: null,
      memoryExhausted: false,
    });

    try {
      const result = await runImport({
        text: draftRef.current.text,
        mode: draftRef.current.mode,
        source: draftRef.current.source,
        pair,
        deck,
        myWords: customWords,
        signal: controller.signal,
        resume: resumeItems,
        onProgress: (progress) => {
          setDraft((current) => ({
            ...current,
            progress: { done: progress.done, total: progress.total },
            updatedAt: new Date().toISOString(),
          }));
        },
      });

      const previous = draftRef.current.edits;
      const edits = mergeEditsForItems(result.items, draftRef.current.source, target, previous);
      setDraft((current) => ({
        ...current,
        items: result.items,
        edits,
        memoryExhausted: result.memoryExhausted,
        phase: "review",
        progress: null,
        updatedAt: new Date().toISOString(),
      }));
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setDraft((current) => ({
          ...current,
          phase: current.items.length > 0 ? "review" : "input",
          progress: null,
          updatedAt: new Date().toISOString(),
        }));
        return;
      }
      setError("Lookup failed. Try again, or enter translations by hand.");
      setDraft((current) => ({
        ...current,
        phase: current.items.length > 0 ? "review" : "input",
        progress: null,
      }));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function cancelLookup() {
    abortRef.current?.abort();
  }

  async function retryFailed() {
    const failed = draft.items.filter((item) => item.status === "failed");
    if (failed.length === 0) return;
    const resume = draft.items.filter((item) => item.status !== "failed");
    // Re-run with finished items kept; failed surfaces go back through the engine via text.
    const failedText = failed.flatMap((item) => item.surfaces).join("\n");
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setError(null);
    patchDraft({
      phase: "running",
      progress: { done: 0, total: failed.length },
      text: failedText || draft.text,
    });
    try {
      const result = await runImport({
        text: failedText || draftRef.current.text,
        mode: "list",
        source: draftRef.current.source,
        pair,
        deck,
        myWords: customWords,
        signal: controller.signal,
        resume,
        onProgress: (progress) => {
          setDraft((current) => ({
            ...current,
            progress: { done: progress.done, total: progress.total },
          }));
        },
      });
      const merged = new Map<string, BulkItem>();
      for (const item of resume) merged.set(item.key, item);
      for (const item of result.items) merged.set(item.key, item);
      const items = [...merged.values()];
      const edits = mergeEditsForItems(items, draftRef.current.source, target, draftRef.current.edits);
      setDraft((current) => ({
        ...current,
        items,
        edits,
        memoryExhausted: current.memoryExhausted || result.memoryExhausted,
        phase: "review",
        progress: null,
        text: draft.text,
      }));
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setError("Retry failed. You can fill translations by hand.");
      }
      patchDraft({ phase: "review", progress: null });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  async function addSelected() {
    setError(null);
    setSaving(true);
    try {
      const result = commitBulkSelection({
        items: draft.items,
        edits: draft.edits,
        source,
        pair,
        customWords,
      });
      if (result.words.length > 0) {
        await onSaveWords(result.words);
      }
      try {
        clearBulkDraft(pair);
      } catch {
        /* ignore clear failures after a successful save */
      }
      setDraft((current) => ({
        ...current,
        phase: "summary",
        summary: {
          added: result.added,
          duplicates: result.duplicates,
          incomplete: result.incomplete,
        },
        items: [],
        edits: {},
        text: "",
      }));
    } catch (err) {
      if (err instanceof StorageQuotaError || isQuotaExceededError(err)) {
        setError(
          err instanceof StorageQuotaError
            ? err.message
            : "This browser is out of storage space. Free some space or remove old words, then try again.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Couldn't save those words.");
      }
    } finally {
      setSaving(false);
    }
  }

  function selectAllInGroup(status: BulkItem["status"], checked: boolean) {
    const groups = groupItemsByStatus(draft.items);
    setDraft((current) => {
      const edits = { ...current.edits };
      for (const item of groups[status]) {
        const prev = edits[item.key] ?? defaultEditForItem(item, source, target);
        if (checked && !rowIsSelectable(item, prev)) continue;
        edits[item.key] = { ...prev, selected: checked };
      }
      return { ...current, edits };
    });
  }

  const groups = useMemo(() => groupItemsByStatus(draft.items), [draft.items]);
  const selected = selectedCount(draft.items, draft.edits);
  const progressPct =
    draft.progress && draft.progress.total > 0
      ? Math.min(100, Math.round((draft.progress.done / draft.progress.total) * 100))
      : 0;

  if (draft.phase === "summary" && draft.summary) {
    return (
      <div className="stack">
        <header className="hero compact">
          <p className="eyebrow">Import</p>
          <h1>Words added</h1>
          <p className="lede">
            Saved to My words for {pairLabel}. They show up in study, quiz, and Your words.
          </p>
        </header>
        <section className="panel">
          <p className="banner ok" role="status">
            Added {draft.summary.added} word{draft.summary.added === 1 ? "" : "s"}
            {draft.summary.duplicates
              ? ` · skipped ${draft.summary.duplicates} already in My words`
              : ""}
            {draft.summary.incomplete ? ` · skipped ${draft.summary.incomplete} incomplete` : ""}.
          </p>
          <div className="actions">
            {onViewList ? (
              <button type="button" className="primary" onClick={onViewList}>
                Your words
              </button>
            ) : null}
            <button
              type="button"
              className="mine-add"
              onClick={() => {
                setDraft(emptyBulkDraft(pair, source));
                setModeTouched(false);
                setError(null);
              }}
            >
              Import more
            </button>
            <button type="button" className="secondary" onClick={onCancel}>
              Home
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="stack">
      <header className="hero compact">
        <p className="eyebrow">{pairLabel}</p>
        <h1>Import words</h1>
        <p className="lede">
          Paste a list or a short passage in one of the pair languages. Review the lookup results,
          then add the ones you want to My words.
        </p>
      </header>

      {(draft.phase === "input" || draft.phase === "running") && (
        <section className="panel">
          <div className="field">
            <label className="label" htmlFor="import-source">
              Source language
            </label>
            <select
              id="import-source"
              className="textin"
              value={source}
              disabled={draft.phase === "running"}
              onChange={(event) => {
                const next = event.target.value as LangCode;
                if (fieldOrder.includes(next)) patchDraft({ source: next });
              }}
            >
              {fieldOrder.map((code) => (
                <option key={code} value={code}>
                  {languageOptionLabel(languageByCode(code))}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="label">Input type</span>
            <div className="segment" role="group" aria-label="Input type">
              <button
                type="button"
                className={draft.mode === "list" ? "on" : undefined}
                disabled={draft.phase === "running"}
                onClick={() => {
                  setModeTouched(true);
                  patchDraft({ mode: "list" });
                }}
              >
                List
              </button>
              <button
                type="button"
                className={draft.mode === "passage" ? "on" : undefined}
                disabled={draft.phase === "running"}
                onClick={() => {
                  setModeTouched(true);
                  patchDraft({ mode: "passage" });
                }}
              >
                Passage
              </button>
            </div>
            {preview && preview.guessedMode !== draft.mode ? (
              <p className="hint">Guessed {preview.guessedMode}; using your choice.</p>
            ) : null}
          </div>

          <div className="field">
            <label className="label" htmlFor="import-text">
              Words or passage
            </label>
            <textarea
              id="import-text"
              className="textin import-textarea"
              rows={10}
              value={draft.text}
              disabled={draft.phase === "running"}
              onChange={(event) => patchDraft({ text: event.target.value })}
              placeholder={`One word per line, or a short ${languageName(source)} passage`}
              lang={languageByCode(source).locale}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
          </div>

          {preview ? <p className="hint">{previewSummary(preview)}</p> : null}

          {draft.phase === "running" ? (
            <div className="import-progress" role="status" aria-live="polite">
              <div className="progress-label">
                Looking up… {draft.progress ? `${draft.progress.done} / ${draft.progress.total}` : ""}
              </div>
              <div className="progress" aria-hidden="true">
                <span style={{ width: `${progressPct}%` }} />
              </div>
              <button type="button" className="secondary" onClick={cancelLookup}>
                Cancel
              </button>
              <p className="hint">Cancel keeps finished results so you can review what already came back.</p>
            </div>
          ) : (
            <div className="actions">
              <button
                type="button"
                className="primary"
                disabled={!draft.text.trim()}
                onClick={() => void startLookup(draft.items.length ? draft.items : undefined)}
              >
                {draft.items.length ? "Look up again" : "Look up"}
              </button>
              {draft.items.length > 0 ? (
                <button type="button" className="secondary" onClick={() => patchDraft({ phase: "review" })}>
                  Back to review
                </button>
              ) : null}
              <button type="button" className="ghost" onClick={onCancel}>
                Cancel
              </button>
            </div>
          )}
        </section>
      )}

      {draft.phase === "review" && (
        <section className="panel import-review">
          {draft.memoryExhausted ? (
            <div className="banner" role="status">
              <p style={{ margin: 0 }}>
                MyMemory translation quota is exhausted for now. Ready and deck-backed rows still work.
                Fill missing translations by hand, or come back later and resume this draft (it is saved in
                this browser).
              </p>
            </div>
          ) : null}

          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={selected === 0 || saving}
              onClick={() => void addSelected()}
            >
              {saving ? "Saving…" : `Add ${selected} word${selected === 1 ? "" : "s"}`}
            </button>
            <button type="button" className="secondary" onClick={() => patchDraft({ phase: "input" })}>
              Edit paste
            </button>
            {groups.failed.length > 0 ? (
              <button type="button" className="secondary" onClick={() => void retryFailed()}>
                Retry failed ({groups.failed.length})
              </button>
            ) : null}
            <button type="button" className="ghost" onClick={onCancel}>
              Back
            </button>
          </div>

          {STATUS_ORDER.map((status) => {
            const rows = groups[status];
            if (rows.length === 0) return null;
            const collapsed = status === "skipped" && !skippedOpen;
            const page = groupPages[status] ?? 0;
            const pageCount = Math.max(1, Math.ceil(rows.length / REVIEW_PAGE_SIZE));
            const slice = rows.slice(page * REVIEW_PAGE_SIZE, (page + 1) * REVIEW_PAGE_SIZE);
            const selectable = rows.filter((item) => {
              const edit = draft.edits[item.key] ?? defaultEditForItem(item, source, target);
              return rowIsSelectable(item, edit);
            });
            const allSelected =
              selectable.length > 0 &&
              selectable.every((item) => draft.edits[item.key]?.selected);

            return (
              <div key={status} className="import-group">
                <div className="import-group-head">
                  <h2>
                    {STATUS_LABELS[status]}{" "}
                    <span className="hint">({rows.length})</span>
                  </h2>
                  {status === "skipped" ? (
                    <button
                      type="button"
                      className="ghost slim"
                      onClick={() => setSkippedOpen((open) => !open)}
                    >
                      {skippedOpen ? "Hide" : "Show"}
                    </button>
                  ) : selectable.length > 0 ? (
                    <label className="import-select-all">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={(event) => selectAllInGroup(status, event.target.checked)}
                      />
                      Select all
                    </label>
                  ) : null}
                </div>
                {!collapsed && (
                  <>
                    <ul className="import-rows">
                      {slice.map((item) => {
                        const edit = draft.edits[item.key] ?? defaultEditForItem(item, source, target);
                        const selectableRow = rowIsSelectable(item, edit);
                        return (
                          <li key={item.key} className="import-row">
                            <label className="import-check">
                              <input
                                type="checkbox"
                                checked={Boolean(edit.selected && selectableRow)}
                                disabled={!selectableRow}
                                onChange={(event) =>
                                  setEdit(item.key, { selected: event.target.checked })
                                }
                                aria-label={`Select ${edit.lemma || item.lemma}`}
                              />
                            </label>
                            <div className="import-fields">
                              <label className="field">
                                <span className="label">{languageName(source)}</span>
                                <input
                                  className="textin"
                                  value={edit.lemma}
                                  onChange={(event) => {
                                    const lemma = event.target.value;
                                    const answers = expandAcceptedAnswers([{ text: lemma }]);
                                    setEdit(
                                      item.key,
                                      withLemmaAnswers(
                                        { ...edit, lemma },
                                        answers.length > 0 ? answers : [{ text: lemma }],
                                      ),
                                    );
                                  }}
                                  disabled={status === "skipped"}
                                />
                              </label>
                              <div className="field">
                                <span className="label">{languageName(target)}</span>
                                <ul className="import-answers">
                                  {(edit.translationAnswers?.length
                                    ? edit.translationAnswers
                                    : [{ text: edit.translation }]
                                  ).map((row, index, rows) => (
                                    <li key={`${item.key}-tr-${index}`}>
                                      <input
                                        className="textin"
                                        aria-label={`${languageName(target)} answer ${index + 1} for ${edit.lemma || item.lemma}`}
                                        value={row.text}
                                        disabled={status === "skipped"}
                                        placeholder={
                                          (status === "needs-translation" || status === "unrecognized") &&
                                          index === 0
                                            ? "Add translation"
                                            : "Accepted answer"
                                        }
                                        onChange={(event) => {
                                          const typed = event.target.value;
                                          const split =
                                            /[/;,]/.test(typed) ? expandAcceptedAnswers([{ text: typed }]) : [];
                                          const replacement =
                                            split.length > 1 ? split : [{ ...row, text: typed }];
                                          const nextRows = [
                                            ...rows.slice(0, index),
                                            ...replacement,
                                            ...rows.slice(index + 1),
                                          ];
                                          const next = withTranslationAnswers(edit, nextRows);
                                          setEdit(item.key, {
                                            ...next,
                                            selected:
                                              edit.selected ||
                                              (item.status === "needs-translation" && rowIsComplete(next)),
                                          });
                                        }}
                                      />
                                    </li>
                                  ))}
                                </ul>
                                {status !== "skipped" ? (
                                  <button
                                    type="button"
                                    className="secondary slim"
                                    onClick={() =>
                                      setEdit(
                                        item.key,
                                        withTranslationAnswers(edit, [
                                          ...(edit.translationAnswers ?? [{ text: edit.translation }]),
                                          { text: "" },
                                        ]),
                                      )
                                    }
                                  >
                                    Add answer
                                  </button>
                                ) : null}
                              </div>
                              {item.reason ? <p className="hint">{item.reason}</p> : null}
                              {item.surfaces.length > 1 ? (
                                <p className="hint">From: {item.surfaces.join(", ")}</p>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    {pageCount > 1 ? (
                      <div className="import-pager actions">
                        <button
                          type="button"
                          className="secondary slim"
                          disabled={page <= 0}
                          onClick={() =>
                            setGroupPages((current) => ({ ...current, [status]: page - 1 }))
                          }
                        >
                          Previous
                        </button>
                        <span className="hint">
                          Page {page + 1} of {pageCount}
                        </span>
                        <button
                          type="button"
                          className="secondary slim"
                          disabled={page + 1 >= pageCount}
                          onClick={() =>
                            setGroupPages((current) => ({ ...current, [status]: page + 1 }))
                          }
                        >
                          Next
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            );
          })}

          {draft.items.length === 0 ? (
            <p className="hint">Nothing new to review. Everything was already in the deck or My words.</p>
          ) : null}
        </section>
      )}

      {error ? <p className="banner">{error}</p> : null}
    </div>
  );
}

/** Test helper: build a custom word the same way the review save path does. */
export function testCreateImportedWord(
  lemma: string,
  translation: string,
  source: LangCode,
  pair: LangPair,
  pos = "noun",
): CustomWord {
  const target = targetOf(pair, source);
  const targetAnswers = translation
    .split(/[/;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((text) => ({ text }));
  return createCustomWord({
    pos,
    pair,
    forms: {
      [source]: { text: lemma, accepted: [{ text: lemma }] },
      [target]: {
        text: targetAnswers.map((item) => item.text).join(" / ") || translation,
        accepted: targetAnswers.length > 0 ? targetAnswers : [{ text: translation }],
      },
    } as CustomWord["forms"],
  });
}
