import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { mentionsSelfHarm } from "../lib/crisis.ts";
import { nextTrack } from "../lib/emberActions.ts";

// Use the same extensionless import as the app without loading native audio assets.
const source = readFileSync(new URL("../lib/musicRecommendation.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const api = {};
runInNewContext(outputText, {
  exports: api,
  require: name => {
    if (name === "./emberActions") return { nextTrack };
    assert.equal(name, "./crisis");
    return { mentionsSelfHarm };
  },
});

const tracks = [
  { id: 1, durationSeconds: 410 },
  { id: 2, durationSeconds: 430 },
  { id: 3, durationSeconds: 450 },
  { id: 4, durationSeconds: 460 },
  { id: 5, durationSeconds: 400 },
  { id: 8, durationSeconds: 390 },
  { id: 9, durationSeconds: 500 },
  { id: 10, durationSeconds: 540 },
  { id: 12, durationSeconds: 320 },
  { id: 19, durationSeconds: 420 },
];
const recommend = (text, previous) => api.recommendMusic(text, previous, tracks);

test("maps current feelings to a local track and writes a short reason in the current language", () => {
  for (const [text, id] of [
    ["今晚睡不着", 1], ["I can’t sleep tonight", 1],
    ["我想放松一下", 2], ["I'm anxious", 2],
    ["好难过", 3], ["I feel sad", 3],
    ["今天压力好大", 4], ["I had a long day", 4],
    ["覺得很委屈", 8], ["I feel misunderstood", 8],
    ["我很生气", 9], ["I'm furious", 9],
    ["我一直在自责", 10], ["I blame myself", 10],
    ["有点孤独", 19], ["I feel lonely", 19],
  ]) {
    const result = recommend(text);
    assert.equal(result?.trackId, id, text);
    assert.equal(/[\u3400-\u9fff]/.test(result.reason), /[\u3400-\u9fff]/.test(text), text);
  }
});

test("only a music request with no current theme borrows the previous user's theme", () => {
  assert.equal(recommend("Recommend music")?.trackId, 5);
  assert.equal(recommend("Recommend music", "我很孤独")?.trackId, 19);
  assert.equal(recommend("Recommend music", "I'm not angry")?.trackId, 5);
  assert.equal(recommend("我睡不着", "我不觉得难过")?.trackId, 1);
  assert.equal(recommend("推荐一首音乐", "I'm angry")?.trackId, 9);
  assert.equal(recommend("我睡不着，推荐首歌", "I'm angry")?.trackId, 1);
  assert.equal(recommend("Hello", "I feel lonely"), undefined);
  assert.equal(recommend("我想听听你的建议", "我心里很孤独"), undefined);
  assert.equal(recommend("I play music at school"), undefined);
  assert.equal(recommend("How can I fix my laptop?", "I can't sleep"), undefined);
});

test("suppress suggestions during crisis, after a refusal, and for talk-only requests", () => {
  for (const text of [
    "I can't sleep and want to die", "好焦虑，想伤害自己", "I'm in danger. Play music",
    "我不想听音乐，我很孤独", "I just want to talk. I'm stressed",
    "no thanks", "don't recommend any songs", "我不想听音乐，只想说说",
    "No music, please. I'm angry", "我很难过，只想倾诉",
  ]) {
    assert.equal(recommend(text), undefined, text);
    assert.equal(recommend("Recommend music", text), undefined, text);
    assert.equal(recommend("I'm anxious", text), undefined, text);
    assert.equal(recommend("想听点睡前音乐", text), undefined, text);
  }
});

test("the exported safety and duration checks normalize user input", () => {
  assert.equal(api.isMusicCrisis("I am IN  DANGER"), true);
  assert.equal(api.isMusicRefusal("Don’t recommend any songs"), true);
  assert.equal(api.isMusicRefusal("I don't feel sad"), false);
  assert.equal(api.musicTimeLimit("５ MINUTES"), 300);
  assert.equal(api.musicTimeLimit("a few minutes"), Infinity);
});

test("a denied feeling is not a reason to offer music or to block a new request", () => {
  for (const text of ["I'm not angry", "I don't feel sad", "我不觉得难过", "我沒有感到焦慮"]) {
    assert.equal(recommend(text), undefined, text);
    assert.equal(recommend("Recommend music", text)?.trackId, 5, text);
    assert.equal(recommend("I'm lonely", text)?.trackId, 19, text);
  }
});

test("use the supplied durations and do not recommend a track that exceeds the available time", () => {
  for (const text of ["我只有５分钟，想听音乐", "Can you suggest a five-minute song?", "我只有五分鐘，睡不著"]) {
    assert.equal(recommend(text), undefined, text);
  }
  assert.equal(recommend("Recommend music", "我只有五分钟，睡不着"), undefined);
  assert.equal(recommend("I need music for a few minutes")?.trackId, 5);
  assert.equal(recommend("我想听几分钟音乐")?.trackId, 5);
  assert.equal(recommend("Recommend music", "I only have a few minutes")?.trackId, 5);
  assert.equal(recommend("Recommend music", "I only have 6 minutes")?.trackId, 12);
  assert.equal(recommend("Recommend a 7-minute song", "I only had 5 minutes")?.trackId, 5);
  assert.equal(recommend("I'm angry and have 6 minutes")?.trackId, 12);
  assert.equal(recommend("睡不着，只有7分钟")?.trackId, 1);
  assert.equal(api.recommendMusic("I need music", undefined, []), undefined);
  assert.equal(api.recommendMusic("I need music", undefined, [{ id: 5, durationSeconds: 0 }]), undefined);
  const shortTrack = [{ id: 1, durationSeconds: 300 }];
  assert.equal(api.recommendMusic("I can't sleep, only 5 minutes", undefined, shortTrack)?.trackId, 1);
});

test("a swapped track preserves the original limit and cannot reappear in the same conversation", () => {
  const first = recommend("我睡不着，只有7分钟");
  assert.equal(first.limit, 420);
  const other = api.recommendMusic("我睡不着，只有7分钟", undefined, tracks, [first.trackId]);
  assert.equal(other.trackId, 5);
  assert.equal(other.limit, first.limit);
  assert.equal(api.recommendMusic("我睡不着，只有7分钟", undefined, tracks, [1, 5, 8, 12, 19]), undefined);
  assert.equal(api.isMusicRequest("No music, please"), false);
  assert.equal(api.isMusicRequest("I need a song"), true);
});
