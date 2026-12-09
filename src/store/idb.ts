/**
 * Minimal zero-dependency IndexedDB key-value helper with graceful no-op fallback
 * when `indexedDB` is unavailable (Node tests, Safari private mode, sandboxed iframes).
 */

const DB_NAME = "word-atlas-db";
const DB_VERSION = 1;
const STORE_NAME = "kv";

let dbPromise: Promise<IDBDatabase | null> | null = null;
let cachedFactory: IDBFactory | null = null;

function getFactory(): IDBFactory | null {
  try {
    const idb = typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
    if (idb && typeof idb.open === "function") return idb;
    return null;
  } catch {
    return null;
  }
}

export function idbAvailable(): boolean {
  return getFactory() !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  const factory = getFactory();
  if (!factory) {
    dbPromise = null;
    cachedFactory = null;
    return Promise.resolve(null);
  }
  if (dbPromise && cachedFactory === factory) return dbPromise;

  cachedFactory = factory;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (cachedFactory === factory) dbPromise = null;
        };
        db.onclose = () => {
          if (cachedFactory === factory) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (cachedFactory === factory) dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (cachedFactory === factory) dbPromise = null;
        resolve(null);
      };
    } catch {
      if (cachedFactory === factory) dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet<T = unknown>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result === undefined ? null : (req.result as T));
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
      tx.onerror = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
}

export async function idbPut(key: string, val: unknown): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const req = tx.objectStore(STORE_NAME).put(val, key);
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };
      tx.oncomplete = () => done(true);
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
      req.onerror = () => done(false);
    } catch {
      dbPromise = null;
      resolve(false);
    }
  });
}

export async function idbDelete(key: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const req = tx.objectStore(STORE_NAME).delete(key);
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };
      tx.oncomplete = () => done(true);
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
      req.onerror = () => done(false);
    } catch {
      dbPromise = null;
      resolve(false);
    }
  });
}
