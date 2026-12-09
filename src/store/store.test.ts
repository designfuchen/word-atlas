import assert from "node:assert/strict";
import { test } from "node:test";
import type { CardState } from "./srs";
import { defaultSettings, emptyProgress, flush, REVLOG_MAX, sanitizeProgress, sanitizeSettings, store } from "./store";

const card: CardState = { due: 1, s: 2, d: 5, el: 0, sd: 1, ls: 0, reps: 1, lapses: 0, st: 2, seen: 1 };

test("keeps valid progress and drops malformed records", () => {
  const p = sanitizeProgress(
    {
      version: 2,
      cards: { ok: card, bad: { ...card, d: 99 }, worse: "x" },
      bookmarks: ["ok", 3],
      days: { "2026-10-25": { n: 1, r: 2, c: 1, t: 30 }, nope: { n: 1, r: 1, c: 1, t: 1 } },
      typing: [{ at: 1, mode: "word", items: 10, wpm: 40, accuracy: 98 }, { at: 1, mode: "hack", items: 1, wpm: 1, accuracy: 1 }],
    },
    "word-atlas-open",
  );
  assert.deepEqual(Object.keys(p.cards), ["ok"]);
  assert.deepEqual(p.bookmarks, ["ok"]);
  assert.deepEqual(Object.keys(p.days), ["2026-10-25"]);
  assert.equal(p.typing.length, 1);
});

test("rejects other versions and unknown settings", () => {
  assert.deepEqual(sanitizeProgress({ version: 1, cards: { ok: card } }, "x").cards, {});
  const s = sanitizeSettings({ accent: "fr", dailyNew: 1e9, theme: "dark", retention: 0.5 });
  assert.equal(s.accent, "uk");
  assert.equal(s.dailyNew, 10);
  assert.equal(s.theme, "dark");
  assert.equal(s.retention, 0.9);
});

const session = { id: "s1", started: 1, steps: [], index: 0, graded: {}, newIds: [], reviewIds: [] };

test("keeps a well-formed session", () => {
  const p = sanitizeProgress({ version: 2, session }, "x");
  assert.equal(p.session?.id, "s1");
});

test("drops a session missing newIds/reviewIds/started without losing other progress", () => {
  for (const key of ["newIds", "reviewIds", "started"] as const) {
    const { [key]: _drop, ...partial } = session;
    const p = sanitizeProgress({ version: 2, cards: { ok: card }, session: partial }, "word-atlas-open");
    assert.equal(p.session, null, `session with missing ${key} should be dropped`);
    assert.deepEqual(Object.keys(p.cards), ["ok"], "the rest of progress is kept");
  }
});

test("defaultSettings disables ambience by default to avoid eager first-click audio downloads", () => {
  assert.equal(defaultSettings.ambience, "off");
  assert.equal(sanitizeSettings({}).ambience, "off");
});

test("sanitizeProgress validates revlog entries, caps at 5000, and omits when empty", () => {
  const empty = sanitizeProgress({ version: 2, revlog: [] }, "x");
  assert.equal("revlog" in empty, false, "empty revlog should be omitted");

  const mixed = sanitizeProgress(
    {
      version: 2,
      revlog: [
        { id: "w1", g: 3, at: 1000 },
        { id: "bad-grade", g: 0, at: 1001 },
        { id: "bad-grade2", g: 5, at: 1002 },
        { id: "bad-time", g: 2, at: -1 },
        { id: 123, g: 3, at: 1003 },
        { id: "w2", g: 1, at: 2000 },
      ],
    },
    "x",
  );
  assert.deepEqual(mixed.revlog, [
    { id: "w1", g: 3, at: 1000 },
    { id: "w2", g: 1, at: 2000 },
  ]);

  const huge = Array.from({ length: REVLOG_MAX + 50 }, (_, i) => ({ id: `w${i}`, g: 3 as const, at: i + 1 }));
  const capped = sanitizeProgress({ version: 2, revlog: huge }, "x");
  assert.equal(capped.revlog?.length, REVLOG_MAX);
  assert.equal(capped.revlog?.[0].id, "w50");
  assert.equal(capped.revlog?.[REVLOG_MAX - 1].id, `w${REVLOG_MAX + 49}`);
});

