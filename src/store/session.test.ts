import assert from "node:assert/strict";
import { test } from "node:test";
import type { Atlas, WordRef } from "../atlas/types";
import { answer, applySpellSetting, buildSession, distractors, dueIds, nextNew, sanitizeSession, todayPlan } from "./session";
import { Rating, type CardState, type Grade } from "./srs";
import { defaultSettings, emptyProgress, REVLOG_MAX, store, type ActiveSession, type Progress } from "./store";

let n = 0;
const w = (word: string, zh: string, media = 0): WordRef => ({
  id: `w${++n}`,
  word,
  zh,
  ipa: "",
  cefr: 2,
  topic: 0,
  media,
  order: n,
});

const atlasOf = (words: WordRef[]) =>
  ({
    words,
    byId: new Map(words.map((x) => [x.id, x])),
  }) as unknown as Atlas;

const dueCard = (due: number): CardState => ({
  due,
  s: 5,
  d: 5,
  el: 1,
  sd: 1,
  ls: 0,
  reps: 2,
  lapses: 0,
  st: 2,
  last: due - 1000,
  seen: due - 2000,
});

test("never offers a distractor that shares any meaning with the answer", () => {
  const spring = w("spring", "n. 春天；弹簧 | n. 泉水");
  const fountain = w("fountain", "n. 泉水"); // 泉水 is a *secondary* sense of spring
  const clean1 = w("summer", "n. 夏天");
  const clean2 = w("winter", "n. 冬天");
  const atlas = atlasOf([spring, fountain, clean1, clean2]);
  const options = distractors(atlas, spring, "meaning", 1);
  assert.ok(options.includes(spring.id), "the correct answer is always present");
  assert.ok(!options.includes(fountain.id), "a word meaning 泉水 must not be a distractor for spring");
});

test("never offers two distractors that share a meaning", () => {
  const spring = w("spring", "n. 春天");
  const car = w("car", "n. 小汽车；轿车");
  const automobile = w("automobile", "n. 轿车"); // shares 轿车 with car, different full gloss
  const book = w("book", "n. 书本");
  const atlas = atlasOf([spring, car, automobile, book]);
  const options = distractors(atlas, spring, "meaning", 1);
  assert.ok(!(options.includes(car.id) && options.includes(automobile.id)), "car and automobile share 轿车; only one may appear");
});

test("buildSession with newOnly skips due reviews and schedules only fresh words", () => {
  const reviewed = w("apple", "n. 苹果");
  const fresh1 = w("banana", "n. 香蕉");
  const fresh2 = w("cherry", "n. 樱桃");
  const fresh3 = w("grape", "n. 葡萄");
  const atlas = atlasOf([reviewed, fresh1, fresh2, fresh3]);
  const p: Progress = {
    ...emptyProgress("test"),
    cards: { [reviewed.id]: dueCard(Date.now() - 60_000) },
  };
  const s = { ...defaultSettings, dailyNew: 2 };

  const normal = buildSession(atlas, p, s);
  assert.deepEqual(normal.reviewIds, [reviewed.id]);
  assert.deepEqual(normal.newIds, [fresh1.id, fresh2.id]);

  const newOnly = buildSession(atlas, p, s, { newOnly: true });
  assert.deepEqual(newOnly.reviewIds, []);
  assert.deepEqual(newOnly.newIds, [fresh1.id, fresh2.id]);
  assert.ok(newOnly.steps.every((step) => step.id !== reviewed.id));
});

test("todayPlan respects explicit now timestamp for newly due cards", () => {
  const word = w("orbit", "n. 轨道");
  const atlas = atlasOf([word]);
  const t0 = 1_700_000_000_000;
  const p: Progress = {
    ...emptyProgress("test"),
    cards: { [word.id]: dueCard(t0 + 30_000) },
  };
  assert.deepEqual(todayPlan(atlas, p, defaultSettings, t0).due, []);
  assert.deepEqual(todayPlan(atlas, p, defaultSettings, t0 + 60_000).due, [word.id]);
});

