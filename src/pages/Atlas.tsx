import {
  ArrowUpRight,
  Grid3x3,
  Headphones,
  List,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAtlas } from "../atlas/context";
import type { WordRef } from "../atlas/types";
import {
  AudioPlaylist,
  type PlaylistState,
  type PlaylistTrack,
} from "../lib/audio";
import { morphFrom } from "../lib/motion";
import { go, openWord, type Route } from "../lib/router";
import { isChinese, matchSense, searchAtlas } from "../lib/search";
import { cue } from "../lib/sound";
import { buildSession } from "../store/session";
import { isMastered } from "../store/srs";
import { store, useStore } from "../store/store";
import { Illustration } from "../ui/Illustration";
import { Speak } from "../ui/Speak";
import "../styles/lookup.css";

const Galaxy = lazy(() =>
  import("../galaxy/Galaxy").then((m) => ({ default: m.Galaxy })),
);

type Status = "all" | "new" | "learning" | "mastered" | "saved" | "mistakes";
const STATUS: [Status, string][] = [
  ["all", "全部"],
  ["new", "未学"],
  ["learning", "学习中"],
  ["mastered", "已掌握"],
  ["saved", "收藏"],
  ["mistakes", "错词本"],
];

type View = "grid" | "list" | "galaxy";
function readView(): View {
  try {
    const v = localStorage.getItem("word-atlas:view");
    return v === "list" || v === "galaxy" ? v : "grid";
  } catch {
    return "grid";
  }
}

