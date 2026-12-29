// Keeps each recording's audio on the device that made it (IndexedDB), so playback and
// "try again" work even without cloud audio storage.

const DB = "recap";
const STORE = "audio";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const localAudio = {
  save: (id: string, blob: Blob) => tx("readwrite", (s) => s.put(blob, id)).catch(() => undefined),
  get: (id: string) => tx<Blob | undefined>("readonly", (s) => s.get(id)).catch(() => undefined),
  remove: (id: string) => tx("readwrite", (s) => s.delete(id)).catch(() => undefined),
};
