import {
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Lightbulb,
  Share2,
} from "lucide-react";
import { useEffect } from "react";
import type { Entry, WordRef } from "../atlas/types";
import { useAtlas } from "../atlas/context";
import { splitHighlight, splitPair } from "../lib/text";
import { formatInterval, isMastered } from "../store/srs";
import { isKnown, toggleBookmark, toggleKnown, useStore } from "../store/store";
import { Illustration } from "./Illustration";
import { Speak } from "./Speak";
import { shareWord } from "./share";
import { toast } from "./Toast";
import { openWord } from "../lib/router";
import { InteractiveSentence } from "./WordLookup";

const DEFAULT_TITLE = "词光 Word Atlas · 一词一画，点亮雅思";

export function Highlight({ text, word }: { text: string; word: string }) {
  const parts = splitHighlight(text, word);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts[0]}
      <mark>{parts[1]}</mark>
      {parts[2]}
    </>
  );
}

export function Pronounce({
  entry,
  refw,
}: {
  entry: Entry;
  refw: WordRef | Entry;
}) {
  const atlas = useAtlas();
  const accent = useStore((s) => s.settings.accent);
  const both = entry.uk && entry.us && entry.uk !== entry.us;
  const items: ["uk" | "us", string, string][] = both
    ? [
        ["uk", "英", entry.uk],
        ["us", "美", entry.us],
      ]
    : [[accent, accent === "uk" ? "英" : "美", entry.uk || entry.us]];
  if (!both && items[0][2] === "") return null;
  return (
    <div className="pron">
      {(accent === "us" ? [...items].reverse() : items).map(
        ([acc, label, ipa]) => (
          <Speak
            key={acc}
            url={atlas.audio(refw, acc)}
            text={entry.w}
            accent={acc}
            size="sm"
            label={
              <>
                <em>{label}</em>
                <span className="ipa">{ipa}</span>
              </>
            }
          />
        ),
      )}
    </div>
  );
}

