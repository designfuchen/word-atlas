import { CheckCircle2, CloudDownload, HardDrive, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtlas } from "../atlas/context";
import type { WordRef } from "../atlas/types";
import { useStore } from "../store/store";
import { toast } from "./Toast";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const ATLAS_BASE = (import.meta.env.VITE_ATLAS_BASE_URL || `${BASE}/atlas`).replace(/\/$/, "");
const CHUNK_SIZE = 100;
const CONCURRENCY = 6;
const DATA_CACHE = "atlas-v2-data";
// Keep explicit downloads separate from the service worker's bounded browsing cache.
const PACK_MEDIA_CACHE = "atlas-v2-pack-media";

type PackResource = { url: string; cache: typeof DATA_CACHE | typeof PACK_MEDIA_CACHE };

interface ActiveDownload {
  level: string;
  done: number;
  cached: number;
  total: number;
}

interface StorageInfo {
  usage: number;
  quota: number;
}

interface LevelGroup {
  level: string;
  wordCount: number;
  resources: PackResource[];
  approxMb: number;
}

/** Average entry chunk (~90 KB) and word pronunciation MP3 (~14 KB) for size estimation. */
const EST_CHUNK_KB = 90;
const EST_AUDIO_KB = 14;

async function cachedUrls(name: PackResource["cache"]): Promise<Set<string>> {
  try {
    const cache = await caches.open(name);
    return new Set((await cache.keys()).map((request) => request.url));
  } catch {
    return new Set();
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
  const [cached, setCached] = useState<Partial<Record<PackResource["cache"], Set<string>>>>({});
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

  const refreshPacks = useCallback(async () => {
    const [data, media] = await Promise.all([cachedUrls(DATA_CACHE), cachedUrls(PACK_MEDIA_CACHE)]);
    const snapshot = { [DATA_CACHE]: data, [PACK_MEDIA_CACHE]: media };
    if (mountedRef.current) setCached(snapshot);
    return snapshot;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStorage();
    void refreshPacks();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, [refreshPacks, refreshStorage]);

  const groups = useMemo<LevelGroup[]>(() => {
    const buckets = new Map<number, WordRef[]>();
    for (const w of atlas.words) {
      const list = buckets.get(w.cefr);
      if (list) list.push(w);
      else buckets.set(w.cefr, [w]);
    }
    return atlas.cefr.map((level, index) => {
      const words = buckets.get(index) ?? [];
      const chunks = new Set<number>();
      const resources: PackResource[] = [];
      for (const word of words) {
        if (atlas.kind === "open") chunks.add(Math.floor(word.order / CHUNK_SIZE));
        const audioUrl = atlas.audio(word, accent);
        if (audioUrl) {
          resources.push({ url: new URL(audioUrl, location.href).href, cache: PACK_MEDIA_CACHE });
        }
      }
      const approxKb = chunks.size * EST_CHUNK_KB + resources.length * EST_AUDIO_KB;
      for (const chunk of chunks) {
        const url = new URL(`${ATLAS_BASE}/entries/${chunk}.json`, location.href).href;
        resources.push({ url, cache: DATA_CACHE });
      }
      return { level, wordCount: words.length, resources, approxMb: Math.max(0.1, approxKb / 1024) };
    });
  }, [atlas, accent]);

  const cancelDownload = () => {
    abortRef.current?.abort();
  };

  const downloadLevel = async ({ level, resources }: LevelGroup) => {
    if (abortRef.current || clearing) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    const total = resources.length;

    setActive({ level, done: 0, cached: 0, total });

    let cursor = 0;
    let done = 0;
    let succeeded = 0;
    let lastUiTick = 0;
    try {
      const [dataCache, mediaCache] = await Promise.all([caches.open(DATA_CACHE), caches.open(PACK_MEDIA_CACHE)]);
      const worker = async () => {
        while (!signal.aborted && cursor < total) {
          const resource = resources[cursor++];
          const cache = resource.cache === DATA_CACHE ? dataCache : mediaCache;
          try {
            const request = new Request(resource.url, { signal });
            if (!(await cache.match(request))) {
              const response = await fetch(request);
              if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
              await cache.put(request, response);
            }
            succeeded += 1;
          } catch {
            if (signal.aborted) break;
          }
          done += 1;
          const now = performance.now();
          if (mountedRef.current && (done === total || done % 4 === 0 || now - lastUiTick >= 70)) {
            lastUiTick = now;
            setActive({ level, done, cached: succeeded, total });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
      const [snapshot] = await Promise.all([refreshPacks(), refreshStorage()]);
      const cachedCount = resources.filter(({ url, cache }) => snapshot[cache].has(url)).length;

      if (!mountedRef.current) return;
      if (signal.aborted) {
        toast(`已取消 ${level} 离线包缓存`);
      } else if (cachedCount === total) {
        toast(`${level} 离线包已缓存（${accent === "uk" ? "英式" : "美式"}，${cachedCount} 项）`, "ok");
      } else {
        toast(`${level} 离线包未完成（已缓存 ${cachedCount}/${total} 项），可重试。`, "warn");
      }
    } catch {
      if (mountedRef.current && !signal.aborted) toast("无法打开离线缓存，请检查浏览器存储设置。", "warn");
    } finally {
      abortRef.current = null;
      if (mountedRef.current) setActive(null);
    }
  };

  const clearMediaCache = async () => {
    if (abortRef.current || clearing) return;
    if (!confirm("确定清理全部离线媒体缓存（发音音频与插图）？不会影响学习进度和备份。")) return;
    setClearing(true);
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        const mediaKeys = keys.filter((k) => /^atlas-.*-media$/.test(k));
        await Promise.all(mediaKeys.map((k) => caches.delete(k)));
      }
      await Promise.all([refreshPacks(), refreshStorage()]);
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
          const isCached = g.resources.length > 0 && g.resources.every(({ url, cache }) => cached[cache]?.has(url));
          const isBusy = active?.level === g.level;
          const isOtherBusy = Boolean(active && !isBusy);
          const pct = isBusy && active ? Math.min(100, Math.round((active.done / Math.max(1, active.total)) * 100)) : 0;

          return (
            <div key={g.level} className={`offline-card ${isCached ? "is-cached" : ""} ${isBusy ? "is-busy" : ""}`}>
              <div className="offline-card-top">
                <span className="offline-level">{g.level}</span>
                {isCached && (
                  <span className="offline-badge">
                    <CheckCircle2 size={12} aria-hidden="true" />
                    已缓存 · {accent === "uk" ? "英" : "美"}
                  </span>
                )}
              </div>
              <p className="offline-meta">
                {g.wordCount.toLocaleString()} 词 · 约 {g.approxMb < 1 ? "< 1" : g.approxMb.toFixed(1)} MB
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
                      已缓存 {active.cached} / {active.total}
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
                  disabled={isOtherBusy || clearing || g.resources.length === 0}
                  onClick={() => void downloadLevel(g)}
                >
                  <CloudDownload size={15} aria-hidden="true" />
                  {isCached ? "重新校验离线包" : "缓存离线包"}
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
