import type { Form, LangCode, LangPair } from "../types";
import type { CustomWord } from "../lib/customWords";
import type { Entry } from "../types";

export type BulkMode = "list" | "passage";

export type BulkToken = {
  /** Surface form as it appeared after light cleanup. */
  text: string;
  /**
   * True when the token was capitalized and not sentence-initial.
   * Used for the non-German proper-noun heuristic.
   */
  midSentenceCapital?: boolean;
};

export type BulkItemStatus =
  | "ready"
  | "check"
  | "needs-translation"
  | "unrecognized"
  | "failed"
  | "skipped";

export type BulkItem = {
  /** Stable key for resume / UI (usually the lemma or first surface). */
  key: string;
  /** Distinct surface forms that collapsed to this lemma. */
  surfaces: string[];
  lemma: string;
  pos: string;
  forms: Partial<Record<LangCode, Form>>;
  status: BulkItemStatus;
  reason?: string;
};

export type BulkLimits = {
  /** Characters kept after the 100_000 cap. */
  textKept: number;
  /** Characters dropped by the character cap. */
  textTruncated: number;
  /** Unknown tokens kept after the 3000 cap. */
  unknownKept: number;
  /** Unknown tokens dropped by the per-run cap. */
  unknownTruncated: number;
};

export type BulkPreview = {
  mode: BulkMode;
  guessedMode: BulkMode;
  tokens: BulkToken[];
  /** Tokens already in the pair deck / My words (normalizeAnswer). */
  knownCount: number;
  /** Unique unknown surfaces before the 3000 cap. */
  unknownCount: number;
  limits: BulkLimits;
};

export type BulkProgress = {
  done: number;
  total: number;
  item?: BulkItem;
};

export type BulkRunInput = {
  text: string;
  mode: BulkMode;
  source: LangCode;
  /** Language pair (source + target). Order does not matter for known-set. */
  pair: LangPair;
  deck: Entry[];
  myWords: CustomWord[];
  signal?: AbortSignal;
  onProgress?: (progress: BulkProgress) => void;
  /** Previously finished items; their keys are skipped. */
  resume?: BulkItem[];
  /** Injected for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
};

export type BulkRunResult = {
  items: BulkItem[];
  /** True when MyMemory returned HTTP/body 429 and was stopped for this run. */
  memoryExhausted: boolean;
};