export function AtlasPage({
  route,
}: {
  route: Extract<Route, { page: "atlas" }>;
}) {
  const atlas = useAtlas();
  const progress = useStore((s) => s.progress);
  const settings = useStore((s) => s.settings);
  const cards = progress.cards;
  const bookmarks = progress.bookmarks;
  const known = progress.known;
  const mistakes = progress.mistakes;
  const accent = settings.accent;
  const [q, setQ] = useState(route.q ?? "");
  const deferredQ = useDeferredValue(q);
  const [status, setStatus] = useState<Status>("all");
  const [pickedGalaxyId, setPickedGalaxyId] = useState<string | null>(null);
  const playlistRef = useRef<AudioPlaylist | null>(null);
  const [listenOpen, setListenOpen] = useState(false);
  const [listenState, setListenState] = useState<PlaylistState | null>(null);
  const [view, setViewState] = useState<View>(() =>
    route.view === "galaxy" || route.view === "list" || route.view === "grid"
      ? route.view
      : readView(),
  );
  // Follow the URL when a link switches views while this page is already open.
  useEffect(() => {
    if (
      route.view === "grid" ||
      route.view === "list" ||
      route.view === "galaxy"
    )
      setViewState(route.view);
  }, [route.view]);
  const setView = (v: View) => {
    setViewState(v);
    go(
      {
        page: "atlas",
        topic: route.topic,
        level: route.level,
        view: v === "grid" ? undefined : v,
      },
      null,
      true,
    );
  };
  const topic = route.topic;
  const level = route.level;

  useEffect(() => {
    try {
      localStorage.setItem("word-atlas:view", view);
    } catch {
      /* optional */
    }
  }, [view]);

  const savedSet = useMemo(() => {
    const out = new Set<string>();
    for (const id of bookmarks) if (atlas.byId.has(id)) out.add(id);
    return out;
  }, [bookmarks, atlas]);

  const knownSet = useMemo(() => new Set(known ?? []), [known]);

  const validMistakes = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of mistakes) {
      if (atlas.byId.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }, [mistakes, atlas]);

  const mistakeSet = useMemo(() => new Set(validMistakes), [validMistakes]);
  const mistakeBatch = useMemo(() => validMistakes.slice(0, 30), [validMistakes]);

  const list = useMemo(() => {
    const base = deferredQ.trim()
      ? searchAtlas(atlas, deferredQ, 5000)
      : atlas.words;
    if (view === "galaxy") return base;
    const ti = topic ? atlas.topics.findIndex((t) => t[0] === topic) : -1;
    const li = level ? atlas.cefr.indexOf(level) : -1;
    return base.filter((w) => {
      if (ti >= 0 && w.topic !== ti) return false;
      if (li >= 0 && w.cefr !== li) return false;
      const c = cards[w.id];
      const k = knownSet.has(w.id);
      if (status === "new") return !c && !k;
      if (status === "learning") return !!c && !isMastered(c) && !k;
      if (status === "mastered") return isMastered(c) || k;
      if (status === "saved") return savedSet.has(w.id);
      if (status === "mistakes") return mistakeSet.has(w.id);
      return true;
    });
  }, [
    atlas,
    deferredQ,
    view,
    topic,
    level,
    status,
    cards,
    knownSet,
    savedSet,
    mistakeSet,
  ]);

  const startMistakesReview = () => {
    if (mistakeBatch.length === 0) return;
    const session = buildSession(atlas, progress, settings, {
      ids: mistakeBatch,
    });
    if (!session.steps.length) return;
    store.progress((p) => ({ ...p, session }));
    if (settings.sfx) void cue("start");
    go({ page: "learn" });
  };

  const setFilter = (patch: Partial<Extract<Route, { page: "atlas" }>>) =>
    go({ page: "atlas", topic, level, view: route.view, ...patch }, null, true);

  // Reset manual galaxy star selection whenever the search query changes.
  useEffect(() => {
    setPickedGalaxyId(null);
  }, [deferredQ]);

  const hasQuery = deferredQ.trim().length > 0;
  const galaxyMatches = useMemo(
    () => (view === "galaxy" && hasQuery ? list.slice(0, 5) : []),
    [view, hasQuery, list],
  );
  const galaxyFocusId = useMemo(() => {
    if (view !== "galaxy" || !hasQuery || list.length === 0) return null;
    if (pickedGalaxyId && list.some((w) => w.id === pickedGalaxyId))
      return pickedGalaxyId;
    return list[0].id;
  }, [view, hasQuery, list, pickedGalaxyId]);

  const buildTracks = useCallback(
    (words: WordRef[]): PlaylistTrack[] =>
      words.map((w) => ({
        id: w.id,
        url: atlas.audio(w, accent),
        text: w.word,
        accent,
        title: w.word,
        artist: [w.zh, atlas.cefr[w.cefr]].filter(Boolean).join(" · "),
        artwork: atlas.img(w, "thumb"),
      })),
    [atlas, accent],
  );

  useEffect(() => {
    return () => {
      playlistRef.current?.destroy();
      playlistRef.current = null;
    };
  }, []);

  // Keep open playlist aligned if the learner switches UK/US accent.
  useEffect(() => {
    const pl = playlistRef.current;
    if (!listenOpen || !pl) return;
    const st = pl.getState();
    const updated = st.tracks
      .map((t) => atlas.byId.get(t.id))
      .filter((w): w is WordRef => !!w);
    if (updated.length > 0) {
      pl.setTracks(buildTracks(updated), st.index);
    }
  }, [accent, atlas, buildTracks, listenOpen]);

  const toggleListenLoop = () => {
    if (listenOpen && playlistRef.current) {
      playlistRef.current.toggle();
      return;
    }
    if (list.length === 0) return;
    let pl = playlistRef.current;
    if (!pl) {
      pl = new AudioPlaylist([], { accent, repeat: "all", gapMs: 650 });
      pl.subscribe(() => setListenState(pl!.getState()));
      playlistRef.current = pl;
    }
    pl.setTracks(buildTracks(list), 0);
    setListenOpen(true);
    setListenState(pl.getState());
    pl.start(0);
  };

  const closeListenLoop = () => {
    playlistRef.current?.stop();
    setListenOpen(false);
  };

  const currentTrack =
    listenOpen && listenState
      ? (listenState.tracks[listenState.index] ?? null)
      : null;
  const currentRef = currentTrack
    ? (atlas.byId.get(currentTrack.id) ?? null)
    : null;

  return (
    <div className={`page atlas ${view === "galaxy" ? "is-galaxy" : ""}`}>
      <header className="atlas-head">
        <div>
          <p className="eyebrow">图鉴 · {atlas.count.toLocaleString()} 词</p>
          <h1 className="display">
            每个词，
            <br className="br-sm" />
            都有一幅画。
          </h1>
          <p className="lede">
            {atlas.examples.toLocaleString()} 条原创例句 · 英美发音 · 按难度和{" "}
            {atlas.topics.length} 个雅思话题整理
          </p>
        </div>
        <label className="search">
          <Search size={19} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索单词或中文释义"
            spellCheck={false}
            autoComplete="off"
          />
          {q && (
            <button
              className="icon-btn"
              onClick={() => setQ("")}
              aria-label="清空搜索"
            >
              <X size={16} />
            </button>
          )}
        </label>
      </header>

      <div className="filters">
        {view !== "galaxy" && (
          <>
            <div className="chips chips-scroll" role="group" aria-label="难度">
              <button
                className={`chip-btn ${!level ? "is-on" : ""}`}
                onClick={() => setFilter({ level: undefined })}
              >
                所有难度
              </button>
              {atlas.cefr.map((l) => (
                <button
                  key={l}
                  className={`chip-btn lv lv-${l} ${level === l ? "is-on" : ""}`}
                  onClick={() =>
                    setFilter({ level: level === l ? undefined : l })
                  }
                >
                  {l}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="主题">
              <button
                className={`chip-btn ${!topic ? "is-on" : ""}`}
                onClick={() => setFilter({ topic: undefined })}
              >
                所有主题
              </button>
              {atlas.topics.map(([k, name]) => (
                <button
                  key={k}
                  className={`chip-btn ${topic === k ? "is-on" : ""}`}
                  onClick={() =>
                    setFilter({ topic: topic === k ? undefined : k })
                  }
                >
                  {name}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="filters-row">
          {view !== "galaxy" && (
            <div
              className="segmented status-segmented"
              role="group"
              aria-label="学习状态"
            >
              {STATUS.map(([k, label]) => {
                const count =
                  k === "saved"
                    ? savedSet.size
                    : k === "mistakes"
                      ? validMistakes.length
                      : null;
                return (
                  <button
                    key={k}
                    type="button"
                    className={status === k ? "is-on" : ""}
                    onClick={() => setStatus(k)}
                    aria-pressed={status === k}
                  >
                    <span>{label}</span>
                    {count !== null && (
                      <span
                        className={`status-count ${
                          k === "mistakes" && count > 0 ? "is-alert" : ""
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <span className="result-count">
            {view === "galaxy"
              ? hasQuery
                ? `找到 ${list.length.toLocaleString()} 颗星`
                : "搜索一个词，星图会带你飞过去"
              : `${list.length.toLocaleString()} 个结果`}
          </span>
          <button
            type="button"
            className={`listen-toggle ${listenOpen && listenState?.playing ? "is-on" : ""}`}
            onClick={toggleListenLoop}
            disabled={!listenOpen && list.length === 0}
            aria-pressed={listenOpen && !!listenState?.playing}
            title="按当前筛选词表后台连播单词发音"
          >
            {listenOpen && listenState?.playing ? (
              <span className="listen-dot" aria-hidden="true" />
            ) : (
              <Headphones size={16} />
            )}
            <span>磨耳朵连播</span>
          </button>
          <div
            className="segmented segmented-icons"
            role="group"
            aria-label="视图"
          >
            <button
              className={view === "grid" ? "is-on" : ""}
              onClick={() => setView("grid")}
              aria-label="图片视图"
              aria-pressed={view === "grid"}
            >
              <Grid3x3 size={17} />
            </button>
            <button
              className={view === "list" ? "is-on" : ""}
              onClick={() => setView("list")}
              aria-label="列表视图"
              aria-pressed={view === "list"}
            >
              <List size={17} />
            </button>
            <button
              className={view === "galaxy" ? "is-on" : ""}
              onClick={() => setView("galaxy")}
              aria-label="星图视图"
              aria-pressed={view === "galaxy"}
            >
              <Sparkles size={17} />
            </button>
          </div>
        </div>
        {view !== "galaxy" &&
          status === "mistakes" &&
          validMistakes.length > 0 && (
            <div className="mistakes-bar" role="region" aria-label="错词突击复习">
              <div className="mistakes-bar-copy">
                <strong>错词本 · {validMistakes.length} 词</strong>
                <span>
                  {validMistakes.length > 30
                    ? "优先攻克最近答错的 30 个词"
                    : "把容易忘的词集中过一遍，彻底点亮它们"}
                </span>
              </div>
              <button
                type="button"
                className="mistakes-review-btn"
                onClick={startMistakesReview}
              >
                <RotateCcw size={15} />
                <span>错词突击复习 ({mistakeBatch.length} 词)</span>
              </button>
            </div>
          )}
      </div>

      {view === "galaxy" ? (
        <div className="galaxy-stage">
          <Suspense
            fallback={<div className="galaxy galaxy-full" aria-busy="true" />}
          >
            <Galaxy mode="full" focus={galaxyFocusId} />
          </Suspense>
          {hasQuery && (
            <aside className="galaxy-matches" aria-label="星图搜索匹配">
              <div className="galaxy-matches-head">
                <span>
                  {list.length > 0
                    ? `匹配 ${list.length.toLocaleString()} 词`
                    : "无匹配星标"}
                </span>
                {list.length > 0 && (
                  <span>
                    {list.length > 5 ? "显示前 5 项" : "点击飞往星标"}
                  </span>
                )}
              </div>
              {galaxyMatches.length === 0 ? (
                <p className="galaxy-matches-empty">换个关键词试试看。</p>
              ) : (
                <ul className="galaxy-matches-list">
                  {galaxyMatches.map((w) => {
                    const focused = w.id === galaxyFocusId;
                    return (
                      <li
                        key={w.id}
                        className={`galaxy-match ${focused ? "is-focused" : ""}`}
                      >
                        <button
                          type="button"
                          className="galaxy-match-pick"
                          onClick={() =>
                            focused ? openWord(w.id) : setPickedGalaxyId(w.id)
                          }
                          title={
                            focused
                              ? `打开 ${w.word} 词卡`
                              : `在星图中聚焦 ${w.word}`
                          }
                        >
                          <span
                            className="galaxy-match-dot"
                            aria-hidden="true"
                          />
                          <span className="galaxy-match-word" lang="en">
                            {w.word}
                          </span>
                          <span className="galaxy-match-zh">
                            {glossFor(w, deferredQ)}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="galaxy-match-card"
                          onClick={() => openWord(w.id)}
                          aria-label={`打开 ${w.word} 词卡`}
                          title="查看词卡"
                        >
                          <ArrowUpRight size={15} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>
          )}
        </div>
      ) : list.length === 0 ? (
        <div className="empty">
          <img src={`${import.meta.env.BASE_URL}brand/empty.webp`} alt="" />
          <p>
            {status === "mistakes" && validMistakes.length === 0
              ? "错词本还是空的，做题答错的词会自动收录在这里。"
              : status === "saved" && savedSet.size === 0
                ? "还没有收藏词汇，打开任意词卡点击右上角书签即可收藏。"
                : "这片星域还没有词。换个筛选条件试试。"}
          </p>
        </div>
      ) : view === "grid" ? (
        <VirtualGrid
          items={list}
          cards={cards}
          knownSet={knownSet}
          query={deferredQ}
        />
      ) : (
        <VirtualList
          items={list}
          cards={cards}
          knownSet={knownSet}
          query={deferredQ}
        />
      )}

      {listenOpen && listenState && currentTrack && (
        <div className="listen-bar" role="region" aria-label="磨耳朵连播控制器">
          <div className="listen-progress" aria-hidden="true">
            <i
              style={{
                width: `${((listenState.index + 1) / Math.max(1, listenState.tracks.length)) * 100}%`,
              }}
            />
          </div>
          <div className="listen-info">
            <div className="listen-word-row">
              <span className="listen-word" lang="en">
                {currentTrack.title}
              </span>
              <span className="listen-idx">
                {listenState.index + 1} / {listenState.tracks.length}
              </span>
            </div>
            <span className="listen-zh">
              {currentRef?.zh ?? currentTrack.artist ?? ""}
            </span>
          </div>
          <div className="listen-controls">
            <button
              type="button"
              className="listen-btn"
              onClick={() => playlistRef.current?.prev()}
              aria-label="上一个词"
              title="上一个词"
            >
              <SkipBack size={16} />
            </button>
            <button
              type="button"
              className="listen-btn listen-btn-play"
              onClick={() => playlistRef.current?.toggle()}
              aria-label={listenState.playing ? "暂停连播" : "继续连播"}
              title={listenState.playing ? "暂停" : "播放"}
            >
              {listenState.playing ? <Pause size={17} /> : <Play size={17} />}
            </button>
            <button
              type="button"
              className="listen-btn"
              onClick={() => playlistRef.current?.next()}
              aria-label="下一个词"
              title="下一个词"
            >
              <SkipForward size={16} />
            </button>
            <button
              type="button"
              className={`listen-btn ${listenState.repeat === "one" ? "is-on" : ""}`}
              onClick={() =>
                playlistRef.current?.setRepeat(
                  listenState.repeat === "one" ? "all" : "one",
                )
              }
              aria-pressed={listenState.repeat === "one"}
              aria-label={
                listenState.repeat === "one" ? "单曲循环" : "列表循环"
              }
              title={
                listenState.repeat === "one"
                  ? "单曲循环（点击切回列表循环）"
                  : "列表循环（点击切换单曲循环）"
              }
            >
              {listenState.repeat === "one" ? (
                <Repeat1 size={16} />
              ) : (
                <Repeat size={16} />
              )}
            </button>
            <button
              type="button"
              className="listen-open"
              onClick={() => openWord(currentTrack.id)}
            >
              <span>查看词卡</span>
              <ArrowUpRight size={14} />
            </button>
            <button
              type="button"
              className="listen-btn"
              onClick={closeListenLoop}
              aria-label="关闭磨耳朵连播"
              title="关闭"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function useWindowRange(
  container: React.RefObject<HTMLDivElement | null>,
  rowHeight: number,
  rows: number,
  overscan = 4,
) {
  const [range, setRange] = useState<[number, number]>([0, 12]);
  useLayoutEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = container.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const first = Math.max(0, Math.floor(-top / rowHeight) - overscan);
      const last = Math.min(
        rows,
        Math.ceil((window.innerHeight - top) / rowHeight) + overscan,
      );
      setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      cancelAnimationFrame(raf);
    };
  }, [container, rowHeight, rows, overscan]);
  return range;
}

function useWidth(ref: React.RefObject<HTMLDivElement | null>) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    setW(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** The gloss under a headword: whichever sense the Chinese query hit, else the first. */
function glossFor(w: WordRef, query: string) {
  const term = query.trim();
  return term && isChinese(term) ? (matchSense(w, term)?.sense ?? w.zh) : w.zh;
}

function VirtualGrid({
  items,
  cards,
  knownSet,
  query,
}: {
  items: WordRef[];
  cards: Record<string, { s: number; st: number }>;
  knownSet: Set<string>;
  query: string;
}) {
  const atlas = useAtlas();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const gap = width < 560 ? 10 : 16;
  const cols = Math.max(
    2,
    Math.floor((width + gap) / ((width < 560 ? 150 : 188) + gap)),
  );
  const cell = (width - gap * (cols - 1)) / cols;
  const rowH = cell + (width < 560 ? 62 : 74) + gap;
  const rows = Math.ceil(items.length / cols);
  const [a, b] = useWindowRange(box, rowH, rows);
  const visible: React.ReactNode[] = [];
  if (width > 0)
    for (let r = a; r < b; r++)
      for (let c = 0; c < cols; c++) {
        const w = items[r * cols + c];
        if (!w) break;
        const card = cards[w.id];
        const st =
          knownSet.has(w.id) || (card && card.st === 2 && card.s >= 21)
            ? "is-mastered"
            : card
              ? "is-learning"
              : "";
        visible.push(
          <button
            key={w.id}
            className={`tile ${st}`}
            style={{
              transform: `translate(${c * (cell + gap)}px, ${r * rowH}px)`,
              width: cell,
              height: rowH - gap,
            }}
            onClick={(e) =>
              morphFrom(
                e.currentTarget.querySelector<HTMLElement>(".illo"),
                () => openWord(w.id),
              )
            }
          >
            <Illustration
              src={atlas.img(w, "thumb")}
              word={w.word}
              topic={w.topic}
            />
            <span className="tile-no">
              № {String(w.order + 1).padStart(4, "0")}
            </span>
            <span className="tile-text">
              <span className="tile-word" lang="en">
                {w.word}
              </span>
              <span className={`tile-lv lv-${atlas.cefr[w.cefr]}`}>
                {atlas.cefr[w.cefr]}
              </span>
              <span className="tile-zh">{glossFor(w, query)}</span>
            </span>
          </button>,
        );
      }
  return (
    <div ref={box} className="vgrid" style={{ height: rows * rowH }}>
      {visible}
    </div>
  );
}

function VirtualList({
  items,
  cards,
  knownSet,
  query,
}: {
  items: WordRef[];
  cards: Record<string, { s: number; st: number }>;
  knownSet: Set<string>;
  query: string;
}) {
  const atlas = useAtlas();
  const accent = useStore((s) => s.settings.accent);
  const box = useRef<HTMLDivElement>(null);
  const rowH = 68;
  const [a, b] = useWindowRange(box, rowH, items.length, 8);
  return (
    <div ref={box} className="vlist" style={{ height: items.length * rowH }}>
      {items.slice(a, b).map((w, i) => {
        const card = cards[w.id];
        const dotState =
          knownSet.has(w.id) || (card && card.st === 2 && card.s >= 21)
            ? "is-mastered"
            : card
              ? "is-learning"
              : "";
        return (
          <div
            key={w.id}
            className="row"
            style={{ transform: `translateY(${(a + i) * rowH}px)` }}
            onClick={() => openWord(w.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && openWord(w.id)}
          >
            <Illustration
              src={atlas.img(w, "thumb")}
              word={w.word}
              topic={w.topic}
              className="row-art"
            />
            <span className="row-word" lang="en">
              {w.word}
            </span>
            <span className="row-ipa ipa">{w.ipa}</span>
            <span className="row-zh">{glossFor(w, query)}</span>
            <span className={`row-dot ${dotState}`} />
            <Speak
              url={atlas.audio(w, accent)}
              text={w.word}
              accent={accent}
              size="sm"
            />
          </div>
        );
      })}
    </div>
  );
}