function installMockIdb() {
  const kv = new Map<string, unknown>();
  const factory = {
    open() {
      const req = {
        result: null as unknown,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          onversionchange: null,
          onclose: null,
          close: () => {},
          transaction: () => {
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: () => ({
                get: (key: string) => {
                  const r = { result: undefined as unknown, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
                  queueMicrotask(() => {
                    r.result = kv.get(key);
                    r.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return r;
                },
                put: (val: unknown, key: string) => {
                  const r = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
                  queueMicrotask(() => {
                    kv.set(key, structuredClone(val));
                    r.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return r;
                },
                delete: (key: string) => {
                  const r = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
                  queueMicrotask(() => {
                    kv.delete(key);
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
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", { value: factory, configurable: true, writable: true });
  return kv;
}

const tick = () => new Promise((r) => setTimeout(r, 10));

test("mirrors progress to IndexedDB, survives localStorage QuotaExceededError, and hydrates newer IDB progress", async () => {
  const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const prevLs = (globalThis as { localStorage?: unknown }).localStorage;
  const prevWin = (globalThis as { window?: unknown }).window;

  const lsMap = new Map<string, string>();
  let quotaExceeded = false;
  (globalThis as unknown as { window: unknown }).window = { setTimeout: () => 0, clearTimeout: () => {} };
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (quotaExceeded) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      lsMap.set(k, v);
    },
    removeItem: (k: string) => void lsMap.delete(k),
  };

  const kv = installMockIdb();
  const ds = "word-atlas-idb-test";
  const key = `word-atlas:v2:${ds}`;

  try {
    store.useDataset(ds);
    await tick();

    // Simulate localStorage hitting QuotaExceededError
    quotaExceeded = true;
    store.progress((p) => ({
      ...p,
      cards: { w1: { ...card, seen: 5000, last: 6000 } },
      bookmarks: ["w1"],
      revlog: [{ id: "w1", g: 3, at: 6000 }],
    }));
    flush();
    await tick();

    assert.equal(lsMap.has(key), false, "localStorage write failed as simulated");
    assert.equal(store.get().saveError, false, "save succeeds gracefully via IndexedDB");
    assert.ok(kv.has(key), "progress mirrored to IndexedDB");

    // Reload dataset: localStorage has an older snapshot, IndexedDB has the newer one
    quotaExceeded = false;
    lsMap.set(key, JSON.stringify({ ...emptyProgress(ds), cards: { w0: { ...card, seen: 1000, last: 2000 } } }));
    store.useDataset(ds);
    assert.deepEqual(Object.keys(store.get().progress.cards), ["w0"], "instant synchronous paint from localStorage");
    await tick();
    assert.deepEqual(Object.keys(store.get().progress.cards), ["w1"], "hydrated newer progress from IndexedDB");
    assert.deepEqual(store.get().progress.bookmarks, ["w1"]);

    // If localStorage is newer than IndexedDB, hydration must NOT clobber it
    lsMap.set(key, JSON.stringify({ ...emptyProgress(ds), cards: { w2: { ...card, seen: 9000, last: 10000 } } }));
    store.useDataset(ds);
    await tick();
    assert.deepEqual(Object.keys(store.get().progress.cards), ["w2"], "newer localStorage survives IDB hydration");
  } finally {
    Object.defineProperty(globalThis, "indexedDB", { value: prevIdb, configurable: true, writable: true });
    (globalThis as unknown as { localStorage: unknown }).localStorage = prevLs;
    (globalThis as unknown as { window: unknown }).window = prevWin;
  }
});
