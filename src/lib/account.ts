import { firebaseConfigFrom, isFirebaseConfigured, type FirebaseWebConfig } from "./firebaseConfig";
import { openFirestore } from "./firestoreClient";
import { parseStoredWord, toFirestoreWord, type CustomWord } from "./customWords";
import {
  DEFAULT_SHARD_COUNT,
  LEGACY_WORDS_COLLECTION,
  META_DOC_ID,
  WORD_PACKS_COLLECTION,
  affectedShardIds,
  groupIdsByShard,
  groupWordsByShard,
  isShardDocId,
  mergeWordMaps,
  metaDocPayload,
  packDocPayload,
  parseWordPack,
  parseWordPackMeta,
  removeWordsFromMap,
  shardDocId,
  unpackWordsFromPacks,
} from "./wordPacks";

export type Account = {
  uid: string;
  name: string | null;
  email: string | null;
};

type FirebaseApi = {
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  watchAuth: (onAccount: (account: Account | null) => void) => () => void;
  watchWords: (
    uid: string,
    onWords: (words: CustomWord[]) => void,
    onError: (message: string) => void,
  ) => () => void;
  writeWord: (uid: string, word: CustomWord) => Promise<void>;
  /** Group by shard and merge each affected pack once (LWW per word). */
  writeWords: (uid: string, words: CustomWord[]) => Promise<void>;
  removeWord: (uid: string, wordId: string) => Promise<void>;
  removeWords: (uid: string, wordIds: string[]) => Promise<void>;
};

let apiPromise: Promise<FirebaseApi | null> | null = null;

export { isFirebaseConfigured };
export { affectedShardIds, DEFAULT_SHARD_COUNT };

export function authErrorMessage(error: unknown): string {
  const code =
    typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "auth/popup-blocked") {
    return "The browser blocked the Google sign-in popup. Allow popups for this site and try again.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This site is not an authorized domain in Firebase Authentication yet.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Sign-in was cancelled.";
  }
  return "Google sign-in didn't finish. Try again.";
}

async function createApi(config: FirebaseWebConfig): Promise<FirebaseApi> {
  const [auth, { app, db, firestore }] = await Promise.all([
    import("firebase/auth"),
    openFirestore(config),
  ]);
  const authClient = auth.getAuth(app);
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const packsCollection = (uid: string) =>
    firestore.collection(db, "users", uid, WORD_PACKS_COLLECTION);
  const packRef = (uid: string, shardId: string) =>
    firestore.doc(db, "users", uid, WORD_PACKS_COLLECTION, shardId);
  const metaRef = (uid: string) => packRef(uid, META_DOC_ID);
  const legacyCollection = (uid: string) =>
    firestore.collection(db, "users", uid, LEGACY_WORDS_COLLECTION);

  async function readShardCount(uid: string): Promise<number> {
    const snap = await firestore.getDoc(metaRef(uid));
    if (!snap.exists()) return DEFAULT_SHARD_COUNT;
    const meta = parseWordPackMeta(snap.data());
    return meta?.shardCount ?? DEFAULT_SHARD_COUNT;
  }

  async function ensureMeta(uid: string, shardCount: number): Promise<void> {
    await firestore.setDoc(metaRef(uid), metaDocPayload(shardCount), { merge: true });
  }

  async function mergeIntoShard(
    uid: string,
    shardId: string,
    incoming: CustomWord[],
    removeIds: string[] = [],
  ): Promise<void> {
    if (incoming.length === 0 && removeIds.length === 0) return;
    const ref = packRef(uid, shardId);
    await firestore.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists() ? parseWordPack(snap.data())?.words ?? {} : {};
      let next = mergeWordMaps(current, Object.fromEntries(incoming.map((word) => [word.id, word])));
      if (removeIds.length > 0) next = removeWordsFromMap(next, removeIds);
      tx.set(ref, packDocPayload(next));
    });
  }

  async function writeWords(uid: string, words: CustomWord[]): Promise<void> {
    if (words.length === 0) return;
    const prepared = words.map(toFirestoreWord);
    const shardCount = await readShardCount(uid);
    await ensureMeta(uid, shardCount);
    const groups = groupWordsByShard(prepared, shardCount);
    for (const [shardId, shardWords] of groups) {
      await mergeIntoShard(uid, shardId, shardWords);
    }
  }

  async function removeWords(uid: string, wordIds: string[]): Promise<void> {
    const ids = [...new Set(wordIds.filter(Boolean))];
    if (ids.length === 0) return;
    const shardCount = await readShardCount(uid);
    const groups = groupIdsByShard(ids, shardCount);
    for (const [shardId, shardIds] of groups) {
      await mergeIntoShard(uid, shardId, [], shardIds);
    }
  }

  /**
   * Copy any leftover users/{uid}/words docs into packs (LWW), then delete them.
   * Idempotent and safe if two devices run it together. An old cached client that
   * still writes one-doc-per-word after this runs will leave a legacy doc until
   * the next page load / sign-in, when this check runs again (empty legacy costs
   * one query minimum read).
   */
  async function migrateLegacyWords(uid: string): Promise<void> {
    const snap = await firestore.getDocs(legacyCollection(uid));
    if (snap.empty) return;
    const words = snap.docs
      .map((item) => parseStoredWord(item.data()))
      .filter((item): item is CustomWord => item !== null);
    if (words.length > 0) await writeWords(uid, words);
    const refs = snap.docs.map((item) => item.ref);
    for (let i = 0; i < refs.length; i += 450) {
      const batch = firestore.writeBatch(db);
      for (const ref of refs.slice(i, i + 450)) batch.delete(ref);
      await batch.commit();
    }
  }

  return {
    signIn: async () => {
      await auth.signInWithPopup(authClient, provider);
    },
    signOut: () => auth.signOut(authClient),
    watchAuth: (onAccount) =>
      auth.onAuthStateChanged(authClient, (user) => {
        onAccount(
          user
            ? { uid: user.uid, name: user.displayName, email: user.email }
            : null,
        );
      }),
    watchWords: (uid, onWords, onError) => {
      let cancelled = false;
      let unsubPacks = () => {};

      void (async () => {
        try {
          await migrateLegacyWords(uid);
          if (cancelled) return;
          unsubPacks = firestore.onSnapshot(
            packsCollection(uid),
            (snap) => {
              const packs = snap.docs
                .filter((item) => isShardDocId(item.id))
                .map((item) => parseWordPack(item.data()));
              onWords(unpackWordsFromPacks(packs));
            },
            () => onError("Couldn't read words from your account. Showing this device's copy."),
          );
        } catch {
          if (!cancelled) {
            onError("Couldn't read words from your account. Showing this device's copy.");
          }
        }
      })();

      return () => {
        cancelled = true;
        unsubPacks();
      };
    },
    writeWord: (uid, word) => writeWords(uid, [word]),
    writeWords,
    removeWord: (uid, wordId) => removeWords(uid, [wordId]),
    removeWords,
  };
}

export function loadFirebase(): Promise<FirebaseApi | null> {
  const config = firebaseConfigFrom(import.meta.env);
  if (!config) return Promise.resolve(null);
  if (!apiPromise) {
    apiPromise = createApi(config).catch((error) => {
      apiPromise = null;
      throw error;
    });
  }
  return apiPromise;
}

/** Test helper: shard id for a word under the default pack layout. */
export function wordShardId(wordId: string, shardCount = DEFAULT_SHARD_COUNT): string {
  return shardDocId(wordId, shardCount);
}
