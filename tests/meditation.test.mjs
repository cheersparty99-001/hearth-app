import assert from "node:assert/strict";
import test from "node:test";
import { createMeditationPlayback } from "../lib/meditationPlayback.ts";

const tracks = [
  { id: 1, title: "First", day: "Day 1", source: 1 },
  { id: 2, title: "Second", day: "Day 2", source: 2 },
];

function setup(t, configure = async () => {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const calls = [];
  const players = [];
  let state;
  function createPlayer(source) {
    const sound = {
      isLoaded: true,
      playing: false,
      currentTime: 0,
      addListener(event, listener) {
        assert.equal(event, "playbackStatusUpdate");
        this.emit = listener;
        return { remove: () => calls.push("unsubscribe") };
      },
      setActiveForLockScreen(active, metadata, options) {
        assert.equal(active, true);
        assert.equal(metadata.title, tracks[source - 1].title);
        assert.equal(options.showSeekForward, true);
        assert.equal(options.showSeekBackward, true);
        calls.push("activate " + source);
      },
      clearLockScreenControls() { calls.push("clear"); },
      play() {
        calls.push("play");
        this.playing = true;
        this.emit({ isLoaded: true, playing: true, duration: 120, currentTime: this.currentTime });
      },
      pause() {
        calls.push("pause");
        this.playing = false;
        this.emit({ isLoaded: true, playing: false, duration: 120, currentTime: this.currentTime });
      },
      release() { calls.push("release"); },
    };
    players.push(sound);
    return sound;
  }
  const playback = createMeditationPlayback(tracks, configure, createPlayer, next => { state = next; });
  t.after(() => playback.dispose());
  return { playback, players, calls, state: () => state };
}

test("configure audio before activation and retain controls on pause and resume", async t => {
  const { playback, calls, players, state } = setup(t, async mode => {
    assert.equal(mode.interruptionMode, "doNotMix");
    assert.equal(mode.shouldPlayInBackground, true);
  });
  await playback.load(tracks[0]);
  players[0].currentTime = 5;
  playback.toggle();
  assert.equal(state().isPlaying, false);
  assert.equal(state().position, 5_000);
  playback.toggle();
  assert.equal(state().isPlaying, true);
  assert.equal(state().position, 5_000);
  playback.dispose();
  assert.deepEqual(calls, ["activate 1", "play", "pause", "play", "unsubscribe", "clear", "release"]);
});

test("a delayed audio setup cannot start a replaced or disposed track", async t => {
  const { playback, calls } = setup(t);
  const first = playback.load(tracks[0]);
  await playback.load(tracks[1]);
  await first;
  assert.deepEqual(calls, ["activate 2", "play"]);
  const pending = playback.load(tracks[0]);
  playback.dispose();
  await pending;
  assert.deepEqual(calls, ["activate 2", "play", "unsubscribe", "clear", "release"]);
});

test("duplicate finish events advance once and stale errors cannot clear the next track", async t => {
  const { playback, calls, players, state } = setup(t);
  await playback.load(tracks[0]);
  players[0].emit({ didJustFinish: true });
  players[0].emit({ didJustFinish: true });
  t.mock.timers.tick(1);
  await Promise.resolve();
  players[0].emit({ error: "stale" });
  assert.deepEqual(calls, ["activate 1", "play", "unsubscribe", "clear", "release", "activate 2", "play"]);
  assert.equal(state().loadError, null);
  players[1].emit({ didJustFinish: true });
  t.mock.timers.tick(1);
  assert.equal(state().isPlaying, false);
  assert.equal(state().position, 0);
  assert.deepEqual(calls.slice(-3), ["unsubscribe", "clear", "release"]);
});

test("sleep expiry wins over a queued next track after the device wakes", async t => {
  const { playback, calls, players, state } = setup(t);
  await playback.load(tracks[0]);
  playback.setSleepTimer(5);
  players[0].emit({ isLoaded: true, playing: true, duration: 120, currentTime: 119 });
  players[0].emit({ didJustFinish: true });
  t.mock.timers.setTime(Date.now() + 300_000);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(state().sleepMinutes, null);
  assert.equal(state().isPlaying, false);
  assert.equal(state().position, 0);
  assert.deepEqual(calls, ["activate 1", "play", "unsubscribe", "clear", "release"]);
});

test("the replacement timer pauses at the new deadline and resumes at the same position", async t => {
  const { playback, calls, players, state } = setup(t);
  await playback.load(tracks[0]);
  playback.setSleepTimer(5);
  playback.setSleepTimer(10);
  await playback.load(tracks[1]);
  t.mock.timers.tick(300_000);
  assert.equal(state().isPlaying, true);
  players[1].currentTime = 42;
  t.mock.timers.tick(300_000);
  assert.equal(state().isPlaying, false);
  assert.equal(state().sleepMinutes, null);
  assert.equal(state().position, 42_000);
  assert.deepEqual(calls.slice(-2), ["clear", "pause"]);
  playback.toggle();
  assert.equal(players.length, 2);
  assert.equal(state().isPlaying, true);
  assert.equal(state().position, 42_000);
  assert.deepEqual(calls.slice(-4), ["clear", "pause", "activate 2", "play"]);
});

test("sleep expiry releases a player that has not loaded yet", async t => {
  const { playback, calls, players, state } = setup(t);
  await playback.load(tracks[0]);
  players[0].isLoaded = false;
  playback.setSleepTimer(5);
  t.mock.timers.tick(300_000);
  assert.equal(state().isPlaying, false);
  assert.equal(state().sleepMinutes, null);
  assert.deepEqual(calls.slice(-3), ["unsubscribe", "clear", "release"]);
});
