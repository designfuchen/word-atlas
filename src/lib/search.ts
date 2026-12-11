/**
 * Search the atlas by English spelling or Chinese gloss.
 *
 * The index row only has room for the headword's first meaning, so a Chinese
 * query for 缠绕 used to miss `wind` (n. 风 / v. 缠绕 / v. 蜿蜒). Every row now
 * carries its remaining senses in `WordRef.more`; the matcher below looks at
 * all of them and prefers the earliest, tightest gloss that fits.
 */
import type { Atlas, WordRef } from "../atlas/types";
import { spellingsOf } from "./spelling";

const normalizeEnglish = (text: string) => text.normalize("NFKC").trim().toLowerCase();

const HAN = /[\u4e00-\u9fff]/;

/** True when the query should be matched against Chinese glosses. */
export const isChinese = (q: string) => HAN.test(q);

/** Every gloss on a row — first sense (what the grid shows) included. */
export function sensesOf(w: WordRef): string[] {
  const list = w.more ? [w.zh, ...w.more.split("|")] : [w.zh];
  return list.filter(Boolean);
}

/** `n. 风` → `风`, so an exact meaning still counts as exact. */
const bare = (sense: string) => sense.replace(/^[a-z]+\.\s*/i, "");

/**
 * The best gloss on a row for a Chinese query, with its score.
 *
 * Scoring favours, in order: an exact gloss, a gloss that starts with the
 * query, an early match inside a gloss; then earlier senses and shorter
 * glosses, so `风` puts `wind` above a word that merely mentions 风 in a long
 * third sense.
 */
export function matchSense(w: WordRef, q: string): { sense: string; score: number } | null {
  let best: { sense: string; score: number } | null = null;
  sensesOf(w).forEach((sense, i) => {
    const zh = bare(sense);
    const at = zh.indexOf(q);
    if (at < 0) return;
    let score = zh === q ? 900 : at === 0 ? 700 : 450 - Math.min(100, at);
    score -= i * 30;
    score -= Math.min(60, zh.length * 0.8);
    if (!best || score > best.score) best = { sense, score };
  });
  return best;
}

let row0 = new Uint16Array(64);
let row1 = new Uint16Array(64);
let row2 = new Uint16Array(64);

/**
 * Bounded Damerau-Levenshtein (optimal string alignment) distance.
 * Adjacent transpositions count as a single edit (e.g. `recieve` ↔ `receive` = 1).
 * Returns `maxDist + 1` as soon as distance is guaranteed to exceed `maxDist`.
 */
export function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (m === 0) return n;
  if (n === 0) return m;

  const need = n + 1;
  if (row0.length < need) {
    const cap = need + 16;
    row0 = new Uint16Array(cap);
    row1 = new Uint16Array(cap);
    row2 = new Uint16Array(cap);
  }

  let prev2 = row0;
  let prev1 = row1;
  let curr = row2;
  const inf = maxDist + 1;

  for (let j = 0; j <= n; j++) prev1[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ai = a.charCodeAt(i - 1);
    const jStart = Math.max(1, i - maxDist);
    const jEnd = Math.min(n, i + maxDist);
    if (jStart > 1) curr[jStart - 1] = inf;

    let rowMin = inf;
    for (let j = jStart; j <= jEnd; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let d = prev1[j] + 1;
      const ins = curr[j - 1] + 1;
      if (ins < d) d = ins;
      const sub = prev1[j - 1] + cost;
      if (sub < d) d = sub;
      if (
        i > 1 &&
        j > 1 &&
        ai === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === bj
      ) {
        const trans = prev2[j - 2] + 1;
        if (trans < d) d = trans;
      }
      curr[j] = d;
      if (d < rowMin) rowMin = d;
    }

    if (jEnd < n) curr[jEnd + 1] = inf;
    if (rowMin > maxDist) return inf;

    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }

  return prev1[n] <= maxDist ? prev1[n] : maxDist + 1;
}

export function searchAtlas(atlas: Atlas, raw: string, limit = 40): WordRef[] {
  const zh = isChinese(raw);
  const q = zh ? raw.trim().toLowerCase() : normalizeEnglish(raw);
  if (!q) return [];
  const spellings = zh ? [] : spellingsOf(q);
  const hits: [number, WordRef][] = [];
  for (const w of atlas.words) {
    let score = 0;
    if (zh) {
      score = matchSense(w, q)?.score ?? 0;
    } else {
      const word = normalizeEnglish(w.word);
      if (word === q) score = 1000;
      else if (spellings.includes(word)) score = 800;
      else if (word.startsWith(q)) score = 500 - word.length;
      else if (word.includes(q)) score = 200 - word.indexOf(q) - word.length;
    }
    if (score > 0) hits.push([score, w]);
  }
  if (!zh && q.length >= 3 && hits.length < 5) {
    const maxDist = q.length <= 5 ? 1 : 2;
    const seen = hits.length > 0 ? new Set(hits.map((h) => h[1].id)) : null;
    for (const w of atlas.words) {
      if (seen?.has(w.id)) continue;
      const word = normalizeEnglish(w.word);
      const lenDiff = Math.abs(word.length - q.length);
      if (lenDiff > maxDist) continue;
      const dist = damerauLevenshtein(q, word, maxDist);
      if (dist <= maxDist) {
        const score = 120 - dist * 40 - lenDiff;
        if (score > 0) hits.push([score, w]);
      }
    }
  }
  hits.sort((a, b) => b[0] - a[0] || a[1].order - b[1].order);
  return hits.slice(0, limit).map((h) => h[1]);
}
