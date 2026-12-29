// The home's snapshot in IndexedDB. Where the browser denies it (some private
// windows) the terminal still works; it just forgets.
import type { Entry } from "./vfs";

export interface Saved {
  cwd: string;
  entries: Entry[];
}
export interface Store {
  load(): Promise<Saved | undefined>;
  save(saved: Saved): Promise<void>;
  clear(): Promise<void>;
}

const NAME = "godmode-terminal";
const KEY = "home";

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function use<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  try {
    const opening = indexedDB.open(NAME, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(KEY);
    const db = await settle(opening);
    const tx = db.transaction(KEY, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const [result] = await Promise.all([
      settle(action(tx.objectStore(KEY))),
      done,
    ]);
    db.close();
    return result;
  } catch {
    return undefined;
  }
}

export const indexedDbStore: Store = {
  load: () => use<Saved | undefined>("readonly", (s) => s.get(KEY)),
  save: async (saved) => {
    await use("readwrite", (s) => s.put(saved, KEY));
  },
  clear: async () => {
    await use("readwrite", (s) => s.delete(KEY));
  },
};
