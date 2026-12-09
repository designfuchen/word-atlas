import { CheckCircle2, CloudDownload, HardDrive, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtlas } from "../atlas/context";
import type { Accent, WordRef } from "../atlas/types";
import { useStore } from "../store/store";
import { toast } from "./Toast";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const ATLAS_BASE = (import.meta.env.VITE_ATLAS_BASE_URL || `${BASE}/atlas`).replace(/\/$/, "");
const CHUNK_SIZE = 100;
const CONCURRENCY = 6;
const DATA_CACHE = "atlas-v2-data";
const MEDIA_CACHE = "atlas-v2-media";
const PACKS_KEY = "word-atlas:offline-packs";

/** Average entry chunk (~90 KB) and word pronunciation MP3 (~14 KB) for size estimation. */
const EST_CHUNK_KB = 90;
const EST_AUDIO_KB = 14;

interface CachedPackInfo {
  accent: Accent;
  at: number;
  cached: number;
  total: number;
}

interface ActiveDownload {
  level: string;
  done: number;
  total: number;
}

interface StorageInfo {
  usage: number;
  quota: number;
}

interface LevelGroup {
  level: string;
  index: number;
  words: WordRef[];
  chunks: number[];
  audioCount: number;
  approxMb: number;
}

function readPacks(): Record<string, CachedPackInfo> {
  try {
    const raw = localStorage.getItem(PACKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, CachedPackInfo>;
  } catch {
    return {};
  }
}

function writePacks(packs: Record<string, CachedPackInfo>) {
  try {
    localStorage.setItem(PACKS_KEY, JSON.stringify(packs));
  } catch {
    /* ignore storage quota errors */
  }
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (bytes >= gb) return `${(bytes / gb).toFixed(1)} GB`;
  return `${(bytes / mb).toFixed(1)} MB`;
}

export function OfflinePacks() {
  const atlas = useAtlas();
  const accent = useStore((s) => s.settings.accent);
  const [packs, setPacks] = useState<Record<string, CachedPackInfo>>(() => readPacks());
  const [active, setActive] = useState<ActiveDownload | null>(null);
  const [clearing, setClearing] = useState(false);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const refreshStorage = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) return;
    try {
      const est = await navigator.storage.estimate();
      if (!mountedRef.current) return;
      if (typeof est.usage === "number" && typeof est.quota === "number") {
        setStorage({ usage: est.usage, quota: est.quota });
      }
    } catch {
      /* ignore estimate failures */
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStorage();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, [refreshStorage]);

  const groups = useMemo<LevelGroup[]>(() => {
    const buckets = new Map<number, WordRef[]>();
    for (const w of atlas.words) {
      const list = buckets.get(w.cefr);
      if (list) list.push(w);
      else buckets.set(w.cefr, [w]);
    }
    return atlas.cefr.map((level, index) => {
      const words = buckets.get(index) ?? [];
      const chunkSet = new Set<number>();
      let audioCount = 0;
      for (const w of words) {
        if (atlas.kind === "open") chunkSet.add(Math.floor(w.order / CHUNK_SIZE));
        if (atlas.audio(w, accent)) audioCount += 1;
      }
      const chunks = [...chunkSet].sort((a, b) => a - b);
      const approxKb = chunks.length * EST_CHUNK_KB + audioCount * EST_AUDIO_KB;
      return {
        level,
        index,
        words,
        chunks,
        audioCount,
        approxMb: Math.max(0.1, approxKb / 1024),
      };
    });
  }, [atlas, accent]);

  const cancelDownload = () => {
    abortRef.current?.abort();
  };

  const downloadLevel = async (group: LevelGroup) => {
    if (active || clearing) return;
    const tasks: { url: string; kind: "data" | "media" }[] = [];

    if (atlas.kind === "open") {
      for (const chunk of group.chunks) {
        tasks.push({ url: `${ATLAS_BASE}/entries/${chunk}.json`, kind: "data" });
      }
    }
    for (const w of group.words) {
      const audioUrl = atlas.audio(w, accent);
      if (audioUrl) tasks.push({ url: audioUrl, kind: "media" });
    }

    if (!tasks.length) {
      toast(`${group.level} 当前没有可缓存的离线资源。`, "warn");
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    const total = tasks.length;

    setActive({ level: group.level, done: 0, total });

    let dataCache: Cache | null = null;
    let mediaCache: Cache | null = null;
    if ("caches" in window) {
      try {
        [dataCache, mediaCache] = await Promise.all([caches.open(DATA_CACHE), caches.open(MEDIA_CACHE)]);
      } catch {
        dataCache = null;
        mediaCache = null;
      }
    }

    let cursor = 0;
    let done = 0;
    let succeeded = 0;
    let failed = 0;
    let lastUiTick = 0;

    const worker = async () => {
      while (!signal.aborted) {
        const idx = cursor++;
        if (idx >= total) break;
        const task = tasks[idx];
        try {
          const absUrl = new URL(task.url, window.location.href).href;
          const req = new Request(absUrl, { method: "GET" });
          const cache = task.kind === "data" ? dataCache : mediaCache;
          const hit = cache ? await cache.match(req).catch(() => undefined) : undefined;
          if (hit) {
            succeeded += 1;
          } else {
            const res = await fetch(absUrl, { signal });
            if (res.ok && res.status === 200) {
              succeeded += 1;
              if (cache) {
                try {
                  await cache.put(req, res.clone());
                } catch {
                  /* ignore quota errors */
                }
              }
            } else {
              failed += 1;
            }
          }
        } catch (err) {
          if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) break;
          failed += 1;
        }
        done += 1;
        const now = performance.now();
        if (mountedRef.current && (done === total || done % 4 === 0 || now - lastUiTick >= 70)) {
          lastUiTick = now;
          setActive((cur) => (cur && cur.level === group.level ? { ...cur, done } : cur));
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }

    if (!mountedRef.current) return;
    setActive(null);
    await refreshStorage();

    if (signal.aborted) {
      toast(`已取消 ${group.level} 离线包缓存`);
      return;
    }

    if (succeeded === 0) {
      toast(`${group.level} 离线包缓存失败，请检查网络连接。`, "warn");
      return;
    }

    const accentLabel = accent === "uk" ? "英式" : "美式";
    if (failed === 0 || succeeded / total >= 0.8) {
      const key = `${atlas.id}:${group.level}`;
      const next: Record<string, CachedPackInfo> = {
        ...packs,
        [key]: { accent, at: Date.now(), cached: succeeded, total },
      };
      writePacks(next);
      setPacks(next);
      toast(
        failed === 0
          ? `${group.level} 离线包已缓存（${accentLabel}，${succeeded} 项）`
          : `${group.level} 离线包缓存完成（${succeeded}/${total} 项可用）`,
        "ok",
      );
    } else {
      toast(`${group.level} 部分资源未获取到（已缓存 ${succeeded}/${total} 项）`, "warn");
    }
  };

  const clearMediaCache = async () => {
    if (active || clearing) return;
    if (!confirm("确定清理全部离线媒体缓存（发音音频与插图）？不会影响学习进度和备份。")) return;
    setClearing(true);
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        const mediaKeys = keys.filter((k) => /^atlas-.*-media$/.test(k));
        await Promise.all(mediaKeys.map((k) => caches.delete(k)));
      }
      const next: Record<string, CachedPackInfo> = {};
      for (const [k, v] of Object.entries(packs)) {
        if (!k.startsWith(`${atlas.id}:`)) next[k] = v;
      }
      writePacks(next);
      setPacks(next);
      await refreshStorage();
      toast("已清理离线媒体缓存", "ok");
    } catch {
      toast("清理离线媒体缓存失败，请稍后重试。", "warn");
    } finally {
      if (mountedRef.current) setClearing(false);
    }
  };

  const accentLabel = accent === "uk" ? "英式" : "美式";

  return (
    <div className="offline-packs">
      <div className="offline-head">
        <h4 className="eyebrow">CEFR 离线词包</h4>
        <span className="offline-storage" title="浏览器本地离线存储估算">
          <HardDrive size={14} aria-hidden="true" />
          {storage ? `已用 ${formatSize(storage.usage)} / 可用 ${formatSize(storage.quota)}` : "浏览器未提供容量估算"}
        </span>
      </div>
      <p className="muted">
        按难度预先缓存词条数据与当前发音（{accentLabel}），断网或在飞行模式下也能正常学习和听音。
      </p>

      <div className="offline-grid">
        {groups.map((g) => {
          const record = packs[`${atlas.id}:${g.level}`];
          const isBusy = active?.level === g.level;
          const isOtherBusy = Boolean(active && !isBusy);
          const pct = isBusy && active ? Math.min(100, Math.round((active.done / Math.max(1, active.total)) * 100)) : 0;
          const sameAccentCached = record && record.accent === accent;

          return (
            <div key={g.level} className={`offline-card ${record ? "is-cached" : ""} ${isBusy ? "is-busy" : ""}`}>
              <div className="offline-card-top">
                <span className="offline-level">{g.level}</span>
                {record && (
                  <span className="offline-badge">
                    <CheckCircle2 size={12} aria-hidden="true" />
                    已缓存 · {record.accent === "uk" ? "英" : "美"}
                  </span>
                )}
              </div>
              <p className="offline-meta">
                {g.words.length.toLocaleString()} 词 · 约 {g.approxMb < 1 ? "< 1" : g.approxMb.toFixed(1)} MB
              </p>

              {isBusy && active ? (
                <div className="offline-progress">
                  <div
                    className="offline-progress-bar"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={active.total}
                    aria-valuenow={active.done}
                    aria-label={`${g.level} 离线包缓存进度`}
                  >
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <div className="offline-progress-row">
                    <span>
                      已缓存 {active.done} / {active.total}
                    </span>
                    <button type="button" className="btn btn-ghost offline-cancel-btn" onClick={cancelDownload}>
                      <X size={13} aria-hidden="true" /> 取消
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost offline-btn"
                  disabled={isOtherBusy || clearing || g.words.length === 0}
                  onClick={() => void downloadLevel(g)}
                >
                  <CloudDownload size={15} aria-hidden="true" />
                  {sameAccentCached ? "重新校验离线包" : record ? `缓存${accentLabel}离线包` : "缓存离线包"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="offline-foot">
        <p className="muted">若设备空间紧张，可随时清理音频与插图缓存。</p>
        <button
          type="button"
          className="btn btn-ghost btn-danger"
          disabled={Boolean(active) || clearing}
          onClick={() => void clearMediaCache()}
        >
          <Trash2 size={15} aria-hidden="true" /> 清理离线媒体缓存
        </button>
      </div>
    </div>
  );
}
