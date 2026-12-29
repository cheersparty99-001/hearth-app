import assert from "node:assert/strict";
import test from "node:test";
import { detectMode, isClosing, nextTrack } from "../lib/emberActions.ts";

test("explicit bilingual requests switch modes without inferring intent from feelings", () => {
  for (const [message, expected] of [
    ["我累死了。先别教我怎么做。", "listen"],
    ["我只想有人听我说", "listen"],
    ["Just listen, please.", "listen"],
    ["I don’t want advice. I just want to vent.", "listen"],
    ["那你帮我理一下", "reflect"],
    ["Help me sort this out", "reflect"],
    ["我想安静一下", "relax"],
    ["Help me unwind", "relax"],
    ["我不想放松", undefined],
    ["I feel lonely", undefined],
    ["我睡不着", undefined],
    ["Please don't give me advice, I just want to relax.", "listen"],
  ]) {
    assert.equal(detectMode(message), expected, message);
  }
});

test("a clear end to the conversation is distinct from stopping an activity or quoting someone", () => {
  for (const message of [
    "今天先这样。", "好，今天先这样吧，谢谢", "先到这里", "今晚就到這裡吧", "下次再聊", "晚安",
    "Let's stop.", "That’s all for today, thanks.", "I'm done for now", "Good night!",
  ]) {
    assert.equal(isClosing(message), true, message);
  }
  for (const message of [
    "我还不想结束对话", "他说今天先这样", "今天先这样吗？", "今天先这样，我还有件事",
    "Let's stop the music", "I'm not done", "I said goodbye to a friend", "I'm done with work",
    "I want to end my life", "我想结束生命",
  ]) {
    assert.equal(isClosing(message), false, message);
  }
});

test("a replacement stays within the time limit and skips previously declined tracks", () => {
  const tracks = [
    { id: 1, durationSeconds: 410 },
    { id: 2, durationSeconds: 430 },
    { id: 3, durationSeconds: 420 },
    { id: 4, durationSeconds: 0 },
    { id: 5, durationSeconds: 318 },
  ];
  assert.equal(nextTrack(tracks, [1], 420), 3);
  assert.equal(nextTrack(tracks, [1, 3], 420), 5);
  assert.equal(nextTrack(tracks, [1, 3, 5], 420), undefined);
  assert.equal(nextTrack(tracks, [], 300), undefined);
});