test("applySpellSetting rewrites remaining spell steps, preserves retry, and keeps non-spell steps", () => {
  const a = w("amber", "n. 琥珀", 1);
  const b = w("beacon", "n. 灯塔");
  const c = w("cedar", "n. 雪松");
  const d = w("delta", "n. 三角洲");
  const atlas = atlasOf([a, b, c, d]);
  const sess: ActiveSession = {
    id: "s1",
    started: 1000,
    index: 1,
    graded: {},
    newIds: [],
    reviewIds: [a.id, b.id, c.id],
    steps: [
      { id: a.id, kind: "spell" }, // already completed (i < index): untouched
      { id: b.id, kind: "spell" }, // active un-answered: rewritten
      { id: c.id, kind: "spell", retry: true }, // future retry: rewritten with retry preserved
      { id: d.id, kind: "meaning", options: [d.id, a.id, b.id, c.id] },
    ],
  };
  const p: Progress = { ...emptyProgress("test"), session: sess };
  const next = applySpellSetting(atlas, p, { ...defaultSettings, spell: false });
  assert.ok(next.session);
  assert.equal(next.session.steps[0].kind, "spell", "past step before index stays untouched");
  assert.notEqual(next.session.steps[1].kind, "spell");
  assert.notEqual(next.session.steps[1].kind, "intro");
  if (next.session.steps[1].kind !== "intro") {
    assert.ok(next.session.steps[1].options?.includes(b.id));
    assert.equal(next.session.steps[1].retry, undefined);
  }
  assert.notEqual(next.session.steps[2].kind, "spell");
  if (next.session.steps[2].kind !== "intro") {
    assert.equal(next.session.steps[2].retry, true, "retry flag must be preserved");
    assert.ok(next.session.steps[2].options?.includes(c.id));
  }
  assert.deepEqual(next.session.steps[3], sess.steps[3]);
});

test("applySpellSetting skips active pending spell step and handles missing word IDs gracefully", () => {
  const a = w("echo", "n. 回声");
  const b = w("fjord", "n. 峡湾");
  const c = w("glacier", "n. 冰川");
  const atlas = atlasOf([a, b, c]);
  const sess: ActiveSession = {
    id: "s2",
    started: 2000,
    index: 0,
    graded: {},
    newIds: [],
    reviewIds: [a.id, "missing-id", b.id],
    pending: { correct: false, value: "eko" },
    steps: [
      { id: a.id, kind: "spell" }, // active & pending -> must stay spell
      { id: "missing-id", kind: "spell" }, // missing from atlas -> must not throw
      { id: b.id, kind: "spell", retry: true }, // future valid -> rewritten
    ],
  };
  const p: Progress = { ...emptyProgress("test"), session: sess };
  const next = applySpellSetting(atlas, p, { ...defaultSettings, spell: false });
  assert.ok(next.session);
  assert.equal(next.session.steps[0].kind, "spell", "active pending step must not be rewritten");
  assert.equal(next.session.steps[1].id, "missing-id", "missing word step is skipped gracefully");
  assert.notEqual(next.session.steps[2].kind, "spell", "future spell step after pending is rewritten");
  if (next.session.steps[2].kind !== "intro") {
    assert.equal(next.session.steps[2].retry, true);
  }

  // No-op when spell is true or session is finished
  assert.equal(applySpellSetting(atlas, p, { ...defaultSettings, spell: true }), p);
  const finished: Progress = { ...p, session: { ...sess, finished: 3000 } };
  assert.equal(applySpellSetting(atlas, finished, { ...defaultSettings, spell: false }), finished);
});

test("sanitizeSession drops removed word IDs, adjusts index/pending, and returns null when empty", () => {
  const a = w("harbor", "n. 港口");
  const b = w("island", "n. 岛屿");
  const c = w("jungle", "n. 丛林");
  const d = w("kelp", "n. 海带");
  const atlas = atlasOf([a, b, c, d]);

  // Deleted step before index shifts index down and keeps pending
  const shifted = sanitizeSession(atlas, {
    id: "s3",
    started: 100,
    index: 2,
    graded: {},
    newIds: ["gone", b.id],
    reviewIds: [a.id],
    pending: { correct: true, value: b.id },
    steps: [
      { id: "gone", kind: "intro" },
      { id: a.id, kind: "intro" },
      { id: b.id, kind: "meaning", options: [b.id, "gone", a.id, c.id] },
    ],
  });
  assert.ok(shifted);
  assert.equal(shifted.steps.length, 2);
  assert.equal(shifted.index, 1);
  assert.deepEqual(shifted.pending, { correct: true, value: b.id });
  assert.deepEqual(shifted.newIds, [b.id]);
  if (shifted.steps[1].kind !== "intro") {
    assert.ok(!shifted.steps[1].options?.includes("gone"), "invalid option IDs are refreshed");
    assert.ok(shifted.steps[1].options?.includes(b.id));
  }

  // Deleted active step clears pending and advances to next valid step
  const activeDropped = sanitizeSession(atlas, {
    id: "s4",
    started: 100,
    index: 1,
    graded: {},
    newIds: [],
    reviewIds: [a.id, "gone", b.id],
    pending: { correct: false, value: "x" },
    steps: [
      { id: a.id, kind: "intro" },
      { id: "gone", kind: "spell" },
      { id: b.id, kind: "intro" },
    ],
  });
  assert.ok(activeDropped);
  assert.equal(activeDropped.index, 1);
  assert.equal(activeDropped.steps[1].id, b.id);
  assert.equal(activeDropped.pending, undefined);

  // All steps missing -> null
  const empty = sanitizeSession(atlas, {
    id: "s5",
    started: 100,
    index: 0,
    graded: {},
    newIds: [],
    reviewIds: ["gone"],
    steps: [{ id: "gone", kind: "intro" }],
  });
  assert.equal(empty, null);
});

