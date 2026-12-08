import assert from "node:assert/strict";
import { test } from "node:test";
import type { Atlas, WordRef } from "../atlas/types";
import { csvEscape, exportAnkiCsv } from "./anki";
import type { CardState } from "./srs";
import { emptyProgress } from "./store";

const card = (st: CardState["st"], s: number): CardState => ({
  due: Date.now() + 86400_000,
  s,
  d: 5,
  el: 1,
  sd: 1,
  ls: 0,
  reps: 3,
  lapses: 0,
  st,
  seen: 1,
});

const words: WordRef[] = [
  { id: "w1", word: "abundant", ipa: "/əˈbʌndənt/", zh: "adj. 丰富的，充裕的", cefr: 3, topic: 0, media: 0, order: 0 },
  { id: "w2", word: "wind", ipa: "/wɪnd/", zh: "n. 风", more: "v. 缠绕|v. 蜿蜒", cefr: 1, topic: 0, media: 0, order: 1 },
  { id: "w3", word: 'say, "hi"', ipa: "/seɪ/", zh: "v. 说", cefr: 0, topic: 1, media: 0, order: 2 },
];

const atlas = {
  cefr: ["A1", "A2", "B1", "B2"],
  topics: [
    ["nature", "自然环境"],
    ["daily", "日常生活"],
  ] as [string, string][],
  words,
  byId: new Map(words.map((w) => [w.id, w])),
  byWord: new Map(words.map((w) => [w.word.toLowerCase(), w])),
} as unknown as Atlas;

test("csvEscape quotes fields containing commas, quotes, or newlines", () => {
  assert.equal(csvEscape("plain"), "plain");
  assert.equal(csvEscape("a, b"), '"a, b"');
  assert.equal(csvEscape('he said "hi"'), '"he said ""hi"""');
  assert.equal(csvEscape("line1\nline2"), '"line1\nline2"');
});

test("exportAnkiCsv merges studied and bookmarked words without duplicates", () => {
  const p = emptyProgress("word-atlas-open");
  p.cards.w1 = card(2, 30); // mastered
  p.cards.w2 = card(1, 3); // learning
  p.bookmarks = ["w2", "w3", "missing-id"];
  p.mistakes = ["w2"];

  const out = exportAnkiCsv(atlas, p);
  assert.equal(out.count, 3);
  assert.ok(out.csv.startsWith("\uFEFFWord,IPA,Meaning,CEFR,Topic,Status,Tags\r\n"));

  const lines = out.csv.slice(1).trim().split("\r\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[1], "abundant,/əˈbʌndənt/,adj. 丰富的，充裕的,B2,自然环境,已掌握,word-atlas B2 nature mastered");
  assert.equal(lines[2], "wind,/wɪnd/,n. 风；v. 缠绕；v. 蜿蜒,A2,自然环境,学习中,word-atlas A2 nature learning bookmarked mistake");
  assert.equal(lines[3], '"say, ""hi""",/seɪ/,v. 说,A1,日常生活,收藏,word-atlas A1 daily bookmarked');
});

test("exportAnkiCsv returns count 0 when nothing is studied or bookmarked", () => {
  const out = exportAnkiCsv(atlas, emptyProgress("word-atlas-open"));
  assert.equal(out.count, 0);
  assert.equal(out.csv, "\uFEFFWord,IPA,Meaning,CEFR,Topic,Status,Tags\r\n");
});
