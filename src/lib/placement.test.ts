import assert from "node:assert/strict";
import { test } from "node:test";
import type { Atlas, WordRef } from "../atlas/types";
import { MEDIA } from "../atlas/types";
import {
  CEFR_CODES,
  PLACEMENT_TOTAL,
  WORDS_PER_LEVEL,
  pickPlacementWords,
  scorePlacement,
  type PlacementAnswer,
  type PlacementItem,
} from "./placement";

function makeAtlas(words: WordRef[]): Atlas {
  return {
    id: "test-atlas",
    name: "Test Atlas",
    kind: "open",
    count: words.length,
    examples: 0,
    illustrated: words.filter((w) => (w.media & MEDIA.img) !== 0).length,
    topics: [
      ["nature", "自然"],
      ["city", "城市"],
      ["science", "科学"],
      ["arts", "艺术"],
    ],
    cefr: [...CEFR_CODES],
    words,
    byId: new Map(words.map((w) => [w.id, w])),
    byWord: new Map(words.map((w) => [w.word.toLowerCase(), w])),
    entry: async () => {
      throw new Error("not implemented");
    },
    peek: () => undefined,
    img: () => null,
    audio: () => null,
  };
}

function makeRichAtlas(): Atlas {
  const words: WordRef[] = [];
  let order = 0;
  for (let cefr = 0; cefr < 6; cefr++) {
    // 6 clean illustrated words across varied topics
    for (let i = 0; i < 6; i++) {
      words.push({
        id: `c${cefr}_clean_${i}`,
        word: `${["apple", "river", "orbit", "prism", "lucid", "zephyr"][cefr]}${String.fromCharCode(97 + i)}`,
        zh: `n. 测试词${cefr}_${i}`,
        ipa: `/test${i}/`,
        cefr,
        topic: i % 4,
        media: MEDIA.img | MEDIA.uk,
        order: order++,
      });
    }
    // 2 unillustrated or multi-word entries that should be deprioritized
    words.push({
      id: `c${cefr}_phrase`,
      word: "day off",
      zh: "n. 休息日",
      ipa: "/deɪ ɒf/",
      cefr,
      topic: 0,
      media: MEDIA.img,
      order: order++,
    });
    words.push({
      id: `c${cefr}_noimg`,
      word: "plainword",
      zh: "n. 无图词",
      ipa: "/pleɪn/",
      cefr,
      topic: 1,
      media: 0,
      order: order++,
    });
  }
  return makeAtlas(words);
}

function buildItems(byLevel: PlacementAnswer[]): PlacementItem[] {
  const items: PlacementItem[] = [];
  byLevel.forEach((answer, cefr) => {
    for (let i = 0; i < WORDS_PER_LEVEL; i++) {
      items.push({ cefr, answer });
    }
  });
  return items;
}

test("pickPlacementWords deterministically selects 18 words ordered A1 -> C2 across all 6 levels", () => {
  const atlas = makeRichAtlas();
  const a = pickPlacementWords(atlas, 42);
  const b = pickPlacementWords(atlas, 42);
  const c = pickPlacementWords(atlas, 999);

  assert.equal(a.length, PLACEMENT_TOTAL);
  assert.deepEqual(
    a.map((w) => w.id),
    b.map((w) => w.id),
    "same seed must produce identical word sequence",
  );
  assert.notDeepEqual(
    a.map((w) => w.id),
    c.map((w) => w.id),
    "different seeds should produce different selections",
  );

  // Ordered smoothly A1 (0) -> C2 (5), 3 words per band, all unique IDs.
  assert.equal(new Set(a.map((w) => w.id)).size, PLACEMENT_TOTAL);
  assert.deepEqual(
    a.map((w) => w.cefr),
    [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5],
  );

  // Prefers illustrated clean single headwords over phrases and unillustrated words.
  for (const w of a) {
    assert.ok((w.media & MEDIA.img) !== 0, `${w.id} should be illustrated`);
    assert.match(w.word, /^[A-Za-z]{3,14}$/, `${w.word} should be a clean single headword`);
  }

  // Within each level of 3 words, prefers distinct topics.
  for (let lv = 0; lv < 6; lv++) {
    const band = a.slice(lv * 3, lv * 3 + 3);
    assert.equal(new Set(band.map((w) => w.topic)).size, 3);
  }
});