test("manually marked known words are skipped by nextNew and dueIds, while FSRS mastered cards stay due", () => {
  const knownNew = w("lantern", "n. 灯笼");
  const fresh = w("meadow", "n. 草地");
  const knownDue = w("nebula", "n. 星云");
  const masteredDue = w("orchard", "n. 果园");
  const atlas = atlasOf([knownNew, fresh, knownDue, masteredDue]);
  const now = 1_700_000_000_000;

  const p: Progress = {
    ...emptyProgress("test"),
    known: [knownNew.id, knownDue.id],
    cards: {
      [knownDue.id]: dueCard(now - 60_000),
      // FSRS auto-graduated / mastered card (s >= 21, st === 2) that is due again: MUST remain due!
      [masteredDue.id]: { ...dueCard(now - 30_000), s: 35, st: 2 },
    },
  };

  assert.deepEqual(nextNew(atlas, p, defaultSettings, 5), [fresh.id], "nextNew excludes manually known words");
  assert.deepEqual(dueIds(p, now), [masteredDue.id], "dueIds excludes manually known words but keeps FSRS mastered cards");

  const plan = todayPlan(atlas, p, defaultSettings, now);
  assert.deepEqual(plan.fresh, [fresh.id]);
  assert.deepEqual(plan.due, [masteredDue.id]);
});

test("answer records first-attempt grades into revlog, skips retries, and caps at 5000", () => {
  const a = w("prism", "n. 棱镜");
  const b = w("quartz", "n. 石英");
  const c = w("ripple", "n. 涟漪");
  const d = w("summit", "n. 顶峰");
  const atlas = atlasOf([a, b, c, d]);

  const step1 = { id: a.id, kind: "meaning" as const, options: [a.id, b.id, c.id, d.id] };
  const step2 = { id: b.id, kind: "meaning" as const, options: [b.id, a.id, c.id, d.id] };
  const retryStep = { id: b.id, kind: "listen" as const, retry: true, options: [b.id, a.id, c.id, d.id] };

  store.progress(() => ({
    ...emptyProgress("test-revlog"),
    session: {
      id: "s-rev",
      started: 1000,
      index: 0,
      graded: {},
      newIds: [a.id, b.id],
      reviewIds: [],
      steps: [step1, step2],
    },
  }));

  const before = Date.now();
  answer(atlas, step1, true, Rating.Good, a.id);
  answer(atlas, step2, false, Rating.Again, c.id);
  // Retry for b must NOT append a second revlog entry
  answer(atlas, retryStep, true, Rating.Good, b.id);
  const after = Date.now();

  const log = store.get().progress.revlog ?? [];
  assert.equal(log.length, 2, "only first attempts are recorded in revlog");
  assert.equal(log[0].id, a.id);
  assert.equal(log[0].g, Rating.Good);
  assert.ok(log[0].at >= before && log[0].at <= after);
  assert.equal(log[1].id, b.id);
  assert.equal(log[1].g, Rating.Again);

  // Cap at REVLOG_MAX (5000)
  const fullLog = Array.from({ length: REVLOG_MAX }, (_, i) => ({ id: `old${i}`, g: Rating.Good as Grade, at: i + 1 }));
  const step3 = { id: c.id, kind: "meaning" as const, options: [c.id, a.id, b.id, d.id] };
  store.progress((p) => ({
    ...p,
    revlog: fullLog,
    session: {
      id: "s-cap",
      started: 2000,
      index: 0,
      graded: {},
      newIds: [c.id],
      reviewIds: [],
      steps: [step3],
    },
  }));
  answer(atlas, step3, true, Rating.Easy, c.id);
  const capped = store.get().progress.revlog ?? [];
  assert.equal(capped.length, REVLOG_MAX);
  assert.equal(capped[0].id, "old1", "oldest entry evicted when cap exceeded");
  assert.equal(capped[REVLOG_MAX - 1].id, c.id);
  assert.equal(capped[REVLOG_MAX - 1].g, Rating.Easy);
});

