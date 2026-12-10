import { ArrowRight, Check, Lightbulb, RotateCcw, Share2, Volume2, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { prefetch, useAtlas, useEntry } from "../atlas/context";
import type { Entry, WordRef } from "../atlas/types";
import { play, stopAudio } from "../lib/audio";
import { burst } from "../lib/burst";
import { diffSpelling } from "../lib/diff";
import { cue } from "../lib/sound";
import { go } from "../lib/router";
import { accepts, spellingsOf } from "../lib/spelling";
import { gap, normalize } from "../lib/text";
import { clampSpellInput } from "../lib/typing";
import { answer, advance, applySpellSetting, buildSession, gradeFor, sanitizeSession, sessionStats } from "../store/session";
import { Rating } from "../store/srs";
import { store, useStore, type ActiveSession, type QuizKind, type Step } from "../store/store";
import { EntryView, Highlight } from "../ui/EntryView";
import { Illustration } from "../ui/Illustration";
import { AmbiencePicker } from "../ui/Ambience";
import { Ring } from "../ui/Ring";
import { Speak } from "../ui/Speak";
import { shareSession } from "../ui/shareSession";
import { useSpellSlotReorder } from "../ui/useSpellSlotReorder";

const Galaxy = lazy(() => import("../galaxy/Galaxy").then((m) => ({ default: m.Galaxy })));

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="learn-error panel" role="alert">
      <p className="eyebrow">加载失败</p>
      <h2>词条暂时没加载出来</h2>
      <p className="muted">请检查网络连接后重试，当前学习进度已安全保存。</p>
      <div className="learn-error-actions">
        <button className="btn btn-primary" onClick={onRetry}>
          <RotateCcw size={17} /> 重试
        </button>
        <button className="btn btn-ghost" onClick={() => go({ page: "today" })}>
          返回今日
        </button>
      </div>
    </div>
  );
}

export function Learn() {
  const atlas = useAtlas();
  const session = useStore((s) => s.progress.session);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const { progress, settings } = store.get();
    if (progress.session) {
      const clean = sanitizeSession(atlas, progress.session);
      if (!clean) {
        const s = buildSession(atlas, { ...progress, session: null }, settings);
        if (!s.steps.length) {
          store.progress((p) => ({ ...p, session: null }));
          go({ page: "today" }, null, true);
          return;
        }
        store.progress((p) => ({ ...p, session: s }));
        return;
      }
      const nextProgress = applySpellSetting(atlas, { ...progress, session: clean }, settings);
      if (nextProgress.session !== progress.session) {
        store.progress((p) => ({ ...p, session: nextProgress.session }));
      }
      return;
    }
    const s = buildSession(atlas, progress, settings);
    if (!s.steps.length) {
      go({ page: "today" }, null, true);
      return;
    }
    store.progress((p) => ({ ...p, session: s }));
  }, [atlas]);

  const ids = useMemo(() => {
    if (!session) return [];
    const fromCurrent = session.steps.slice(Math.max(0, session.index)).map((s) => s.id);
    const all = session.steps.map((s) => s.id);
    return [...new Set([...fromCurrent, ...all])].filter((id) => atlas.byId.has(id));
  }, [atlas, session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ids.length) return;
    let live = true;
    setReady(false);
    setLoadError(false);
    // Load the active chunk before rendering, the rest in the background.
    prefetch(atlas, ids.slice(0, 6))
      .then((loaded) => {
        if (!live) return;
        if (!loaded[0]) {
          setLoadError(true);
          return;
        }
        setReady(true);
        void prefetch(atlas, ids.slice(6));
      })
      .catch(() => {
        if (live) setLoadError(true);
      });
    return () => {
      live = false;
    };
  }, [atlas, ids, attempt]);

  useEffect(() => () => stopAudio(), []);

  if (session && (session.finished || session.index >= session.steps.length)) return <Summary session={session} />;
  if (loadError) {
    return (
      <div className="learn learn-loading">
        <LoadError
          onRetry={() => {
            setLoadError(false);
            setAttempt((a) => a + 1);
          }}
        />
      </div>
    );
  }
  if (!session || !ready || !atlas.byId.has(session.steps[session.index].id)) {
    return (
      <div className="learn learn-loading">
        <span className="spinner" />
      </div>
    );
  }
  return <Runner session={session} />;
}

