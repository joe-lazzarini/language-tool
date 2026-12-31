import { useMemo, useState } from "react";
import { LANG_CODES, languageName, pairNames, type LangCode } from "../lib/languages";
import type { CustomWord } from "../types";

export const WORD_LIST_PAGE_SIZE = 100;

function wordSearchBlob(word: CustomWord): string {
  const parts: string[] = [word.pos];
  for (const code of LANG_CODES) {
    const form = word.forms[code];
    if (!form) continue;
    parts.push(form.text);
    for (const row of form.accepted) {
      parts.push(row.text);
      if (row.context) parts.push(row.context);
    }
  }
  return parts.join(" ").toLocaleLowerCase();
}

export function WordList({
  words,
  from,
  to,
  onEdit,
  onDelete,
  onAdd,
  onImport,
  onQuizMyWords,
  onBack,
}: {
  words: CustomWord[];
  from: LangCode;
  to: LangCode;
  onEdit: (word: CustomWord) => void;
  onDelete: (id: string) => void;
  onAdd: () => void;
  onImport?: () => void;
  onQuizMyWords?: () => void;
  onBack: () => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const ordered = useMemo(
    () => [...words].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
    [words],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return ordered;
    return ordered.filter((word) => wordSearchBlob(word).includes(needle));
  }, [ordered, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / WORD_LIST_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * WORD_LIST_PAGE_SIZE, (safePage + 1) * WORD_LIST_PAGE_SIZE);
  const label = pairNames(from, to);

  function codesFor(word: CustomWord): LangCode[] {
    if (word.pair) return [word.pair[0], word.pair[1]];
    return LANG_CODES.filter((code) => word.forms[code]?.text.trim());
  }

  function primaryCode(word: CustomWord): LangCode | null {
    if (word.forms[from]?.text.trim()) return from;
    return codesFor(word).find((code) => word.forms[code]?.text.trim()) ?? null;
  }

  return (
    <div className="stack">
      <header className="hero compact">
        <p className="eyebrow">
          {label}
          {words.length ? ` · ${words.length} saved` : ""}
        </p>
        <h1>Your words</h1>
        <p className="lede">
          These cards join the full deck and My words for {label}. Swapping the direction keeps this list.
        </p>
      </header>
      <section className="panel">
        <div className="actions">
          {words.length > 0 && onQuizMyWords ? (
            <button type="button" className="primary" onClick={onQuizMyWords}>
              Quiz my words
            </button>
          ) : null}
          <button type="button" className="mine-add" onClick={onAdd}>
            Add a word
          </button>
          {onImport ? (
            <button type="button" className="mine-list" onClick={onImport}>
              Import words
            </button>
          ) : null}
          <button type="button" className="secondary" onClick={onBack}>
            Back
          </button>
        </div>
        {ordered.length === 0 ? (
          <p className="hint">No saved words for {label} yet. Add one and it will show up in study and quiz.</p>
        ) : (
          <>
            <div className="field">
              <label className="label" htmlFor="word-list-search">
                Search
              </label>
              <input
                id="word-list-search"
                className="textin"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(0);
                }}
                placeholder="Filter by word, translation, or part of speech"
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {filtered.length === 0 ? (
              <p className="hint">No words match “{query.trim()}”.</p>
            ) : (
              <>
                <p className="hint">
                  Showing {safePage * WORD_LIST_PAGE_SIZE + 1}–
                  {Math.min((safePage + 1) * WORD_LIST_PAGE_SIZE, filtered.length)} of {filtered.length}
                  {query.trim() ? ` matching “${query.trim()}”` : ""}.
                </p>
                <ul className="word-list">
                  {pageRows.map((word) => {
                    const primary = primaryCode(word);
                    const title = primary ? word.forms[primary]?.text || "—" : "—";
                    return (
                      <li key={word.id} className="word-row">
                        <div className="word-main">
                          <strong>{title}</strong>
                          <span className="pos">{word.pos}</span>
                        </div>
                        <p className="hint word-gloss">
                          {codesFor(word)
                            .filter((code) => code !== primary)
                            .map((code) => `${languageName(code)}: ${word.forms[code]?.text || "—"}`)
                            .join(" · ")}
                        </p>
                        <div className="row-actions">
                          <button type="button" className="secondary" onClick={() => onEdit(word)}>
                            Edit
                          </button>
                          {confirmId === word.id ? (
                            <>
                              <button
                                type="button"
                                className="primary"
                                onClick={() => {
                                  onDelete(word.id);
                                  setConfirmId(null);
                                }}
                              >
                                Delete
                              </button>
                              <button type="button" className="ghost" onClick={() => setConfirmId(null)}>
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button type="button" className="ghost" onClick={() => setConfirmId(word.id)}>
                              Delete
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {pageCount > 1 ? (
                  <div className="actions">
                    <button
                      type="button"
                      className="secondary slim"
                      disabled={safePage <= 0}
                      onClick={() => setPage(safePage - 1)}
                    >
                      Previous
                    </button>
                    <span className="hint">
                      Page {safePage + 1} of {pageCount}
                    </span>
                    <button
                      type="button"
                      className="secondary slim"
                      disabled={safePage + 1 >= pageCount}
                      onClick={() => setPage(safePage + 1)}
                    >
                      Next
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
