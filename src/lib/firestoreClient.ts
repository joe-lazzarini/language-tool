import { firebaseConfigFrom, type FirebaseWebConfig } from "./firebaseConfig";

type FirestoreModule = typeof import("firebase/firestore");
type FirebaseApp = import("firebase/app").FirebaseApp;

export type FirestoreContext = {
  app: FirebaseApp;
  db: import("firebase/firestore").Firestore;
  firestore: FirestoreModule;
};

/**
 * One Firestore instance per app, with persistent multi-tab cache when the
 * browser allows it. After ~30 minutes offline the SDK's resume token expires
 * and the next listen re-reads active documents (still a handful of pack docs,
 * not one read per word).
 */
export async function openFirestore(config: FirebaseWebConfig): Promise<FirestoreContext> {
  const [{ getApp, getApps, initializeApp }, firestore] = await Promise.all([
    import("firebase/app"),
    import("firebase/firestore"),
  ]);
  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  const db = openDb(app, firestore);
  return { app, db, firestore };
}

export async function openFirestoreFromEnv(): Promise<FirestoreContext | null> {
  const config = firebaseConfigFrom(import.meta.env);
  if (!config) return null;
  return openFirestore(config);
}

function openDb(app: FirebaseApp, firestore: FirestoreModule) {
  try {
    return firestore.initializeFirestore(app, {
      localCache: firestore.persistentLocalCache({
        tabManager: firestore.persistentMultipleTabManager(),
      }),
    });
  } catch {
    // Already initialized (e.g. accuracy loaded first) or persistence unavailable.
    return firestore.getFirestore(app);
  }
}