function Runner({ session }: { session: ActiveSession }) {
  const [stepRetry, setStepRetry] = useState(0);
  const step = session.steps[session.index];
  const total = session.steps.length;
  const exit = () => {
    stopAudio();
    go({ page: "today" });
  };
  const retryStep = () => setStepRetry((k) => k + 1);
  return (
    <div className="learn">
      <header className="learn-top">
        <button className="icon-btn" onClick={exit} aria-label="暂停并返回">
          <X size={22} />
        </button>
        <div className="learn-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={session.index}>
          <span style={{ width: `${(session.index / total) * 100}%` }} />
        </div>
        <span className="learn-count">
          {session.index + 1}
          <small>/{total}</small>
        </span>
        <AmbiencePicker />
      </header>
      <main className="learn-stage" key={`${session.id}-${session.index}-${stepRetry}`}>
        {step.kind === "intro" ? (
          <Intro step={step} onRetry={retryStep} />
        ) : (
          <Quiz step={step as Step & { kind: QuizKind }} session={session} onRetry={retryStep} />
        )}
      </main>
    </div>
  );
}

function useStepTimer() {
  const t = useRef(performance.now());
  return () => (performance.now() - t.current) / 1000;
}

function Intro({ step, onRetry }: { step: Step; onRetry: () => void }) {
  const atlas = useAtlas();
  const { entry, error } = useEntry(step.id);
  const settings = useStore((s) => s.settings);
  const elapsed = useStepTimer();
  useEffect(() => {
    if (entry && settings.autoplay) void play(atlas.audio(entry, settings.accent), entry.w, settings.accent);
  }, [entry, atlas, settings.autoplay, settings.accent]);
  const next = useCallback(() => {
    stopAudio();
    if (store.get().settings.sfx) void cue("flip");
    advance(elapsed());
  }, [elapsed]);
  useKeys(entry ? { Enter: next, " ": next } : {});
  if (error) return <LoadError onRetry={onRetry} />;
  if (!entry) return <span className="spinner" />;
  return (
    <div className="intro">
      <p className="stage-label">
        <span className="dot dot-new" /> 初次见面
      </p>
      <EntryView entry={entry} mode="intro" />
      <footer className="learn-actions">
        <button className="btn btn-primary btn-xl" onClick={next} autoFocus>
          认识了 <ArrowRight size={20} />
        </button>
        <span className="hint-keys">
          <kbd>Enter</kbd> 继续
        </span>
      </footer>
    </div>
  );
}

const KIND_LABEL: Record<QuizKind, string> = {
  meaning: "它是什么意思？",
  picture: "看图，补全这句话",
  listen: "听，是哪个词？",
  spell: "拼出这个词",
};

