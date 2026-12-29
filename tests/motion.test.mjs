import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function load(path, modules) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
    },
  });
  const api = {};
  runInNewContext(outputText, { exports: api, require: id => modules[id] ?? {} });
  return api;
}

function preference() {
  const pending = Promise.withResolvers();
  const updates = [];
  let listener;
  let effect;
  let removed = false;
  const motion = load("lib/motion.ts", {
    react: {
      createContext: () => ({}),
      useState: initial => [initial, value => updates.push(value)],
      useEffect: fn => { effect = fn; },
    },
    "react-native": {
      AccessibilityInfo: {
        isReduceMotionEnabled: () => pending.promise,
        addEventListener(name, fn) {
          assert.equal(name, "reduceMotionChanged");
          listener = fn;
          return { remove() { removed = true; } };
        },
      },
    },
  });
  const initial = motion.useMotionPreference();
  const cleanup = effect();
  return { initial, pending, updates, listener, cleanup, removed: () => removed };
}

test("a newer system preference wins over a pending startup read", async () => {
  const view = preference();
  assert.equal(view.initial, true);
  view.listener(false);
  view.pending.resolve(true);
  await view.pending.promise;
  assert.deepEqual(view.updates, [false]);
  view.listener(true);
  assert.deepEqual(view.updates, [false, true]);
  view.cleanup();
  assert.equal(view.removed(), true);
});

test("startup honors a successful read and ignores a late result after unmount", async () => {
  const active = preference();
  active.pending.resolve(false);
  await active.pending.promise;
  assert.deepEqual(active.updates, [false]);
  active.cleanup();

  const unmounted = preference();
  unmounted.cleanup();
  unmounted.pending.resolve(false);
  await unmounted.pending.promise;
  assert.deepEqual(unmounted.updates, []);
});

test("a failed preference read keeps motion reduced until the next system event", async () => {
  const view = preference();
  view.pending.reject(new Error("Unavailable"));
  await assert.rejects(view.pending.promise);
  assert.equal(view.initial, true);
  assert.deepEqual(view.updates, []);
  view.listener(false);
  assert.deepEqual(view.updates, [false]);
  view.cleanup();
});

test("progress uses the native driver, stops on preference changes and cleans up on unmount", () => {
  const events = [];
  let reduced = false;
  let value;
  let cleanup;
  const motion = load("lib/motion.ts", {
    react: {
      createContext: () => ({}),
      useContext: () => reduced,
      useState: initial => [value ??= initial()],
      useLayoutEffect: run => {
        cleanup?.();
        cleanup = run();
      },
    },
    "react-native": {
      Easing: { out: easing => easing, quad: () => {} },
      Animated: {
        Value: class {
          constructor(initial) { this.current = initial; }
          setValue(next) {
            this.current = next;
            events.push("snap");
          }
        },
        timing(fill, options) {
          assert.equal(fill, value);
          assert.equal(options.useNativeDriver, true);
          assert.equal(options.isInteraction, false);
          return {
            start: () => events.push(options.toValue),
            stop: () => events.push("stop"),
          };
        },
      },
    },
  });
  const first = motion.useProgressFill(0.25);
  assert.equal(first.transform[0].scaleX, value);
  reduced = true;
  motion.useProgressFill(0.75);
  assert.equal(value.current, 0.75);
  assert.deepEqual(events, [0.25, "stop", "snap"]);
  reduced = false;
  motion.useProgressFill(1);
  cleanup();
  assert.deepEqual(events, [0.25, "stop", "snap", 1, "stop"]);
});

function onboarding(mode, reduced) {
  const scrolls = [];
  const buttons = new Map();
  let pager;
  const react = {
    useRef: current => ({ current }),
    useState: initial => [initial, () => {}],
    useLayoutEffect: effect => effect(),
    createElement(type, props, ...children) {
      if (type === "ScrollView" && props.horizontal) {
        pager = props;
        props.ref.current = { scrollTo: options => scrolls.push(options) };
      }
      if (type === "Pressable" && children[0]?.text) buttons.set(children[0].text, props);
      if (typeof type === "function") return type(props);
      return { text: type === "Text" ? children[0] : undefined };
    },
  };
  const screen = load("app/onboarding.tsx", {
    react: { ...react, default: react },
    "react-native": {
      ScrollView: "ScrollView", Pressable: "Pressable", Text: "Text",
      useWindowDimensions: () => ({ width: 400 }),
      Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
    },
    "expo-router": { useRouter: () => ({}), useLocalSearchParams: () => ({ mode }) },
    "../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../context/AuthContext": { useAuth: () => ({}) },
    "../lib/motion": { useReducedMotion: () => reduced },
  });
  screen.default();
  return { pager, buttons, scrolls };
}

test("direct sign-in opens the form without scrolling through onboarding", () => {
  for (const reduced of [true, false]) {
    const view = onboarding("signin", reduced);
    assert.equal(view.pager.scrollEnabled, false);
    assert.equal(view.pager.onScroll, undefined);
    assert.equal(view.pager.contentOffset, undefined);
    assert.equal(view.buttons.has("Sign in"), true);
    assert.equal(view.buttons.has("Next"), false);
    assert.equal(view.buttons.has("Skip"), false);
    assert.deepEqual(view.scrolls, []);
  }
});

test("the onboarding skip action respects the current motion preference", () => {
  for (const reduced of [true, false]) {
    const view = onboarding(undefined, reduced);
    view.buttons.get("Skip").onPress();
    assert.equal(view.scrolls.length, 1);
    assert.equal(view.scrolls[0].x, 800);
    assert.equal(view.scrolls[0].animated, !reduced);
  }
});
