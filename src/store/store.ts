import { useSyncExternalStore } from "react";
import type { Accent } from "../atlas/types";
import { idbAvailable, idbGet, idbPut } from "./idb";
import type { CardState, Grade } from "./srs";

export type QuizKind = "meaning" | "picture" | "listen" | "spell";
export type Step = { id: string; kind: "intro" } | { id: string; kind: QuizKind; retry?: boolean; options?: string[] };

export interface ActiveSession {
  id: string;
  started: number;
  steps: Step[];
  index: number;
  /** First-attempt grade per word; retries never change it. */
  graded: Record<string, Grade>;
  newIds: string[];
  reviewIds: string[];
  /** Answer shown but not yet continued; survives reload without double counting. */
  pending?: { correct: boolean; value: string };
  finished?: number;
}

export interface DayStat {
  n: number; // new words met
  r: number; // graded reviews (first attempts)
  c: number; // correct first attempts
  t: number; // active seconds
}

export interface TypingRound {
  at: number;
  mode: "word" | "sentence" | "dictation";
  items: number;
  wpm: number;
  accuracy: number;
}

export interface RevLogEntry {
  id: string;
  g: Grade;
  at: number;
}

export const REVLOG_MAX = 5000;

export interface Progress {
  version: 2;
  datasetId: string;
  cards: Record<string, CardState>;
  bookmarks: string[];
  /** Words explicitly marked "already known / mastered" by the learner. */
  known?: string[];
  days: Record<string, DayStat>;
  typing: TypingRound[];
  session: ActiveSession | null;
  /** Rolling list of recent mistakes, newest first. */
  mistakes: string[];
  /** Compact FSRS review log, capped at the latest 5,000 entries. */
  revlog?: RevLogEntry[];
}

export interface Settings {
  accent: Accent;
  autoplay: boolean;
  dailyNew: number;
  retention: number;
  theme: "system" | "light" | "dark";
  sfx: boolean;
  spell: boolean;
  startLevel: number;
  onboarded: boolean;
  dataset: "open" | "private";
  ambience: "off" | "stars" | "rain" | "sea" | "forest" | "fire" | "voyage" | "cafe";
  ambienceVolume: number;
  splash: boolean;
}

export const defaultSettings: Settings = {
  accent: "uk",
  autoplay: true,
  dailyNew: 10,
  retention: 0.9,
  theme: "dark",
  sfx: true,
  spell: true,
  startLevel: 0,
  onboarded: false,
  dataset: "open",
  ambience: "off",
  ambienceVolume: 0.45,
  splash: true,
};

export const emptyProgress = (datasetId: string): Progress => ({
  version: 2,
  datasetId,
  cards: {},
  bookmarks: [],
  days: {},
  typing: [],
  session: null,
  mistakes: [],
});

