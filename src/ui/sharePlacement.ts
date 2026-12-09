import type { PlacementResult } from "../lib/placement";
import { toast } from "./Toast";
import { shareOrDownloadPng } from "./share";

const SERIF = '"Fraunces Variable", "Songti SC", "Noto Serif SC", Georgia, serif';
const SANS = '-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

const BAR_COLORS = [
  ["#89AE82", "#B5D1AC"], // A1
  ["#89AE82", "#B5D1AC"], // A2
  ["#6F97B6", "#9FC2DC"], // B1
  ["#6F97B6", "#9FC2DC"], // B2
  ["#D8A142", "#F3CF82"], // C1
  ["#D96E4E", "#F2A07B"], // C2
] as const;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const chars = Array.from(text);
  const lines: string[] = [];
  let line = "";
  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatDate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

/** Render a crisp 1080×1350 editorial dark-gold Word Atlas placement report card. */
export async function renderPlacementCard(result: PlacementResult, date = new Date()): Promise<HTMLCanvasElement> {
  const W = 1080;
  const H = 1350;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;

  await Promise.all([
    document.fonts.load(`600 132px ${SERIF}`),
    document.fonts.load(`600 40px ${SERIF}`),
    document.fonts.load(`500 30px ${SANS}`),
  ]).catch(() => null);

  // 1. Deep nocturnal navy gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#0A0F1E");
  bg.addColorStop(0.45, "#11192E");
  bg.addColorStop(1, "#0B1020");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Warm golden celestial glow behind hero figure
  const halo = ctx.createRadialGradient(W * 0.5, 290, 20, W * 0.5, 290, 480);
  halo.addColorStop(0, "rgba(232, 182, 90, 0.22)");
  halo.addColorStop(0.55, "rgba(232, 182, 90, 0.06)");
  halo.addColorStop(1, "rgba(232, 182, 90, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Secondary bottom-right soft glow
  const halo2 = ctx.createRadialGradient(W * 0.85, H * 0.85, 10, W * 0.85, H * 0.85, 420);
  halo2.addColorStop(0, "rgba(143, 178, 204, 0.12)");
  halo2.addColorStop(1, "rgba(143, 178, 204, 0)");
  ctx.fillStyle = halo2;
  ctx.fillRect(0, 0, W, H);

  // Subtle orbital ring & deterministic starfield
  ctx.save();
  ctx.strokeStyle = "rgba(232, 182, 90, 0.09)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(W * 0.5, 275, 260, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([4, 10]);
  ctx.beginPath();
  ctx.arc(W * 0.5, 275, 345, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Deterministic micro-stars
  let s = 133791;
  for (let i = 0; i < 42; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const sx = (s / 2 ** 32) * (W - 120) + 60;
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const sy = (s / 2 ** 32) * 520 + 60;
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const r = 1 + (s / 2 ** 32) * 2.2;
    const alpha = 0.16 + ((i * 37) % 100) / 220;
    ctx.fillStyle = i % 3 === 0 ? `rgba(243, 207, 130, ${alpha})` : `rgba(242, 235, 221, ${alpha * 0.8})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Editorial gold inner frame
  const inset = 36;
  ctx.save();
  roundRect(ctx, inset, inset, W - inset * 2, H - inset * 2, 34);
  ctx.strokeStyle = "rgba(232, 182, 90, 0.24)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const pad = 80;
  const innerW = W - pad * 2;

  // 2. Top editorial header
  ctx.fillStyle = "#E8B65A";
  ctx.font = `600 24px ${SANS}`;
  ctx.fillText("词光 · 2 分钟词汇定级报告", pad, 108);

  const dateStr = formatDate(date);
  ctx.fillStyle = "rgba(242, 235, 221, 0.52)";
  ctx.font = `500 24px ${MONO}`;
  ctx.fillText(dateStr, W - pad - ctx.measureText(dateStr).width, 108);

  // Subtle rule below header
  ctx.fillStyle = "rgba(232, 182, 90, 0.14)";
  ctx.fillRect(pad, 132, innerW, 1.5);

  // 3. Hero vocabulary figure
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(242, 235, 221, 0.65)";
  ctx.font = `500 26px ${SANS}`;
  ctx.fillText("估算英语词汇量", W / 2, 212);

  const vocabText = `~${result.estimatedVocab.toLocaleString("en-US")}`;
  ctx.font = `600 138px ${SERIF}`;
  const numW = ctx.measureText(vocabText).width;
  ctx.font = `500 40px ${SANS}`;
  const unitW = ctx.measureText(" 词").width;
  const startX = W / 2 - (numW + unitW) / 2;

  ctx.textAlign = "left";
  const goldGrad = ctx.createLinearGradient(0, 240, 0, 385);
  goldGrad.addColorStop(0, "#FFF4D9");
  goldGrad.addColorStop(0.55, "#F2CA74");
  goldGrad.addColorStop(1, "#D29837");
  ctx.fillStyle = goldGrad;
  ctx.font = `600 138px ${SERIF}`;
  ctx.fillText(vocabText, startX, 362);

  ctx.fillStyle = "rgba(242, 235, 221, 0.8)";
  ctx.font = `500 40px ${SANS}`;
  ctx.fillText(" 词", startX + numW, 356);

  // Pill badges row: CEFR level + Recommended start / IELTS reference
  const badge1 = `CEFR ${result.cefrCode} · ${result.cefrName}`;
  const badge2 = `推荐起点 ${result.startCode} · 雅思参考 ${result.ieltsBand}`;
  ctx.font = `600 26px ${SANS}`;
  const b1W = ctx.measureText(badge1).width + 48;
  const b2W = ctx.measureText(badge2).width + 48;
  const bGap = 18;
  const bTotalW = b1W + bGap + b2W;
  const bx = (W - bTotalW) / 2;
  const by = 406;
  const bh = 54;

  // Badge 1 (gold accent)
  ctx.save();
  roundRect(ctx, bx, by, b1W, bh, 27);
  ctx.fillStyle = "rgba(232, 182, 90, 0.18)";
  ctx.fill();
  ctx.strokeStyle = "rgba(232, 182, 90, 0.55)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#F7DA97";
  ctx.textAlign = "center";
  ctx.fillText(badge1, bx + b1W / 2, by + 36);
  ctx.restore();

  // Badge 2 (glass)
  ctx.save();
  roundRect(ctx, bx + b1W + bGap, by, b2W, bh, 27);
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fill();
  ctx.strokeStyle = "rgba(242, 235, 221, 0.18)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#E6DFD1";
  ctx.textAlign = "center";
  ctx.fillText(badge2, bx + b1W + bGap + b2W / 2, by + 36);
  ctx.restore();

  // Editorial summary quote
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(200, 193, 179, 0.88)";
  ctx.font = `400 28px ${SANS}`;
  const summaryLines = wrapText(ctx, result.summary, innerW - 40).slice(0, 2);
  summaryLines.forEach((line, idx) => {
    ctx.fillText(line, W / 2, 514 + idx * 42);
  });

  // 4. CEFR 6-bar breakdown card
  ctx.textAlign = "left";
  const cardX = pad;
  const cardY = 602;
  const cardW = innerW;
  const cardH = 548;

  ctx.save();
  roundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fillStyle = "rgba(255, 255, 255, 0.038)";
  ctx.fill();
  ctx.strokeStyle = "rgba(232, 182, 90, 0.18)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "rgba(242, 235, 221, 0.85)";
  ctx.font = `600 26px ${SANS}`;
  ctx.fillText("CEFR 六阶掌握度", cardX + 42, cardY + 58);

  const overallText = `综合掌握 ${Math.round(result.overallMastery * 100)}%`;
  ctx.fillStyle = "#E8B65A";
  ctx.font = `500 24px ${SANS}`;
  ctx.fillText(overallText, cardX + cardW - 42 - ctx.measureText(overallText).width, cardY + 58);

  const rowStartY = cardY + 114;
  const rowGap = 70;
  const barX = cardX + 216;
  const barW = cardW - 356;
  const barH = 22;

  result.levels.forEach((lv, i) => {
    const ry = rowStartY + i * rowGap;
    const isStart = lv.level === result.startLevel;

    // CEFR code
    ctx.fillStyle = isStart ? "#F7DA97" : "#F2EBDD";
    ctx.font = `700 26px ${MONO}`;
    ctx.fillText(lv.code, cardX + 42, ry + 18);

    // Chinese name
    ctx.fillStyle = isStart ? "#E8B65A" : "rgba(242, 235, 221, 0.56)";
    ctx.font = `500 22px ${SANS}`;
    ctx.fillText(lv.name, cardX + 94, ry + 17);

    // Recommended start indicator pill
    if (isStart) {
      ctx.save();
      roundRect(ctx, cardX + 146, ry - 5, 56, 28, 14);
      ctx.fillStyle = "rgba(232, 182, 90, 0.22)";
      ctx.fill();
      ctx.strokeStyle = "rgba(232, 182, 90, 0.65)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#F7DA97";
      ctx.font = `600 16px ${SANS}`;
      ctx.textAlign = "center";
      ctx.fillText("起点", cardX + 174, ry + 15);
      ctx.restore();
      ctx.textAlign = "left";
    }

    // Track
    ctx.save();
    roundRect(ctx, barX, ry - 2, barW, barH, 11);
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.fill();

    // Fill
    const pct = Math.max(0, Math.min(1, lv.mastery));
    if (pct > 0) {
      const fillW = Math.max(22, barW * pct);
      const grad = ctx.createLinearGradient(barX, 0, barX + fillW, 0);
      grad.addColorStop(0, BAR_COLORS[i][0]);
      grad.addColorStop(1, BAR_COLORS[i][1]);
      roundRect(ctx, barX, ry - 2, fillW, barH, 11);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();

    // Percentage on right
    const pctText = `${Math.round(pct * 100)}%`;
    ctx.fillStyle = pct >= 0.7 ? "#F2EBDD" : "rgba(242, 235, 221, 0.6)";
    ctx.font = `600 24px ${MONO}`;
    ctx.textAlign = "right";
    ctx.fillText(pctText, cardX + cardW - 42, ry + 17);
    ctx.textAlign = "left";
  });

  // 5. Editorial footer
  ctx.fillStyle = "rgba(232, 182, 90, 0.2)";
  ctx.fillRect(pad, H - 134, innerW, 1.5);

  ctx.fillStyle = "#F2EBDD";
  ctx.font = `600 34px ${SERIF}`;
  ctx.fillText("词光 · Word Atlas", pad, H - 76);

  const tagline = "一词一画，点亮雅思";
  ctx.fillStyle = "rgba(232, 182, 90, 0.8)";
  ctx.font = `400 26px ${SANS}`;
  ctx.fillText(tagline, W - pad - ctx.measureText(tagline).width, H - 78);

  return c;
}

/** Generate and share/download the 1080×1350 placement report PNG card. */
export async function sharePlacementCard(result: PlacementResult, date = new Date()): Promise<void> {
  try {
    const canvas = await renderPlacementCard(result, date);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("failed to encode png");
    const stamp = date.toISOString().slice(0, 10);
    await shareOrDownloadPng(
      blob,
      `word-atlas-placement-${result.cefrCode.toLowerCase()}-${stamp}.png`,
      "定级分享卡已保存",
      `词光词汇定级 · ${result.cefrCode} (~${result.estimatedVocab.toLocaleString("en-US")} 词)`,
    );
  } catch {
    toast("定级分享卡生成失败，请稍后再试", "warn");
  }
}
