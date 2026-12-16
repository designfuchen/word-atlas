import { useEffect, useRef, useState } from "react";

const HOLD_MS = 350;
const MOVE_TOLERANCE = 8;

interface Drag {
  from: number;
  to: number;
}

interface Gesture {
  touchId: number;
  startX: number;
  startY: number;
  from: number;
  timer: number;
  lifted: boolean;
}

export function useSpellSlotReorder(enabled: boolean, onReorder: (from: number, to: number) => void) {
  const slotsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  useEffect(() => {
    const slots = slotsRef.current;
    if (!enabled || !slots) return;

    let gesture: Gesture | null = null;
    const reset = () => {
      if (!gesture) return;
      window.clearTimeout(gesture.timer);
      if (gesture.lifted) setDrag(null);
      gesture = null;
    };

    const filledSlotAt = (element: Element | null) => {
      const slot = element?.closest(".slot.is-filled");
      return slot?.parentElement === slots ? Array.from(slots.children).indexOf(slot) : -1;
    };

    const slotAtTouch = (touch: Touch) => filledSlotAt(document.elementFromPoint(touch.clientX, touch.clientY));

    const start = (event: TouchEvent) => {
      reset();
      if (event.touches.length !== 1) return;
      const from = filledSlotAt(event.target instanceof Element ? event.target : null);
      if (from === -1 || slots.querySelectorAll(".slot.is-filled").length < 2) return;
      const touch = event.changedTouches[0];
      const timer = window.setTimeout(() => {
        if (!gesture) return;
        gesture.lifted = true;
        setDrag({ from, to: from });
      }, HOLD_MS);
      gesture = { touchId: touch.identifier, startX: touch.clientX, startY: touch.clientY, from, timer, lifted: false };
    };

    const move = (event: TouchEvent) => {
      if (!gesture) return;
      const id = gesture.touchId;
      const touch = Array.from(event.touches).find(({ identifier }) => identifier === id);
      if (!touch || event.touches.length !== 1) {
        reset();
        return;
      }
      if (!gesture.lifted) {
        if (Math.hypot(touch.clientX - gesture.startX, touch.clientY - gesture.startY) > MOVE_TOLERANCE) reset();
        return;
      }
      // Cancel scrolling only after the hold, so a swipe over the same letters can still scroll.
      event.preventDefault();
      const to = slotAtTouch(touch);
      setDrag((current) => (current && current.to !== to ? { from: current.from, to } : current));
    };

    const end = (event: TouchEvent) => {
      if (!gesture) return;
      const id = gesture.touchId;
      const touch = Array.from(event.changedTouches).find(({ identifier }) => identifier === id);
      if (!touch) return;
      if (gesture.lifted) {
        event.preventDefault();
        const to = slotAtTouch(touch);
        if (to >= 0 && to !== gesture.from) onReorder(gesture.from, to);
      }
      reset();
    };

    const contextMenu = (event: MouseEvent) => {
      if (gesture?.lifted) event.preventDefault();
    };

    slots.addEventListener("touchstart", start, { passive: true });
    slots.addEventListener("touchmove", move, { passive: false });
    slots.addEventListener("touchend", end, { passive: false });
    slots.addEventListener("touchcancel", reset);
    slots.addEventListener("contextmenu", contextMenu);
    return () => {
      reset();
      slots.removeEventListener("touchstart", start);
      slots.removeEventListener("touchmove", move);
      slots.removeEventListener("touchend", end);
      slots.removeEventListener("touchcancel", reset);
      slots.removeEventListener("contextmenu", contextMenu);
    };
  }, [enabled, onReorder]);

  return { slotsRef, drag };
}
