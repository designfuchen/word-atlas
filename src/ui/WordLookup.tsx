import { X } from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useAtlas } from "../atlas/context";
import type { Atlas, WordRef } from "../atlas/types";
import { openWord } from "../lib/router";
import { BASE_FORM, splitHighlight } from "../lib/text";
import { useStore } from "../store/store";
import "../styles/lookup.css";
import { Speak } from "./Speak";

/** Module-level registry so at most one WordLookup popover is open at a time across sentences. */
const dismissRegistry = new Set<() => void>();
function dismissOtherLookups(except?: () => void) {
  dismissRegistry.forEach((fn) => {
    if (fn !== except) fn();
  });
}

function stripDoubleFinal(stem: string): string | null {
  if (stem.length < 3) return null;
  const last = stem[stem.length - 1];
  const prev = stem[stem.length - 2];
  if (last === prev && /[bcdfghjklmnpqrstvwxyz]/.test(last)) {
    return stem.slice(0, -1);
  }
  return null;
}

/**
 * Look up an English surface token in `atlas.byWord`, trying exact lowercase,
 * irregular base forms, and common English inflection stems.
 */
export function lookupWordInAtlas(
  atlas: Pick<Atlas, "byWord">,
  token: string,
  excludeId?: string,
): WordRef | null {
  const lower = token.trim().toLowerCase();
  if (!lower) return null;

  const tryHit = (candidate: string | undefined | null): WordRef | null => {
    if (!candidate) return null;
    const hit = atlas.byWord.get(candidate);
    if (!hit || hit.id === excludeId) return null;
    return hit;
  };

  // 1. Exact lowercase
  const exact = tryHit(lower);
  if (exact) return exact;

  // 2. Irregular base form ("taught" -> "teach", "children" -> "child")
  const irregular = tryHit(BASE_FORM.get(lower));
  if (irregular) return irregular;

  if (lower.length < 3) return null;

  // 3. Inflection stem fallbacks: -ies->y, -ied->y, -ing, -ed/-d, -es, -s
  const candidates: string[] = [];
  if (lower.length >= 4 && lower.endsWith("ies")) {
    candidates.push(`${lower.slice(0, -3)}y`);
  }
  if (lower.length >= 4 && lower.endsWith("ied")) {
    candidates.push(`${lower.slice(0, -3)}y`);
  }
  if (lower.length >= 5 && lower.endsWith("ing")) {
    const stem = lower.slice(0, -3);
    candidates.push(stem, `${stem}e`);
    const undoubled = stripDoubleFinal(stem);
    if (undoubled) candidates.push(undoubled);
  }
  if (lower.length >= 4 && lower.endsWith("ed")) {
    const stemD = lower.slice(0, -1); // e.g. lived -> live
    const stemEd = lower.slice(0, -2); // e.g. played -> play
    candidates.push(stemD, stemEd);
    const undoubled = stripDoubleFinal(stemEd);
    if (undoubled) candidates.push(undoubled);
  } else if (lower.length >= 4 && lower.endsWith("d")) {
    candidates.push(lower.slice(0, -1));
  }
  if (lower.length >= 4 && lower.endsWith("es")) {
    candidates.push(lower.slice(0, -1), lower.slice(0, -2));
  } else if (lower.endsWith("s") && !lower.endsWith("ss")) {
    candidates.push(lower.slice(0, -1));
  }

  for (const c of candidates) {
    const hit = tryHit(c);
    if (hit) return hit;
  }
  return null;
}

type Segment =
  | { kind: "text"; text: string }
  | { kind: "mark"; text: string }
  | { kind: "word"; text: string; ref: WordRef; key: string };

function tokenizeSegment(
  text: string,
  atlas: Pick<Atlas, "byWord">,
  excludeId: string,
  prefix: string,
): Segment[] {
  const out: Segment[] = [];
  const parts = text.split(/([A-Za-z]+(?:-[A-Za-z]+)*)/g);
  let idx = 0;
  for (const part of parts) {
    if (!part) continue;
    if (/^[A-Za-z]/.test(part)) {
      const whole = lookupWordInAtlas(atlas, part, excludeId);
      if (whole) {
        out.push({
          kind: "word",
          text: part,
          ref: whole,
          key: `${prefix}-${idx++}`,
        });
        continue;
      }
      if (part.includes("-")) {
        const subParts = part.split(/(-)/g);
        for (const sub of subParts) {
          if (!sub) continue;
          if (/^[A-Za-z]/.test(sub)) {
            const subHit = lookupWordInAtlas(atlas, sub, excludeId);
            if (subHit) {
              out.push({
                kind: "word",
                text: sub,
                ref: subHit,
                key: `${prefix}-${idx++}`,
              });
              continue;
            }
          }
          out.push({ kind: "text", text: sub });
        }
        continue;
      }
    }
    out.push({ kind: "text", text: part });
  }
  return out;
}

interface ActiveLookup {
  key: string;
  ref: WordRef;
  anchor: HTMLElement;
}

