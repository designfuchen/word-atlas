import { same } from "./typing";

export type TypedTokenKind = "same" | "wrong" | "extra";
export type ExpectedTokenKind = "same" | "missing";

export interface TypedToken {
  ch: string;
  kind: TypedTokenKind;
}

export interface ExpectedToken {
  ch: string;
  kind: ExpectedTokenKind;
}

export interface SpellingDiff {
  typed: TypedToken[];
  expected: ExpectedToken[];
}

/**
 * LCS-based character diff between a learner's spelling and the expected text.
 * Comparison is case-insensitive on normalized characters while preserving
 * display characters in the output tokens.
 */
export function diffSpelling(typed: string, expected: string): SpellingDiff {
  const a = Array.from(typed.normalize("NFC").trim());
  const b = Array.from(expected.normalize("NFC").trim());
  const m = a.length;
  const n = b.length;

  // Backward DP table: dp[i][j] = LCS length of a[i..] and b[j..].
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = same(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  // Extract matched anchor pairs (ai, bi) in ascending order.
  const anchors: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (same(a[i], b[j])) {
      anchors.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  const typedTokens: TypedToken[] = [];
  const expectedTokens: ExpectedToken[] = [];

  const emitGap = (aStart: number, aEnd: number, bStart: number, bEnd: number) => {
    const aLen = aEnd - aStart;
    const bLen = bEnd - bStart;
    const subs = Math.min(aLen, bLen);
    for (let k = 0; k < aLen; k++) {
      typedTokens.push({ ch: a[aStart + k], kind: k < subs ? "wrong" : "extra" });
    }
    for (let k = 0; k < bLen; k++) {
      expectedTokens.push({ ch: b[bStart + k], kind: "missing" });
    }
  };

  let prevA = -1;
  let prevB = -1;
  for (const [ai, bi] of anchors) {
    emitGap(prevA + 1, ai, prevB + 1, bi);
    typedTokens.push({ ch: a[ai], kind: "same" });
    expectedTokens.push({ ch: b[bi], kind: "same" });
    prevA = ai;
    prevB = bi;
  }
  emitGap(prevA + 1, m, prevB + 1, n);

  return { typed: typedTokens, expected: expectedTokens };
}
