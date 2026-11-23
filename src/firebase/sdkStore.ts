// Cloud Firestore adapter (see sdk.ts for the rules these adapter files follow).

import type { FirebaseApp } from 'firebase/app';
import {
  collection, deleteDoc, doc, getDocs, getDocsFromCache, getFirestore, initializeFirestore, limit, orderBy,
  persistentLocalCache, persistentMultipleTabManager, query, serverTimestamp, setDoc,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { StorePort } from './port';

export function createStorePort(app: () => FirebaseApp): StorePort {
  let handle: Firestore | null = null;
  const db = (): Firestore => {
    if (handle) return handle;
    try {
      // Persistent cache: writes made offline are queued on this device and sent later, and the
      // History screen can read without a connection. Shared across tabs.
      handle = initializeFirestore(app(), {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
    } catch {
      // Already initialised for this app (hot reload): use that instance.
      handle = getFirestore(app());
    }
    return handle;
  };

  return {
    setProfile: (uid, profile) =>
      setDoc(doc(db(), 'users', uid), { anonymous: profile.anonymous, updatedAt: serverTimestamp() }),

    setSummary: (uid, id, data) => setDoc(doc(db(), 'users', uid, 'sessions', id), data),

    async listSummaries(uid, max, source) {
      const sessions = query(collection(db(), 'users', uid, 'sessions'), orderBy('startedAt', 'desc'), limit(max));
      const snapshot = source === 'cache' ? await getDocsFromCache(sessions) : await getDocs(sessions);
      return snapshot.docs.map((entry) => ({ id: entry.id, data: entry.data() }));
    },

    deleteSummary: (uid, id) => deleteDoc(doc(db(), 'users', uid, 'sessions', id)),
  };
}