test("pickPlacementWords gracefully handles sparse atlases without duplicating words", () => {
  const sparse = makeAtlas([
    { id: "a1_1", word: "sun", zh: "n. 太阳", ipa: "/sʌn/", cefr: 0, topic: 0, media: 0, order: 0 },
    { id: "c2_1", word: "arcane", zh: "adj. 晦涩的", ipa: "/ɑːˈkeɪn/", cefr: 5, topic: 0, media: MEDIA.img, order: 1 },
  ]);
  const picked = pickPlacementWords(sparse, 7);
  assert.deepEqual(
    picked.map((w) => w.id),
    ["a1_1", "c2_1"],
  );
});

test("scorePlacement rates all-know as C2 with full mastery and ceiling vocabulary", () => {
  const res = scorePlacement(buildItems(["know", "know", "know", "know", "know", "know"]), 7298);
  assert.equal(res.cefrLevel, 5);
  assert.equal(res.cefrCode, "C2");
  assert.equal(res.startLevel, 5);
  assert.equal(res.startCode, "C2");
  assert.equal(res.estimatedVocab, 7298);
  assert.equal(res.overallMastery, 1);
  assert.ok(res.levels.every((l) => l.mastery === 1 && l.know === 3));
});

test("scorePlacement rates all-unknown as A1 with startLevel 0 and sensible floor", () => {
  const res = scorePlacement(buildItems(["unknown", "unknown", "unknown", "unknown", "unknown", "unknown"]), 7298);
  assert.equal(res.cefrLevel, 0);
  assert.equal(res.cefrCode, "A1");
  assert.equal(res.startLevel, 0);
  assert.equal(res.startCode, "A1");
  assert.ok(res.estimatedVocab >= 200 && res.estimatedVocab <= 400);
  assert.equal(res.overallMastery, 0);
  assert.ok(res.levels.every((l) => l.mastery === 0 && l.unknown === 3));
});

test("scorePlacement with A1-B1 known and B2-C2 unknown recommends startLevel B2", () => {
  const res = scorePlacement(buildItems(["know", "know", "know", "unknown", "unknown", "unknown"]), 7298);
  assert.equal(res.cefrCode, "B1");
  assert.equal(res.cefrLevel, 2);
  assert.equal(res.startLevel, 3);
  assert.equal(res.startCode, "B2");
  assert.ok(res.estimatedVocab > 2500 && res.estimatedVocab < 4200);
});

test("scorePlacement weights fuzzy at 0.45 and applies the 70% startLevel threshold", () => {
  const items: PlacementItem[] = [
    // A1: 2 know + 1 fuzzy => (2 + 0.45) / 3 = 0.8167 >= 0.70 (solid)
    { cefr: 0, answer: "know" },
    { cefr: 0, answer: "know" },
    { cefr: 0, answer: "fuzzy" },
    // A2: 1 know + 2 fuzzy => (1 + 0.90) / 3 = 0.6333 < 0.70 (recommended start!)
    { cefr: 1, answer: "know" },
    { cefr: 1, answer: "fuzzy" },
    { cefr: 1, answer: "fuzzy" },
    // B1..C2 unknown
    ...Array.from({ length: 12 }, (_, i) => ({ cefr: 2 + Math.floor(i / 3), answer: "unknown" as const })),
  ];
  const res = scorePlacement(items, 7298);
  assert.ok(Math.abs(res.levels[0].mastery - 2.45 / 3) < 1e-6);
  assert.ok(Math.abs(res.levels[1].mastery - 1.9 / 3) < 1e-6);
  assert.equal(res.startLevel, 1);
  assert.equal(res.startCode, "A2");
});

test("scorePlacement vocabulary estimate scales monotonically and caps cleanly at ~8500", () => {
  const low = scorePlacement(buildItems(["know", "unknown", "unknown", "unknown", "unknown", "unknown"]), 12000);
  const mid = scorePlacement(buildItems(["know", "know", "know", "fuzzy", "unknown", "unknown"]), 12000);
  const high = scorePlacement(buildItems(["know", "know", "know", "know", "know", "know"]), 12000);

  assert.ok(low.estimatedVocab < mid.estimatedVocab);
  assert.ok(mid.estimatedVocab < high.estimatedVocab);
  assert.equal(high.estimatedVocab, 8500);
});