export const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const SETTINGS_KEY = "word-atlas:settings";
const progressKey = (id: string) => `word-atlas:v2:${id}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/* ---------- validation (backups and stored data are untrusted) ---------- */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, lo = -Infinity, hi = Infinity) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

function validCard(v: unknown): v is CardState {
  return (
    isObj(v) &&
    num(v.due, 0) &&
    num(v.s, 0) &&
    num(v.d, 0, 11) &&
    num(v.el, 0) &&
    num(v.sd, 0) &&
    num(v.ls, 0) &&
    num(v.reps, 0) &&
    num(v.lapses, 0) &&
    [0, 1, 2, 3].includes(v.st as number) &&
    (v.last === undefined || num(v.last, 0)) &&
    num(v.seen, 0)
  );
}

export function sanitizeProgress(v: unknown, datasetId: string): Progress {
  const out = emptyProgress(datasetId);
  if (!isObj(v) || v.version !== 2) return out;
  if (isObj(v.cards)) for (const [k, c] of Object.entries(v.cards)) if (validCard(c)) out.cards[k] = c;
  if (Array.isArray(v.bookmarks)) out.bookmarks = v.bookmarks.filter((x): x is string => typeof x === "string").slice(0, 20000);
  if (Array.isArray(v.known)) {
    const cleanKnown = [...new Set(v.known.filter((x): x is string => typeof x === "string"))].slice(0, 20000);
    if (cleanKnown.length) out.known = cleanKnown;
  }
  if (Array.isArray(v.mistakes)) out.mistakes = v.mistakes.filter((x): x is string => typeof x === "string").slice(0, 300);
  if (Array.isArray(v.revlog)) {
    const cleanRevlog = v.revlog
      .filter((r): r is RevLogEntry => isObj(r) && typeof r.id === "string" && [1, 2, 3, 4].includes(r.g as number) && num(r.at, 0))
      .slice(-REVLOG_MAX);
    if (cleanRevlog.length) out.revlog = cleanRevlog;
  }
  if (isObj(v.days))
    for (const [k, d] of Object.entries(v.days))
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && isObj(d) && num(d.n, 0) && num(d.r, 0) && num(d.c, 0) && num(d.t, 0))
        out.days[k] = { n: d.n as number, r: d.r as number, c: d.c as number, t: d.t as number };
  if (Array.isArray(v.typing))
    out.typing = v.typing
      .filter(
        (t): t is TypingRound =>
          isObj(t) && num(t.at, 0) && ["word", "sentence", "dictation"].includes(t.mode as string) && num(t.items, 0) && num(t.wpm, 0, 400) && num(t.accuracy, 0, 100),
      )
      .slice(-500);
  const s = v.session;
  if (isObj(s) && typeof s.id === "string" && num(s.started, 0) && Array.isArray(s.steps) && num(s.index, 0) && isObj(s.graded) && Array.isArray(s.newIds) && Array.isArray(s.reviewIds))
    out.session = s as unknown as ActiveSession;
  return out;
}

export function sanitizeSettings(v: unknown): Settings {
  const s = { ...defaultSettings };
  if (!isObj(v)) return s;
  if (v.accent === "uk" || v.accent === "us") s.accent = v.accent;
  if (typeof v.autoplay === "boolean") s.autoplay = v.autoplay;
  if (num(v.dailyNew, 0, 100)) s.dailyNew = Math.round(v.dailyNew as number);
  if (num(v.retention, 0.7, 0.97)) s.retention = v.retention as number;
  if (v.theme === "system" || v.theme === "light" || v.theme === "dark") s.theme = v.theme;
  if (typeof v.sfx === "boolean") s.sfx = v.sfx;
  if (typeof v.spell === "boolean") s.spell = v.spell;
  if (num(v.startLevel, 0, 5)) s.startLevel = Math.round(v.startLevel as number);
  if (typeof v.onboarded === "boolean") s.onboarded = v.onboarded;
  if (v.dataset === "open" || v.dataset === "private") s.dataset = v.dataset;
  if (["off", "stars", "rain", "sea", "forest", "fire", "voyage", "cafe"].includes(v.ambience as string)) s.ambience = v.ambience as Settings["ambience"];
  if (num(v.ambienceVolume, 0, 1)) s.ambienceVolume = v.ambienceVolume as number;
  if (typeof v.splash === "boolean") s.splash = v.splash;
  return s;
}

/* ---------- store ---------- */

interface State {
  progress: Progress;
  settings: Settings;
  saveError: boolean;
}

let state: State = {
  progress: emptyProgress("word-atlas-open"),
  settings: sanitizeSettings(read(SETTINGS_KEY)),
  saveError: false,
};
const listeners = new Set<() => void>();
let saveTimer: number | undefined;
/** Only write when this tab changed something, so idle tabs never clobber newer data. */
let dirty = false;
/** Progress is written only after it has been read from storage for this dataset. */
let loadedId: string | null = null;
/** Monotonic mutation counter so stale async IDB reads/writes never clobber newer state. */
let writeGen = 0;

function progressScore(p: Progress): { ts: number; size: number } {
  let ts = p.session ? (p.session.finished ?? p.session.started) : 0;
  let reps = 0;
  const cards = Object.values(p.cards);
  for (const c of cards) {
    const t = Math.max(c.seen, c.last ?? 0);
    if (t > ts) ts = t;
    reps += c.reps;
  }
  if (p.revlog?.length) {
    const lastRev = p.revlog[p.revlog.length - 1].at;
    if (lastRev > ts) ts = lastRev;
  }
  if (p.typing.length) {
    const lastType = p.typing[p.typing.length - 1].at;
    if (lastType > ts) ts = lastType;
  }
  let dayTotal = 0;
  for (const d of Object.values(p.days)) dayTotal += d.n + d.r + d.t;
  const size =
    cards.length +
    reps +
    p.bookmarks.length +
    (p.known?.length ?? 0) +
    (p.revlog?.length ?? 0) +
    p.typing.length +
    dayTotal;
  return { ts, size };
}

function shouldAdoptIdb(idb: Progress, local: Progress): boolean {
  const a = progressScore(idb);
  const b = progressScore(local);
  if (a.ts !== b.ts) return a.ts > b.ts;
  return a.size > b.size;
}

function emit() {
  listeners.forEach((l) => l());
}

function scheduleSave() {
  dirty = true;
  if (typeof window === "undefined") return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flush, 250);
}

export function flush() {
  if (typeof window !== "undefined") window.clearTimeout(saveTimer);
  if (!dirty) return;
  const needsProgress = loadedId === state.progress.datasetId;
  const pKey = progressKey(state.progress.datasetId);
  const progressSnapshot = state.progress;
  const settingsSnapshot = state.settings;
  const progressLsOk = !needsProgress || write(pKey, progressSnapshot);
  const settingsLsOk = write(SETTINGS_KEY, settingsSnapshot);
  const hasIdb = idbAvailable();

  if (hasIdb && (needsProgress || !settingsLsOk)) {
    const gen = writeGen;
    const pWrite = needsProgress ? idbPut(pKey, progressSnapshot) : Promise.resolve(true);
    const sWrite = settingsLsOk ? Promise.resolve(true) : idbPut(SETTINGS_KEY, settingsSnapshot);
    void Promise.all([pWrite, sWrite]).then(([pOk, sOk]) => {
      if (gen !== writeGen) return;
      if (!progressLsOk || !settingsLsOk) {
        const idbOk = (progressLsOk || pOk) && (settingsLsOk || sOk);
        if (idbOk) {
          dirty = false;
          if (state.saveError) {
            state = { ...state, saveError: false };
            emit();
          }
        } else {
          dirty = true;
          if (!state.saveError) {
            state = { ...state, saveError: true };
            emit();
          }
        }
      }
    });
  }

  // If localStorage succeeded, we are clean immediately.
  // If localStorage threw (e.g. QuotaExceededError on shared origin) while IndexedDB is available,
  // rely on the async IDB write without flashing a save error; if IDB also fails, the promise
  // callback above re-marks dirty and saveError for retry.
  const lsOk = progressLsOk && settingsLsOk;
  const ok = lsOk || hasIdb;
  dirty = !ok; // keep the change pending so a later flush retries after a transient failure (e.g. quota)
  if (ok === state.saveError) {
    state = { ...state, saveError: !ok };
    emit();
  }
}

/** Another tab saved: adopt its data instead of keeping a stale copy. */
export function onExternalStorage(key: string | null, newValue: string | null) {
  if (!newValue) return;
  // But never over an unsaved change this tab made: adopting would drop the pending
  // bookmark/review edit, which the next flush would otherwise persist.
  if (dirty) return;
  try {
    if (key === SETTINGS_KEY) state = { ...state, settings: sanitizeSettings(JSON.parse(newValue)) };
    else if (key === progressKey(state.progress.datasetId)) state = { ...state, progress: sanitizeProgress(JSON.parse(newValue), state.progress.datasetId) };
    else return;
    writeGen++;
    emit();
  } catch {
    /* ignore malformed writes */
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  window.addEventListener("storage", (e) => onExternalStorage(e.key, e.newValue));
}

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  useDataset(datasetId: string) {
    flush();
    writeGen++;
    const key = progressKey(datasetId);
    state = { ...state, progress: sanitizeProgress(read(key), datasetId) };
    loadedId = datasetId;
    emit();
    if (idbAvailable()) {
      const gen = writeGen;
      void idbGet<unknown>(key).then((raw) => {
        if (raw == null || gen !== writeGen || dirty || loadedId !== datasetId) return;
        const fromIdb = sanitizeProgress(raw, datasetId);
        if (shouldAdoptIdb(fromIdb, state.progress)) {
          state = { ...state, progress: fromIdb };
          emit();
        }
      });
    }
  },
  progress(fn: (p: Progress) => Progress) {
    writeGen++;
    state = { ...state, progress: fn(state.progress) };
    emit();
    scheduleSave();
  },
  settings(patch: Partial<Settings>) {
    writeGen++;
    state = { ...state, settings: { ...state.settings, ...patch } };
    emit();
    scheduleSave();
  },
};

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state), () => select(state));
}

export function bumpDay(p: Progress, patch: Partial<DayStat>): Progress {
  const k = dayKey();
  const d = p.days[k] ?? { n: 0, r: 0, c: 0, t: 0 };
  return {
    ...p,
    days: {
      ...p.days,
      [k]: { n: d.n + (patch.n ?? 0), r: d.r + (patch.r ?? 0), c: d.c + (patch.c ?? 0), t: d.t + (patch.t ?? 0) },
    },
  };
}

export function toggleBookmark(id: string) {
  store.progress((p) => ({
    ...p,
    bookmarks: p.bookmarks.includes(id) ? p.bookmarks.filter((x) => x !== id) : [id, ...p.bookmarks],
  }));
}

export function isKnown(p: Progress, id: string) {
  return !!p.known?.includes(id);
}

export function toggleKnown(id: string) {
  store.progress((p) => {
    const cur = p.known ?? [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
    const out: Progress = { ...p, mistakes: p.mistakes.filter((x) => x !== id) };
    if (next.length) out.known = next;
    else delete out.known;
    return out;
  });
}

export function clearKnown() {
  store.progress((p) => {
    const out: Progress = { ...p };
    delete out.known;
    return out;
  });
}

/* ---------- backup ---------- */

export function exportBackup() {
  flush();
  const { progress, settings } = state;
  return JSON.stringify({ app: "word-atlas", version: 2, exported: new Date().toISOString(), progress: { ...progress, session: null }, settings }, null, 1);
}

function markDirty() {
  writeGen++;
  dirty = true;
}

export function importBackup(text: string): { ok: true; cards: number } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "文件不是有效的 JSON。" };
  }
  if (!isObj(data) || data.app !== "word-atlas" || data.version !== 2 || !isObj(data.progress))
    return { ok: false, error: "这不是词光的学习备份。" };
  const id = state.progress.datasetId;
  if (data.progress.datasetId !== id) return { ok: false, error: "备份来自另一个词库，请先切换到对应词库。" };
  // Reject an unsupported inner version instead of letting sanitizeProgress empty it and overwrite real cards.
  if (data.progress.version !== 2) return { ok: false, error: "备份的数据版本不受支持，未做改动。" };
  const progress = sanitizeProgress({ ...data.progress, session: null }, id);
  state = { ...state, progress, settings: { ...sanitizeSettings(data.settings), onboarded: true } };
  emit();
  markDirty();
  flush();
  return { ok: true, cards: Object.keys(progress.cards).length };
}

export function resetProgress() {
  state = { ...state, progress: emptyProgress(state.progress.datasetId) };
  emit();
  markDirty();
  flush();
}