export function EntryView({
  entry,
  mode = "detail",
  eager = true,
}: {
  entry: Entry;
  mode?: "detail" | "intro" | "reveal";
  eager?: boolean;
}) {
  const atlas = useAtlas();
  const ref = atlas.byId.get(entry.id);
  const card = useStore((s) => s.progress.cards[entry.id]);
  const saved = useStore((s) => s.progress.bookmarks.includes(entry.id));
  const known = useStore((s) => isKnown(s.progress, entry.id));
  const accent = useStore((s) => s.settings.accent);
  const firstZh = entry.senses[0]?.zh ?? "";

  useEffect(() => {
    if (mode !== "detail" || typeof document === "undefined") return;
    document.title = firstZh
      ? `${entry.w} (${firstZh}) · 词光 Word Atlas`
      : `${entry.w} · 词光 Word Atlas`;
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [mode, entry.w, firstZh]);

  const topicIdx = atlas.topics.findIndex((t) => t[0] === entry.topic);
  const topic = atlas.topics[topicIdx];
  const exUrls = [atlas.audio(entry, "ex"), atlas.audio(entry, "ex2")];
  const lookupRelation = (raw: string) => {
    const clean = raw.trim().toLowerCase();
    const hit =
      atlas.byWord.get(clean) ??
      atlas.byWord.get(
        raw
          .replace(/\s*\(.*\)\s*$/, "")
          .trim()
          .toLowerCase(),
      );
    return { label: raw, id: hit && hit.id !== entry.id ? hit.id : undefined };
  };
  const famLinks = entry.fam.map(lookupRelation);
  const synLinks = entry.syn.map(lookupRelation);
  const antLinks = entry.ant.map(lookupRelation);
  const status = known
    ? "已标熟"
    : card
      ? isMastered(card)
        ? "已掌握"
        : "学习中"
      : null;

  const handleToggleKnown = () => {
    const next = !known;
    toggleKnown(entry.id);
    toast(
      next
        ? `已标熟「${entry.w}」，后续学习将跳过`
        : `已取消「${entry.w}」标熟`,
      next ? "ok" : "info",
    );
  };

  return (
    <article className={`entry entry-${mode}`}>
      <div className="entry-art">
        <Illustration
          src={atlas.img(entry)}
          word={entry.w}
          topic={topicIdx}
          eager={eager}
          alt={`${entry.w} 插画`}
        />
      </div>
      <div className="entry-body">
        <header className="entry-head">
          <div className="entry-tags">
            <span className={`chip chip-level lv-${entry.cefr}`}>
              {entry.cefr}
            </span>
            {topic && <span className="chip">{topic[1]}</span>}
            {status && (
              <span
                className={`chip chip-status ${
                  status === "已标熟"
                    ? "is-known"
                    : status === "已掌握"
                      ? "is-done"
                      : ""
                }`}
              >
                {status}
              </span>
            )}
          </div>
          {mode === "detail" && (
            <div className="entry-actions">
              <button
                type="button"
                className={`icon-btn known-btn ${known ? "is-on" : ""}`}
                onClick={handleToggleKnown}
                aria-pressed={known}
                aria-label={known ? "取消标熟" : "标记为早就认识（跳过学习）"}
                title={known ? "取消标熟" : "标记为早就认识（跳过学习）"}
              >
                <CheckCircle2 size={19} />
              </button>
              <button
                type="button"
                className={`icon-btn ${saved ? "is-on" : ""}`}
                onClick={() => toggleBookmark(entry.id)}
                aria-pressed={saved}
                aria-label={saved ? "取消收藏" : "收藏"}
                title={saved ? "取消收藏" : "收藏"}
              >
                {saved ? <BookmarkCheck size={19} /> : <Bookmark size={19} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => shareWord(atlas, entry)}
                aria-label="生成分享卡片"
                title="生成分享卡片"
              >
                <Share2 size={19} />
              </button>
            </div>
          )}
        </header>
        {ref && (
          <p className="specimen">
            № {String(ref.order + 1).padStart(4, "0")}
            <i />
            Word Atlas
          </p>
        )}
        <h2 className="headword" lang="en">
          {entry.w}
        </h2>
        <Pronounce entry={entry} refw={ref ?? entry} />

        <ol className="senses">
          {entry.senses.map((s, i) => (
            <li key={i}>
              <span className="pos">{s.pos}</span>
              <span className="zh">{s.zh}</span>
              {s.en && (
                <span className="en" lang="en">
                  {s.en}
                </span>
              )}
            </li>
          ))}
        </ol>

        {entry.ex.length > 0 && (
          <section className="block">
            <h3 className="eyebrow">例句</h3>
            <ul className="examples">
              {entry.ex.map((x, i) => (
                <li key={i}>
                  {entry.ex.length > 1 && (
                    <span className={`ex-tag ${i ? "is-ielts" : ""}`}>
                      {i ? "雅思语境" : "日常"}
                    </span>
                  )}
                  <p className="ex-en" lang="en">
                    {mode === "detail" ? (
                      <InteractiveSentence
                        text={x.en}
                        word={entry.w}
                        entryId={entry.id}
                      />
                    ) : (
                      <Highlight text={x.en} word={entry.w} />
                    )}
                    <Speak
                      url={exUrls[i] ?? null}
                      text={x.en}
                      accent={i === 1 && exUrls[1] ? "us" : accent}
                      size="sm"
                      className="ex-speak"
                    />
                  </p>
                  <p className="ex-zh">{x.zh}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {entry.col.length > 0 && (
          <section className="block">
            <h3 className="eyebrow">常用搭配</h3>
            <ul className="collocations">
              {entry.col.map((c) => {
                const { en, zh } = splitPair(c);
                return (
                  <li key={c}>
                    <span lang="en">{en}</span>
                    {zh && <small>{zh}</small>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {(famLinks.length > 0 ||
          synLinks.length > 0 ||
          antLinks.length > 0) && (
          <section className="block relations">
            {famLinks.length > 0 && (
              <div>
                <h3 className="eyebrow">词族</h3>
                <p>
                  {famLinks.map((f) =>
                    f.id && mode === "detail" ? (
                      <button
                        type="button"
                        key={f.label}
                        className="link"
                        onClick={() => openWord(f.id!)}
                      >
                        {f.label}
                      </button>
                    ) : (
                      <span key={f.label}>{f.label}</span>
                    ),
                  )}
                </p>
              </div>
            )}
            {synLinks.length > 0 && (
              <div>
                <h3 className="eyebrow">近义</h3>
                <p>
                  {synLinks.map((s) =>
                    s.id && mode === "detail" ? (
                      <button
                        type="button"
                        key={s.label}
                        className="link"
                        onClick={() => openWord(s.id!)}
                      >
                        {s.label}
                      </button>
                    ) : (
                      <span key={s.label}>{s.label}</span>
                    ),
                  )}
                </p>
              </div>
            )}
            {antLinks.length > 0 && (
              <div>
                <h3 className="eyebrow">反义</h3>
                <p>
                  {antLinks.map((a) =>
                    a.id && mode === "detail" ? (
                      <button
                        type="button"
                        key={a.label}
                        className="link"
                        onClick={() => openWord(a.id!)}
                      >
                        {a.label}
                      </button>
                    ) : (
                      <span key={a.label}>{a.label}</span>
                    ),
                  )}
                </p>
              </div>
            )}
          </section>
        )}

        {entry.tip && (
          <aside className="tip">
            <Lightbulb size={17} strokeWidth={1.8} />
            <p>{entry.tip}</p>
          </aside>
        )}

        {entry.note && <p className="usage-note">用法提醒：{entry.note}</p>}

        {mode === "detail" && card && (
          <p className="memory-note">
            {card.due <= Date.now()
              ? "现在可以复习"
              : `下次复习 ${formatInterval(card.due - Date.now())}后`}{" "}
            · 记忆稳定度 {card.s < 1 ? "<1" : Math.round(card.s)} 天 · 已复习{" "}
            {card.reps} 次
          </p>
        )}
      </div>
    </article>
  );
}
