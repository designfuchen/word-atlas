import assert from "node:assert/strict";
import { test } from "node:test";
import { gap, hashSeed, normalize, shuffle, splitHighlight, splitPair } from "./text";

test("highlights the headword and common inflections", () => {
  assert.deepEqual(splitHighlight("Training with a friend motivates me.", "motivate")?.[1], "motivates");
  assert.deepEqual(splitHighlight("She studied hard.", "study")?.[1], "studied");
  assert.deepEqual(splitHighlight("We got a day off today.", "day off")?.[1], "day off");
  assert.equal(splitHighlight("Nothing here.", "salt"), null);
});

test("does not match inside longer unrelated words", () => {
  assert.equal(splitHighlight("The cartoon was funny.", "art"), null);
});

test("gaps the sentence for cloze questions", () => {
  const g = gap("I refused the extra money as a matter of principle.", "principle");
  assert.equal(g?.hidden, "principle");
  assert.equal(g?.after, ".");
});

test("normalizes typography from mobile keyboards", () => {
  assert.equal(normalize("  Don’t  "), "don't");
  assert.deepEqual(splitPair("in principle｜原则上"), { en: "in principle", zh: "原则上" });
});

test("shuffle distributes every answer evenly across four positions", () => {
  const counts = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  const values = [0, 1, 2, 3];
  for (let seed = 0; seed < 40000; seed++) {
    shuffle(values, hashSeed(String(seed))).forEach((value, position) => counts[value][position]++);
  }
  for (const row of counts) for (const count of row) assert.ok(count > 9500 && count < 10500, String(count));
  assert.deepEqual(values, [0, 1, 2, 3]);
  assert.deepEqual(shuffle(values, 42), shuffle(values, 42));
});

test("a review session of consecutive seeds does not pin the answer to one slot", () => {
  // buildSession seeds each question with Date.now() + index, so one review is 120 consecutive integers.
  const sessions = 2000;
  const perSession = 120;
  const totals = [0, 0, 0, 0];
  let worst = 0;
  for (let s = 0; s < sessions; s++) {
    const base = 1_790_000_000_000 + s * 7_919_123;
    const counts = [0, 0, 0, 0];
    for (let k = 0; k < perSession; k++) {
      const position = shuffle(["answer", "b", "c", "d"], base + k).indexOf("answer");
      counts[position]++;
      totals[position]++;
    }
    worst = Math.max(worst, ...counts);
  }
  // The old LCG put all 120 answers on key D in some sessions; a fair draw peaks near 30 of 120.
  assert.ok(worst < 60, `one slot took ${worst} of ${perSession} answers in a single session`);
  const all = sessions * perSession;
  for (const [i, n] of totals.entries()) {
    const share = n / all;
    assert.ok(Math.abs(share - 0.25) < 0.01, `position ${i + 1} got ${(share * 100).toFixed(1)}%`);
  }
});
