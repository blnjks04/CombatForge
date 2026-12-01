/**
 * Phase 4 GLB continuity: the last imported model FILE (raw bytes + name) is cached in IndexedDB
 * per browser (never in the project / localStorage) and restored on boot. Every function is a
 * no-op (resolving to null / false) where IndexedDB is missing (jsdom, private modes) or fails.
 */
const DB_NAME = 'combatforge3d.models';
const STORE = 'models';
const KEY = 'current';
const DB_VERSION = 1;

export interface CachedModelFile {
  fileName: string;
  buffer: ArrayBuffer;
  savedAt: number;
}

function idb(): IDBFactory | null {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB ? indexedDB : null;
  } catch {
    return null;
  }
}

export function isModelCacheAvailable(): boolean {
  return idb() !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  const f = idb();
  if (!f) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = f.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest | null): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(STORE, mode);
          const req = op(tx.objectStore(STORE));
          let value: T | null = null;
          if (req) req.onsuccess = () => void (value = (req.result as T) ?? null);
          tx.oncomplete = () => {
            db.close();
            resolve(mode === 'readonly' ? value : (true as unknown as T));
          };
          tx.onerror = tx.onabort = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      }),
  );
}

/** Stores the model file (replacing the previous one). Resolves true on success. */
export async function saveCachedModel(fileName: string, buffer: ArrayBuffer): Promise<boolean> {
  const entry: CachedModelFile = { fileName, buffer: buffer.slice(0), savedAt: Date.now() };
  return (await run<boolean>('readwrite', (s) => s.put(entry, KEY))) === true;
}

/** The cached model file, or null (none / unavailable / unreadable). */
export async function loadCachedModel(): Promise<CachedModelFile | null> {
  const v = await run<CachedModelFile>('readonly', (s) => s.get(KEY));
  if (!v || typeof v.fileName !== 'string' || !(v.buffer instanceof ArrayBuffer)) return null;
  return v;
}

/** Forgets the cached model (unload). */
export async function clearCachedModel(): Promise<boolean> {
  return (await run<boolean>('readwrite', (s) => s.delete(KEY))) === true;
}