function Quiz({ step, session, onRetry }: { step: Step & { kind: QuizKind }; session: ActiveSession; onRetry: () => void }) {
  const atlas = useAtlas();
  const ref = atlas.byId.get(step.id)!;
  const { entry, error } = useEntry(step.id);
  const settings = useStore((s) => s.settings);
  const pending = session.pending;
  const elapsed = useStepTimer();
  const [hints, setHints] = useState(0);
  const spellInputRef = useRef<HTMLInputElement>(null);
  const focusSpellInput = useCallback(() => {
    if (!pending) spellInputRef.current?.focus({ preventScroll: true });
  }, [pending]);
  const options = useMemo(() => (step.options ?? []).map((id) => atlas.byId.get(id)!).filter(Boolean), [atlas, step.options]);

  const submit = useCallback(
    (value: string, correct: boolean) => {
      if (pending) return;
      const ms = elapsed() * 1000;
      if (correct) {
        const el = document.querySelector<HTMLElement>(step.kind === "spell" ? ".slots" : `[data-option="${value}"]`);
        const r = el?.getBoundingClientRect();
        if (r) burst(r.left + r.width / 2, r.top + r.height / 2);
      }
      if (settings.sfx) void cue(correct ? "correct" : "wrong");
      answer(atlas, step, correct, gradeFor(step.kind, correct, ms, hints > 0), value);
      if (entry) void play(atlas.audio(entry, settings.accent), entry.w, settings.accent);
    },
    [pending, elapsed, settings, atlas, step, hints, entry],
  );

  const next = useCallback(() => {
    stopAudio();
    advance(elapsed());
  }, [elapsed]);

  useEffect(() => {
    if (step.kind === "listen" && entry && !pending) void play(atlas.audio(entry, settings.accent), entry.w, settings.accent);
  }, [step.kind, entry, atlas, settings.accent, pending]);

  const keys: Record<string, () => void> = {};
  if (entry) {
    if (pending) {
      keys.Enter = next;
      keys[" "] = next;
    } else if (step.kind !== "spell") {
      options.forEach((o, i) => (keys[String(i + 1)] = () => submit(o.id, o.id === ref.id)));
    }
  }
  useKeys(keys);

  if (error) return <LoadError onRetry={onRetry} />;
  if (!entry) return <span className="spinner" />;
  const sentence = entry.ex[0] ? gap(entry.ex[0].en, entry.w) : null;

  return (
    <div className={`quiz quiz-${step.kind} ${pending ? (pending.correct ? "is-right" : "is-wrong") : ""}`}>
      <p className="stage-label">
        <span className={`dot ${step.retry ? "dot-retry" : "dot-review"}`} />
        {step.retry ? "再见一面 · " : ""}
        {KIND_LABEL[step.kind]}
      </p>

      <section className="prompt">
        {step.kind === "meaning" && (
          <div className="prompt-word">
            <h2 className="headword" lang="en">
              {entry.w}
            </h2>
            <Speak url={atlas.audio(entry, settings.accent)} text={entry.w} accent={settings.accent} label={<span className="ipa">{settings.accent === "us" ? entry.us || entry.uk : entry.uk || entry.us}</span>} />
          </div>
        )}
        {step.kind === "picture" && (
          <div className="prompt-picture">
            <Illustration src={atlas.img(entry)} word={entry.w} topic={ref.topic} eager />
            <p className="cloze" lang="en">
              {sentence ? (
                <>
                  {sentence.before}
                  <span className="blank">{pending ? sentence.hidden : "　　　"}</span>
                  {sentence.after}
                </>
              ) : (
                entry.senses[0].zh
              )}
            </p>
            {sentence && pending && <p className="cloze-zh">{entry.ex[0].zh}</p>}
          </div>
        )}
        {step.kind === "listen" && (
          <div className="prompt-listen">
            <button className="listen-orb" onClick={() => play(atlas.audio(entry, settings.accent), entry.w, settings.accent)} aria-label="再听一遍">
              <Volume2 size={40} strokeWidth={1.6} />
              <span />
            </button>
            <button className="link" onClick={() => play(atlas.audio(entry, settings.accent), entry.w, settings.accent, 0.7)}>
              慢速再听
            </button>
          </div>
        )}
        {step.kind === "spell" && <SpellPrompt entry={entry} refw={ref} hints={hints} onSpeak={focusSpellInput} />}
      </section>

      {step.kind === "spell" ? (
        <SpellInput entry={entry} pending={pending} hints={hints} inputRef={spellInputRef} onHint={() => setHints((h) => Math.min(entry.w.length - 1, h + 1))} onSubmit={(v) => submit(v, accepts(v, entry.w))} />
      ) : (
        <ul className={`options ${step.kind === "meaning" ? "options-zh" : "options-en"}`}>
          {options.map((o, i) => {
            const isAnswer = o.id === ref.id;
            const chosen = pending?.value === o.id;
            const cls = pending ? (isAnswer ? "is-answer" : chosen ? "is-chosen" : "is-dim") : "";
            return (
              <li key={o.id}>
                <button className={`option ${cls}`} data-option={o.id} onClick={() => submit(o.id, isAnswer)} disabled={!!pending}>
                  <kbd>{i + 1}</kbd>
                  <span lang={step.kind === "meaning" ? "zh" : "en"}>{step.kind === "meaning" ? o.zh : o.word}</span>
                  {pending && isAnswer && <Check size={20} className="option-mark" />}
                  {pending && chosen && !isAnswer && <X size={20} className="option-mark" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {pending && <Feedback entry={entry} refw={ref} correct={pending.correct} onNext={next} />}
    </div>
  );
}

function SpellPrompt({ entry, refw, hints, onSpeak }: { entry: Entry; refw: WordRef; hints: number; onSpeak?: () => void }) {
  const atlas = useAtlas();
  const accent = useStore((s) => s.settings.accent);
  const sentence = entry.ex[0] ? gap(entry.ex[0].en, entry.w) : null;
  void hints;
  return (
    <div className="prompt-spell">
      <Illustration src={atlas.img(entry)} word={entry.w} topic={refw.topic} eager className="spell-art" />
      <div>
        <p className="spell-zh">
          <span className="pos">{entry.senses[0].pos}</span> {entry.senses[0].zh}
        </p>
        {sentence && (
          <p className="cloze cloze-sm" lang="en">
            {sentence.before}
            <span className="blank">　　　</span>
            {sentence.after}
          </p>
        )}
        <Speak url={atlas.audio(entry, accent)} text={entry.w} accent={accent} size="sm" label="听发音" onPlay={onSpeak} />
      </div>
    </div>
  );
}

function SpellDiffView({ typed, expected }: { typed: string; expected: string }) {
  const diff = useMemo(() => diffSpelling(typed, expected), [typed, expected]);
  return (
    <div className="spell-diff" aria-label="拼写对比">
      <div className="spell-diff-row">
        <span className="spell-diff-label">你的拼写</span>
        <span className="spell-diff-word" lang="en">
          {diff.typed.length ? (
            diff.typed.map((tok, i) => (
              <span key={i} className={`diff-ch diff-${tok.kind}`}>
                {tok.ch}
              </span>
            ))
          ) : (
            <span className="muted">（未输入）</span>
          )}
        </span>
      </div>
      <div className="spell-diff-row">
        <span className="spell-diff-label">正确拼写</span>
        <span className="spell-diff-word" lang="en">
          {diff.expected.map((tok, i) => (
            <span key={i} className={`diff-ch diff-${tok.kind}`}>
              {tok.ch}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

function SpellInput({ entry, pending, hints, inputRef, onHint, onSubmit }: { entry: Entry; pending?: { correct: boolean; value: string }; hints: number; inputRef?: React.RefObject<HTMLInputElement | null>; onHint: () => void; onSubmit: (v: string) => void }) {
  const [value, setValue] = useState("");
  const reorder = useCallback((from: number, to: number) => {
    setValue((current) => {
      const letters = Array.from(current);
      if (from >= letters.length || to >= letters.length) return current;
      const [letter] = letters.splice(from, 1);
      letters.splice(to, 0, letter);
      return letters.join("");
    });
  }, []);
  const { slotsRef, drag } = useSpellSlotReorder(!pending, reorder);
  const fallbackRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? fallbackRef;
  const target = entry.w;
  const maxTarget = useMemo(
    () => spellingsOf(normalize(target)).reduce((longest, alt) => (Array.from(alt).length > Array.from(longest).length ? alt : longest), target),
    [target],
  );
  const prefix = target.slice(0, hints);
  useEffect(() => {
    if (hints && !normalize(value).startsWith(normalize(prefix))) setValue(prefix);
    input.current?.focus();
  }, [hints]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = pending ? pending.value : value;
  const shownChars = Array.from(shown);
  const targetChars = Array.from(target);
  const slotCount = pending?.correct ? Math.max(1, shownChars.length) : Math.max(targetChars.length, shownChars.length);
  return (
    <form
      className="spell"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && value.trim()) onSubmit(value);
      }}
    >
      {pending && !pending.correct ? (
        <SpellDiffView typed={pending.value} expected={target} />
      ) : (
        <div ref={slotsRef} className="slots" aria-hidden="true" onClick={() => input.current?.focus()}>
          {Array.from({ length: slotCount }, (_, i) => {
            const ch = pending?.correct ? shownChars[i] : targetChars[i] ?? shownChars[i] ?? "";
            const typed = shownChars[i];
            return (
              <span
                key={i}
                className={`slot ${ch === " " ? "slot-space" : ""} ${typed !== undefined ? (pending ? "is-ok" : "is-filled") : ""} ${!pending && i === shownChars.length ? "is-caret" : ""}`}
                data-reorder={drag?.from === i ? "source" : drag?.to === i ? "target" : undefined}
              >
                {typed ?? ""}
              </span>
            );
          })}
        </div>
      )}
      <input
        ref={input}
        className="spell-input"
        value={shown}
        onChange={(e) => !pending && setValue(clampSpellInput(e.target.value, maxTarget))}
        autoFocus
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label={`拼写，${target.length} 个字符`}
        readOnly={!!pending}
      />
      {!pending && (
        <>
          <p className="spell-reorder-help muted">长按已输入的字母，拖到要放的位置。</p>
          <div className="spell-actions">
            <button type="button" className="btn btn-ghost" onClick={onHint} disabled={hints >= target.length - 1}>
              <Lightbulb size={17} /> 提示字母
            </button>
            <button type="submit" className="btn btn-primary" disabled={!value.trim()}>
              确认 <kbd>Enter</kbd>
            </button>
          </div>
        </>
      )}
    </form>
  );
}

function Feedback({ entry, refw, correct, onNext }: { entry: Entry; refw: WordRef; correct: boolean; onNext: () => void }) {
  const atlas = useAtlas();
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => btn.current?.focus({ preventScroll: true }), []);
  return (
    <div className={`feedback ${correct ? "is-right" : "is-wrong"}`} role="status">
      <div className="feedback-inner">
        <Illustration src={atlas.img(entry, "thumb")} word={entry.w} topic={refw.topic} className="feedback-art" />
        <div className="feedback-text">
          <p className="feedback-verdict">{correct ? "答对了" : "没关系，记住它"}</p>
          <p className="feedback-word">
            <b lang="en">{entry.w}</b>
            <span className="ipa">{entry.uk || entry.us}</span>
          </p>
          <p className="feedback-zh">
            {entry.senses
              .slice(0, 2)
              .map((s) => `${s.pos} ${s.zh}`)
              .join("　")}
          </p>
          {entry.ex[0] && (
            <p className="feedback-ex" lang="en">
              <Highlight text={entry.ex[0].en} word={entry.w} />
            </p>
          )}
        </div>
        <button ref={btn} className={`btn btn-xl ${correct ? "btn-sage" : "btn-terra"}`} onClick={onNext}>
          继续 <ArrowRight size={20} />
        </button>
      </div>
    </div>
  );
}

function Summary({ session }: { session: ActiveSession }) {
  const atlas = useAtlas();
  useEffect(() => {
    if (store.get().settings.sfx) void cue("complete");
  }, []);
  const stats = sessionStats(session);
  const words = [...new Set(session.steps.map((s) => s.id))].map((id) => atlas.byId.get(id)!).filter(Boolean);
  const wrong = words.filter((w) => session.graded[w.id] === Rating.Again);
  const minutes = Math.max(1, Math.round(((session.finished ?? Date.now()) - session.started) / 60000));
  const done = () => {
    store.progress((p) => ({ ...p, session: null }));
    go({ page: "today" });
  };
  const again = () => {
    const { progress, settings } = store.get();
    store.progress((p) => ({ ...p, session: buildSession(atlas, progress, settings, { ids: wrong.map((w) => w.id) }) }));
  };
  return (
    <div className="learn summary">
      <div className="summary-card">
        <div className="summary-sky">
          <Suspense fallback={<div className="galaxy galaxy-mini" aria-hidden="true" />}>
            <Galaxy mode="mini" highlight={words.map((w) => w.id)} ignite />
          </Suspense>
          <p>今天点亮了 {words.length} 颗星</p>
        </div>
        <p className="eyebrow">这一程结束了</p>
        <h1 className="display">{stats.accuracy >= 90 ? "漂亮的一程。" : stats.accuracy >= 60 ? "稳稳向前。" : "错过的，会再相遇。"}</h1>
        <div className="summary-stats">
          <Ring value={stats.accuracy / 100} size={128} tone={stats.accuracy >= 60 ? "sage" : "terra"}>
            <b>{stats.accuracy}%</b>
            <small>首次正确</small>
          </Ring>
          <dl>
            <div>
              <dt>新词</dt>
              <dd>{session.newIds.length}</dd>
            </div>
            <div>
              <dt>复习</dt>
              <dd>{session.reviewIds.length}</dd>
            </div>
            <div>
              <dt>用时</dt>
              <dd>
                {minutes}
                <small>分钟</small>
              </dd>
            </div>
          </dl>
        </div>
        <ul className="summary-words">
          {words.map((w) => (
            <li key={w.id} className={session.graded[w.id] === Rating.Again ? "is-wrong" : ""}>
              <Illustration src={atlas.img(w, "thumb")} word={w.word} topic={w.topic} />
              <span lang="en">{w.word}</span>
              <small>{w.zh}</small>
            </li>
          ))}
        </ul>
        <p className="summary-note">FSRS 已为每个词排好下次相遇的时间。答错的词，会更早回来。</p>
        <div className="summary-actions">
          {wrong.length > 0 && (
            <button className="btn btn-ghost" onClick={again}>
              <RotateCcw size={18} /> 再练 {wrong.length} 个错词
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => shareSession(atlas, session)}>
            <Share2 size={18} /> 分享成绩卡
          </button>
          <button className="btn btn-primary btn-xl" onClick={done} ref={(b) => b?.focus({ preventScroll: true })}>
            完成 <ArrowRight size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Page-level shortcuts that ignore typing in inputs (except Enter, which forms handle). */
export function useKeys(map: Record<string, () => void>) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA";
      if (typing && !(e.key === "Enter" && (t as HTMLInputElement).readOnly)) return;
      if (t.tagName === "BUTTON" && (e.key === "Enter" || e.key === " ")) return;
      const fn = ref.current[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}
