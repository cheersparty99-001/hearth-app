import assert from "node:assert/strict";
import test from "node:test";
import { progressFrame } from "../lib/meditationProgress.ts";

test("a playing session moves continuously until the next audio sample", () => {
  const first = progressFrame(2_000, 10_000, true, false);
  const next = progressFrame(2_500, 10_000, true, false);
  assert.deepEqual(first, { ratio: 0.2, target: 0.25, milliseconds: 500 });
  assert.equal(first.target, next.ratio);
  assert.deepEqual(progressFrame(9_875, 10_000, true, false), {
    ratio: 0.9875, target: 1, milliseconds: 125,
  });
});

test("pausing, seeking and reduced motion respect the actual playback position", () => {
  assert.deepEqual(progressFrame(8_000, 10_000, false, false), {
    ratio: 0.8, target: 0.8, milliseconds: 0,
  });
  assert.equal(progressFrame(1_000, 10_000, true, false).ratio, 0.1);
  assert.deepEqual(progressFrame(1_000, 10_000, true, true), {
    ratio: 0.1, target: 0.1, milliseconds: 0,
  });
});

test("unloaded tracks and out-of-range samples never project past the track", () => {
  for (const duration of [0, -1, Number.NaN, Infinity]) {
    assert.deepEqual(progressFrame(1_000, duration, true, false), {
      ratio: 0, target: 0, milliseconds: 0,
    });
  }
  assert.equal(progressFrame(-1, 10_000, true, false).ratio, 0);
  assert.deepEqual(progressFrame(11_000, 10_000, true, false), {
    ratio: 1, target: 1, milliseconds: 0,
  });
});
