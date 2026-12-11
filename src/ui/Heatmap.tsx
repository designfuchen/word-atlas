import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { dayKey, type DayStat } from "../store/store";

interface DayCell {
  kind: "day";
  key: string;
  col: number;
  r: number;
  n: number;
  mins: number;
  level: 0 | 1 | 2 | 3 | 4;
  isToday: boolean;
  label: string;
}

interface SpacerCell {
  kind: "spacer";
  key: string;
}

type GridSlot = DayCell | SpacerCell;

const TOTAL_DAYS = 91; // 13 weeks × 7 days
const DAY_OFFSETS = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 } as const;
const WEEKDAY_LABELS = ["", "一", "", "三", "", "五", ""];

function intensityLevel(reviews: number): 0 | 1 | 2 | 3 | 4 {
  if (reviews <= 0) return 0;
  if (reviews < 10) return 1;
  if (reviews < 25) return 2;
  if (reviews < 50) return 3;
  return 4;
}

function longestStreakOf(days: Record<string, DayStat>): number {
  const epochs: number[] = [];
  for (const [k, stat] of Object.entries(days)) {
    if (!stat || stat.r <= 0) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k);
    if (!m) continue;
    epochs.push(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  if (!epochs.length) return 0;
  epochs.sort((a, b) => a - b);
  let best = 1;
  let run = 1;
  for (let i = 1; i < epochs.length; i++) {
    const diff = epochs[i] - epochs[i - 1];
    if (diff === 86_400_000) {
      run += 1;
      if (run > best) best = run;
    } else if (diff > 86_400_000) {
      run = 1;
    }
  }
  return best;
}

export function Heatmap({ days }: { days: Record<string, DayStat> }) {
  const [tabKey, setTabKey] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [keyboardKey, setKeyboardKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const model = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayStr = dayKey(today);

    const start = new Date(today);
    start.setDate(today.getDate() - (TOTAL_DAYS - 1));

    const leadingPad = start.getDay();
    const trailingPad = 6 - today.getDay();
    const totalSlots = leadingPad + TOTAL_DAYS + trailingPad;
    const cols = totalSlots / 7;

    const slots: GridSlot[] = [];
    const byKey = new Map<string, DayCell>();
    const monthLabels: string[] = Array.from({ length: cols }, () => "");

    for (let i = 0; i < leadingPad; i++) {
      slots.push({ kind: "spacer", key: `pad-start-${i}` });
    }

    let activeDays = 0;
    let totalReviews = 0;

    for (let i = 0; i < TOTAL_DAYS; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = dayKey(d);
      const slotIndex = leadingPad + i;
      const col = Math.floor(slotIndex / 7);
      const stat = days[key];
      const r = stat?.r ?? 0;
      const n = stat?.n ?? 0;
      const mins = stat && stat.t > 0 ? Math.max(1, Math.round(stat.t / 60)) : 0;

      if (r > 0) activeDays += 1;
      totalReviews += r;

      if (i === 0) {
        monthLabels[col] = `${d.getMonth() + 1}月`;
      } else if (d.getDate() === 1) {
        if (col === 1 && monthLabels[0]) monthLabels[0] = "";
        monthLabels[col] = `${d.getMonth() + 1}月`;
      }

      const cell: DayCell = {
        kind: "day",
        key,
        col,
        r,
        n,
        mins,
        level: intensityLevel(r),
        isToday: key === todayStr,
        label: `${key}：答题 ${r} 次 · 新词 ${n} 个 · ${mins} 分钟`,
      };
      slots.push(cell);
      byKey.set(key, cell);
    }

    for (let i = 0; i < trailingPad; i++) {
      slots.push({ kind: "spacer", key: `pad-end-${i}` });
    }

    return {
      slots,
      byKey,
      todayStr,
      cols,
      monthLabels,
      activeDays,
      totalReviews,
      longestStreak: longestStreakOf(days),
    };
  }, [days]);

  const activeKey = hoverKey ?? keyboardKey ?? selectedKey;
  const activeCell = activeKey ? model.byKey.get(activeKey) : undefined;

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const offset = DAY_OFFSETS[event.key as keyof typeof DAY_OFFSETS];
    if (offset === undefined) return;
    event.preventDefault();
    const next = index + offset;
    if (Math.abs(offset) === 1 && Math.floor(index / 7) !== Math.floor(next / 7)) return;
    if (model.slots[next]?.kind !== "day") return;
    setHoverKey(null);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day-index="${next}"]`)?.focus();
  };

  return (
    <div className="starlight-heatmap">
      <div className="hm-head">
        <h3 className="eyebrow">90 天星光学习日历</h3>
        <ul className="hm-kpis" aria-label="近 90 天学习统计">
          <li>
            活跃 <strong>{model.activeDays}</strong> 天
          </li>
          <li>
            累计答题 <strong>{model.totalReviews.toLocaleString()}</strong> 次
          </li>
          <li>
            最长连胜 <strong>{model.longestStreak}</strong> 天
          </li>
        </ul>
      </div>

      <div className="hm-scroll">
        <div className="hm-board">
          <div className="hm-months" style={{ gridTemplateColumns: `repeat(${model.cols}, minmax(14px, 1fr))` }} aria-hidden="true">
            {model.monthLabels.map((m, idx) => (
              <span key={idx}>{m}</span>
            ))}
          </div>

          <div className="hm-weekdays" aria-hidden="true">
            {WEEKDAY_LABELS.map((w, idx) => (
              <span key={idx}>{w}</span>
            ))}
          </div>

          <div ref={gridRef} className="hm-grid" role="group" aria-label="过去 91 天每日学习热力图">
            {model.slots.map((slot, index) => {
              if (slot.kind === "spacer") {
                return <span key={slot.key} className="hm-spacer" aria-hidden="true" />;
              }
              const isActive = activeKey === slot.key;
              const align = slot.col <= 2 ? "is-left" : slot.col >= model.cols - 3 ? "is-right" : "";
              return (
                <div key={slot.key} className="hm-cell-wrap">
                  <button
                    type="button"
                    className={`hm-cell hm-l${slot.level} ${slot.isToday ? "is-today" : ""} ${isActive ? "is-active" : ""}`}
                    aria-label={slot.label}
                    aria-current={slot.isToday ? "date" : undefined}
                    aria-pressed={selectedKey === slot.key}
                    tabIndex={slot.key === (tabKey ?? model.todayStr) ? 0 : -1}
                    data-day-index={index}
                    title={slot.label}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") setHoverKey(slot.key);
                    }}
                    onPointerLeave={(event) => {
                      if (event.pointerType === "mouse") setHoverKey(null);
                    }}
                    onFocus={(event) => {
                      setTabKey(slot.key);
                      if (event.currentTarget.matches(":focus-visible")) setKeyboardKey(slot.key);
                    }}
                    onBlur={() => setKeyboardKey(null)}
                    onKeyDown={(event) => moveFocus(event, index)}
                    onClick={() => {
                      setTabKey(slot.key);
                      setSelectedKey((current) => (current === slot.key ? null : slot.key));
                    }}
                  />
                  {isActive && (
                    <span className={`hm-tooltip ${align}`} role="tooltip">
                      {slot.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="hm-foot">
        <output className={`hm-readout ${activeCell ? "" : "is-idle"}`} aria-live="polite">
          {activeCell ? activeCell.label : "悬停或点选格子查看当日详情 · 「长期记住」指记忆稳定度超过 21 天"}
        </output>
        <div className="hm-legend" aria-hidden="true">
          <span>少</span>
          <span className="hm-legend-dot hm-l0" />
          <span className="hm-legend-dot hm-l1" />
          <span className="hm-legend-dot hm-l2" />
          <span className="hm-legend-dot hm-l3" />
          <span className="hm-legend-dot hm-l4" />
          <span>多</span>
        </div>
      </div>
    </div>
  );
}
