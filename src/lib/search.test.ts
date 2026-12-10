import assert from "node:assert/strict";
import { test } from "node:test";
import type { Atlas, WordRef } from "../atlas/types";
import { damerauLevenshtein, matchSense, searchAtlas, sensesOf } from "./search";

const ref = (id: string, word: string, zh: string, more?: string, order = 0): WordRef => ({
  id,
  word,
  zh,
  more,
  ipa: "",
  cefr: 1,
  topic: 13,
  media: 0,
  order,
});

const wind = ref("wind", "wind", "n. 风", "v. 缠绕；卷绕|v. 蜿蜒；曲折延伸", 0);
const breeze = ref("breeze", "breeze", "n. 微风", undefined, 1);
const wander = ref("wander", "wander", "v. 蜿蜒；漫步", undefined, 2);
const atlas = { words: [wind, breeze, wander] } as unknown as Atlas;
const ids = (q: string) => searchAtlas(atlas, q).map((w) => w.id);

test("a later sense is still searchable", () => {
  assert.deepEqual(ids("缠绕"), ["wind"]);
  assert.ok(ids("蜿蜒").includes("wind"));
});

test("the matched sense is the one reported back", () => {
  assert.equal(matchSense(wind, "缠绕")?.sense, "v. 缠绕；卷绕");
  assert.equal(matchSense(wind, "蜿蜒")?.sense, "v. 蜿蜒；曲折延伸");
  assert.equal(matchSense(breeze, "缠绕"), null);
});

test("an exact meaning outranks a mention inside a longer gloss", () => {
  assert.equal(ids("风")[0], "wind");
});

test("the first sense still wins a tie", () => {
  // 蜿蜒 is sense 0 of `wander` but sense 2 of `wind`.
  assert.equal(ids("蜿蜒")[0], "wander");
});

test("single-sense rows are unaffected", () => {
  assert.deepEqual(sensesOf(breeze), ["n. 微风"]);
  assert.deepEqual(sensesOf(wind), ["n. 风", "v. 缠绕；卷绕", "v. 蜿蜒；曲折延伸"]);
});

test("English search keeps exact > prefix > infix", () => {
  assert.equal(ids("wind")[0], "wind");
  assert.deepEqual(ids("win"), ["wind"]);
  assert.ok(ids("and").includes("wander"));
  assert.deepEqual(ids(""), []);
});

test("damerauLevenshtein treats adjacent transposition as one edit and enforces maxDist", () => {
  assert.equal(damerauLevenshtein("recieve", "receive", 2), 1);
  assert.equal(damerauLevenshtein("enviroment", "environment", 2), 1);
  assert.equal(damerauLevenshtein("accomodate", "accommodate", 2), 1);
  assert.equal(damerauLevenshtein("acomodate", "accommodate", 2), 2);
  assert.ok(damerauLevenshtein("xyz", "wind", 1) > 1);
});

test("fuzzy fallback recovers common typos including omissions and transpositions", () => {
  const environment = ref("environment", "environment", "n. 环境", undefined, 0);
  const accommodate = ref("accommodate", "accommodate", "v. 容纳；适应", undefined, 1);
  const receive = ref("receive", "receive", "v. 收到", undefined, 2);
  const recipe = ref("recipe", "recipe", "n. 食谱", undefined, 3);
  const typoAtlas = {
    words: [environment, accommodate, receive, recipe, wind],
  } as unknown as Atlas;

  assert.equal(searchAtlas(typoAtlas, "enviroment")[0]?.id, "environment");
  assert.equal(searchAtlas(typoAtlas, "accomodate")[0]?.id, "accommodate");
  assert.equal(searchAtlas(typoAtlas, "recieve")[0]?.id, "receive");
  // Two edits allowed for queries of length >= 6
  assert.equal(searchAtlas(typoAtlas, "acomodate")[0]?.id, "accommodate");
  // Short queries (3-5 chars): distance 1 matches, distance 2 does not
  assert.equal(searchAtlas(typoAtlas, "wnid")[0]?.id, "wind");
  assert.deepEqual(searchAtlas(typoAtlas, "wxyd"), []);
  // Very short queries (< 3 chars) skip fuzzy fallback
  assert.deepEqual(searchAtlas(typoAtlas, "wn"), []);
});

test("exact, prefix, and substring hits always outrank fuzzy matches without duplicates", () => {
  const form = ref("form", "form", "n. 形式", undefined, 0);
  const format = ref("format", "format", "n. 格式", undefined, 1);
  const inform = ref("inform", "inform", "v. 通知", undefined, 2);
  const from = ref("from", "from", "prep. 从", undefined, 3);
  const firm = ref("firm", "firm", "n. 公司", undefined, 4);
  const rankAtlas = { words: [firm, from, inform, format, form] } as unknown as Atlas;

  const res = searchAtlas(rankAtlas, "form").map((w) => w.id);
  assert.deepEqual(res.slice(0, 3), ["form", "format", "inform"]);
  assert.ok(res.includes("from"));
  assert.ok(res.includes("firm"));
  assert.equal(new Set(res).size, res.length);
});

test("English search accepts full-width letters without changing displayed headwords", () => {
  assert.equal(searchAtlas(atlas, "　ＷＩＮＤ　")[0]?.word, "wind");
  assert.equal(searchAtlas(atlas, "ｗｎｉｄ")[0]?.word, "wind");
});

test("known spelling variants rank below an exact headword and above prefixes", () => {
  const colour = ref("colour", "colour", "n. 颜色");
  const colorless = ref("colorless", "colorless", "adj. 无色的");
  const britishAtlas = { words: [colorless, colour] } as Atlas;
  assert.deepEqual(searchAtlas(britishAtlas, "ｃｏｌｏｒ").map((w) => w.id), ["colour", "colorless"]);

  const color = ref("color", "color", "n. 颜色");
  const bothAtlas = { words: [colorless, colour, color] } as Atlas;
  assert.deepEqual(searchAtlas(bothAtlas, "color").map((w) => w.id), ["color", "colour", "colorless"]);
});