function WordLookupPopover({
  refw,
  anchor,
  onClose,
}: {
  refw: WordRef;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const atlas = useAtlas();
  const accent = useStore((s) => s.settings.accent);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const cefr = atlas.cefr[refw.cefr];

  const updatePos = useCallback(() => {
    const pop = popRef.current;
    if (!anchor.isConnected) {
      onClose();
      return;
    }
    const r = anchor.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) {
      onClose();
      return;
    }
    const pw = pop?.offsetWidth || Math.min(304, window.innerWidth - 24);
    const ph = pop?.offsetHeight || 168;
    const margin = 12;
    const gap = 8;

    let left = r.left + r.width / 2 - pw / 2;
    left = Math.max(margin, Math.min(window.innerWidth - pw - margin, left));

    const spaceBelow = window.innerHeight - r.bottom - margin;
    const spaceAbove = r.top - margin;
    const top =
      spaceBelow >= ph + gap || spaceBelow >= spaceAbove
        ? Math.min(window.innerHeight - ph - margin, r.bottom + gap)
        : Math.max(margin, r.top - ph - gap);

    setPos({ top: Math.round(top), left: Math.round(left) });
  }, [anchor, onClose]);

  useLayoutEffect(() => {
    updatePos();
  }, [updatePos, refw.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", updatePos, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", updatePos);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", updatePos, true);
      window.removeEventListener("resize", updatePos);
    };
  }, [anchor, onClose, updatePos]);

  const card = (
    <div
      ref={popRef}
      className="lookup-pop"
      role="dialog"
      aria-label={`${refw.word} 速查`}
      style={
        pos
          ? { top: pos.top, left: pos.left }
          : { top: -9999, left: -9999, visibility: "hidden" }
      }
    >
      <div className="lookup-pop-head">
        <span className="lookup-pop-word" lang="en">
          {refw.word}
        </span>
        {cefr && <span className={`chip chip-level lv-${cefr}`}>{cefr}</span>}
        <button
          type="button"
          className="lookup-pop-close"
          onClick={onClose}
          aria-label="关闭速查"
          title="关闭"
        >
          <X size={15} />
        </button>
      </div>
      <div className="lookup-pop-phonetic">
        {refw.ipa && <span className="lookup-pop-ipa ipa">{refw.ipa}</span>}
        <Speak
          url={atlas.audio(refw, accent)}
          text={refw.word}
          accent={accent}
          size="sm"
        />
      </div>
      <p className="lookup-pop-zh">{refw.zh}</p>
      <div className="lookup-pop-foot">
        <button
          type="button"
          className="lookup-pop-open"
          onClick={() => {
            onClose();
            openWord(refw.id);
          }}
        >
          打开完整词卡 →
        </button>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(card, document.body)
    : null;
}

/**
 * Renders an English example sentence with `<mark>` preserved on the entry's own headword
 * and subtle inline lookup triggers for other words present in the atlas.
 */
export function InteractiveSentence({
  text,
  word,
  entryId,
}: {
  text: string;
  word: string;
  entryId: string;
}) {
  const atlas = useAtlas();
  const [active, setActive] = useState<ActiveLookup | null>(null);

  const close = useCallback(() => setActive(null), []);

  useEffect(() => {
    dismissRegistry.add(close);
    return () => {
      dismissRegistry.delete(close);
    };
  }, [close]);

  // Close popover if the entry changes.
  useEffect(() => {
    setActive(null);
  }, [entryId, text]);

  const segments = useMemo<Segment[]>(() => {
    const parts = splitHighlight(text, word);
    if (!parts) return tokenizeSegment(text, atlas, entryId, "s");
    return [
      ...tokenizeSegment(parts[0], atlas, entryId, "a"),
      { kind: "mark", text: parts[1] },
      ...tokenizeSegment(parts[2], atlas, entryId, "b"),
    ];
  }, [text, word, atlas, entryId]);

  const handleClick = (
    seg: Extract<Segment, { kind: "word" }>,
    el: HTMLElement,
  ) => {
    if (active?.key === seg.key) {
      setActive(null);
      return;
    }
    dismissOtherLookups(close);
    setActive({ key: seg.key, ref: seg.ref, anchor: el });
  };

  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === "text") return <Fragment key={i}>{seg.text}</Fragment>;
        if (seg.kind === "mark") return <mark key={i}>{seg.text}</mark>;
        const isOpen = active?.key === seg.key;
        return (
          <button
            key={seg.key}
            type="button"
            className={`lookup-word ${isOpen ? "is-open" : ""}`}
            aria-expanded={isOpen}
            aria-haspopup="dialog"
            onClick={(e) => handleClick(seg, e.currentTarget)}
          >
            {seg.text}
          </button>
        );
      })}
      {active && (
        <WordLookupPopover
          refw={active.ref}
          anchor={active.anchor}
          onClose={close}
        />
      )}
    </>
  );
}
