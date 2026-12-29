import assert from "node:assert/strict";
import test from "node:test";
import { createChatScroll } from "../lib/chatScroll.ts";

function setup() {
  const pending = new Map();
  const scrolls = [];
  let sequence = 0;
  const scroll = createChatScroll(
    animated => scrolls.push(animated),
    callback => {
      pending.set(++sequence, callback);
      return sequence;
    },
    id => pending.delete(id),
  );
  const flush = () => {
    for (const callback of pending.values()) callback();
    pending.clear();
  };
  return { scroll, scrolls, pending, flush };
}

function metrics(y, height = 1000, viewport = 500) {
  return {
    nativeEvent: {
      contentOffset: { y },
      contentSize: { height },
      layoutMeasurement: { height: viewport },
    },
  };
}

test("content bursts and keyboard resize share one frame and never animate each token", () => {
  const { scroll, scrolls, pending, flush } = setup();
  for (let i = 0; i < 100; i++) scroll.layoutChanged();
  assert.equal(pending.size, 1);
  flush();
  scroll.onScroll(metrics(500, 1000, 240));
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, [false, false]);
});

test("dragging into history cancels a queued scroll until the reader returns to the bottom", () => {
  const { scroll, scrolls, pending, flush } = setup();
  scroll.layoutChanged();
  scroll.beginDrag();
  scroll.onScroll(metrics(280));
  scroll.layoutChanged();
  scroll.endDrag(metrics(280));
  scroll.layoutChanged();
  assert.equal(pending.size, 0);
  scroll.onScroll(metrics(490));
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, [false]);
});

test("sending a message resumes following once and unmount cancels any pending scroll", () => {
  const { scroll, scrolls, pending, flush } = setup();
  scroll.beginDrag();
  scroll.endDrag(metrics(200));
  scroll.sent();
  scroll.layoutChanged();
  flush();
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, [true, false]);
  scroll.layoutChanged();
  scroll.cancelPending();
  assert.equal(pending.size, 0);
});

test("a fast upward fling cancels the queued follow even when the drag ended near the bottom", () => {
  const { scroll, scrolls, pending, flush } = setup();
  scroll.beginDrag();
  scroll.endDrag(metrics(480));
  scroll.layoutChanged();
  assert.equal(pending.size, 1);
  scroll.beginMomentum();
  scroll.onScroll(metrics(250));
  scroll.layoutChanged();
  assert.equal(pending.size, 0);
  scroll.endMomentum(metrics(250));
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, []);
  scroll.beginDrag();
  scroll.endDrag(metrics(380));
  scroll.beginMomentum();
  scroll.endMomentum(metrics(500));
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, [false]);
});

test("momentum callbacks from a programmatic scroll do not interrupt following", () => {
  const { scroll, scrolls, flush } = setup();
  scroll.sent();
  scroll.layoutChanged();
  flush();
  scroll.beginMomentum();
  scroll.onScroll(metrics(250));
  scroll.layoutChanged();
  flush();
  scroll.endMomentum(metrics(250));
  scroll.layoutChanged();
  flush();
  assert.deepEqual(scrolls, [true, false, false]);
});
