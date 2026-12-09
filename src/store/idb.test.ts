import assert from "node:assert/strict";
import { test } from "node:test";
import { idbAvailable, idbDelete, idbGet, idbPut } from "./idb";

function createMockIndexedDB(opts?: { failOpen?: boolean; failTx?: boolean }) {
  const stores = new Map<string, Map<string, unknown>>();
  const factory = {
    open(_name: string, _version?: number) {
      const req: {
        result: unknown;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (opts?.failOpen) {
          req.onerror?.();
          return;
        }
        const db = {
          objectStoreNames: {
            contains: (name: string) => stores.has(name),
          },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          onversionchange: null as (() => void) | null,
          onclose: null as (() => void) | null,
          close: () => {},
          transaction: (storeName: string) => {
            const store = stores.get(storeName)!;
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: () => ({
                get: (key: string) => {
                  const r = {
                    result: undefined as unknown,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    if (opts?.failTx) {
                      r.onerror?.();
                      tx.onerror?.();
                      return;
                    }
                    r.result = store.get(key);
                    r.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return r;
                },
                put: (val: unknown, key: string) => {
                  const r = {
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    if (opts?.failTx) {
                      r.onerror?.();
                      tx.onerror?.();
                      return;
                    }
                    store.set(key, structuredClone(val));
                    r.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return r;
                },
                delete: (key: string) => {
                  const r = {
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    if (opts?.failTx) {
                      r.onerror?.();
                      tx.onerror?.();
                      return;
                    }
                    store.delete(key);
                    r.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return r;
                },
              }),
            };
            return tx;
          },
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { factory, stores };
}

function setGlobalIdb(val: unknown) {
  Object.defineProperty(globalThis, "indexedDB", {
    value: val,
    configurable: true,
    writable: true,
  });
}

test("gracefully falls back to no-op when indexedDB is unavailable", async () => {
  const prev = (globalThis as { indexedDB?: unknown }).indexedDB;
  setGlobalIdb(undefined);
  try {
    assert.equal(idbAvailable(), false);
    assert.equal(await idbGet("missing"), null);
    assert.equal(await idbPut("k", { a: 1 }), false);
    assert.equal(await idbDelete("k"), false);
  } finally {
    setGlobalIdb(prev);
  }
});

test("round-trips put, get, overwrite, and delete with mocked indexedDB", async () => {
  const prev = (globalThis as { indexedDB?: unknown }).indexedDB;
  const mock = createMockIndexedDB();
  setGlobalIdb(mock.factory);
  try {
    assert.equal(idbAvailable(), true);
    assert.equal(await idbGet("word-atlas:v2:open"), null);

    const payload = { version: 2, bookmarks: ["amber", "beacon"], count: 42 };
    assert.equal(await idbPut("word-atlas:v2:open", payload), true);
    assert.deepEqual(await idbGet("word-atlas:v2:open"), payload);

    assert.equal(await idbPut("word-atlas:v2:open", { ...payload, count: 99 }), true);
    assert.deepEqual(await idbGet("word-atlas:v2:open"), { ...payload, count: 99 });

    assert.equal(await idbDelete("word-atlas:v2:open"), true);
    assert.equal(await idbGet("word-atlas:v2:open"), null);
  } finally {
    setGlobalIdb(prev);
  }
});

test("degrades cleanly when indexedDB open or transaction fails", async () => {
  const prev = (globalThis as { indexedDB?: unknown }).indexedDB;
  setGlobalIdb(createMockIndexedDB({ failOpen: true }).factory);
  try {
    assert.equal(idbAvailable(), true);
    assert.equal(await idbPut("k", 1), false);
    assert.equal(await idbGet("k"), null);
    assert.equal(await idbDelete("k"), false);

    setGlobalIdb(createMockIndexedDB({ failTx: true }).factory);
    assert.equal(await idbPut("k", 1), false);
    assert.equal(await idbGet("k"), null);
    assert.equal(await idbDelete("k"), false);
  } finally {
    setGlobalIdb(prev);
  }
});
