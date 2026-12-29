import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { progressFrame } from "../lib/meditationProgress.ts";
import { initialPlayback } from "../lib/meditationPlayback.ts";
import { requestMeditation, takeMeditationRequest } from "../lib/meditationRequest.ts";

test("a playback request is consumed once and cannot cross accounts", () => {
  requestMeditation("first", 1);
  assert.equal(takeMeditationRequest("first"), 1);
  assert.equal(takeMeditationRequest("first"), undefined);
  requestMeditation("first", 2);
  assert.equal(takeMeditationRequest("second"), undefined);
  assert.equal(takeMeditationRequest("first"), undefined);
});

test("a delayed visit cannot play an expired recommendation", t => {
  t.mock.timers.enable({ apis: ["Date"] });
  requestMeditation("member", 1);
  t.mock.timers.tick(3_999);
  assert.equal(takeMeditationRequest("member"), 1);
  requestMeditation("member", 2);
  t.mock.timers.tick(4_000);
  assert.equal(takeMeditationRequest("member"), undefined);
  assert.equal(takeMeditationRequest("member"), undefined);
});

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

test("position ticks update the readout without changing the screen state or losing seek precision", () => {
  const source = readFileSync(new URL("../app/(tabs)/meditation.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  });
  let update;
  let readout;
  let seek;
  let focus;
  const actions = [];
  let screenChanges = 0;
  const hooks = [];
  let index = 0;
  const react = {
    useState(initial) {
      const slot = index++;
      if (!(slot in hooks)) hooks[slot] = typeof initial === "function" ? initial() : initial;
      return [hooks[slot], next => {
        const value = typeof next === "function" ? next(hooks[slot]) : next;
        if (value !== hooks[slot]) screenChanges++;
        hooks[slot] = value;
      }];
    },
    useMemo: factory => factory(),
    useCallback: callback => callback,
    useLayoutEffect() {},
    useEffect() {},
    createElement(type, props) {
      if (props?.clock) readout = props;
      return { type, props };
    },
  };
  const modules = {
    react: { ...react, default: react },
    "react-native": {
      Animated: { Value: class { interpolate() {} } },
      StyleSheet: { create: styles => styles },
    },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../lib/motion": { useReducedMotion: () => false },
    "expo-router": { useFocusEffect: callback => { focus = callback; } },
    "../../context/AuthContext": { useAuth: () => ({ user: { id: "member" } }) },
    "../../lib/meditationRequest": { takeMeditationRequest },
    "../../lib/meditationTracks": {
      TRACKS: [{ id: 1 }, { id: 2 }],
      formatTrackDuration: () => "6:50",
    },
    "../../lib/meditationPlayback": {
      initialPlayback,
      createMeditationPlayback(tracks, configure, createPlayer, notify) {
        update = notify;
        return {
          seekTo: target => { seek = target; },
          load: track => actions.push(["load", track.id]),
          toggle: () => actions.push(["toggle"]),
        };
      },
    },
  };
  const api = {};
  runInNewContext(outputText, { exports: api, require: name => modules[name] ?? {} });
  const render = () => {
    index = 0;
    api.default();
  };
  render();
  const playing = { ...initialPlayback, activeTrack: { id: 1 }, duration: 120000, isPlaying: true };
  update(playing);
  render();
  const initialChanges = screenChanges;
  const positions = [];
  const unsubscribe = readout.clock.subscribe(() => positions.push(readout.clock.read()));
  update({ ...playing, position: 500 });
  update({ ...playing, position: 1000 });
  update({ ...playing, position: 1000 });
  assert.deepEqual(positions, [500, 1000]);
  assert.equal(screenChanges, initialChanges);
  readout.seekBy(10000);
  assert.equal(seek, 11000);
  unsubscribe();
  update({ ...playing, position: 11000, isPlaying: false });
  assert.deepEqual(positions, [500, 1000]);
  assert.equal(screenChanges, initialChanges + 1);

  render();
  focus();
  requestMeditation("member", 1);
  focus();
  focus();
  assert.deepEqual(actions, [["toggle"]]);

  update(playing);
  render();
  requestMeditation("member", 1);
  focus();
  requestMeditation("member", 99);
  focus();
  assert.deepEqual(actions, [["toggle"]]);

  requestMeditation("member", 2);
  focus();
  focus();
  assert.deepEqual(actions, [["toggle"], ["load", 2]]);
});
