import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createChatScroll } from "../lib/chatScroll.ts";

function load(path, modules, globals = {}) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  const api = {};
  runInNewContext(outputText, { exports: api, require: id => modules[id] ?? {}, ...globals });
  return api;
}

function storage() {
  const values = new Map();
  const store = {
    getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async key => { values.delete(key); },
  };
  const open = () => load("lib/consent.ts", { "expo-secure-store": store });
  return { store, open, values };
}

test("only the current account's explicit consent survives a relaunch", async () => {
  const { open, values } = storage();
  const consent = open();
  assert.equal(await consent.canShareWithEmber("a"), false);
  await consent.allowEmberSharing("a");
  assert.equal(await open().canShareWithEmber("a"), true);
  assert.equal(await open().canShareWithEmber("b"), false);
  values.set([...values.keys()][0], "obsolete");
  assert.equal(await open().canShareWithEmber("a"), false);
  await consent.clearEmberSharing("a");
  assert.equal(values.size, 0);
});

test("withdrawal wins over a pending grant and stale storage reads", async () => {
  const { open } = storage();
  const consent = open();
  const granting = consent.allowEmberSharing("a");
  const withdrawing = consent.clearEmberSharing("a");
  assert.equal(await consent.canShareWithEmber("a"), false);
  await Promise.all([granting, withdrawing]);
  assert.equal(await open().canShareWithEmber("a"), false);
  await consent.allowEmberSharing("a");
  const pending = consent.canShareWithEmber("a");
  await consent.clearEmberSharing("a");
  assert.equal(await pending, false);
});

test("a failed deletion stores an explicit denial that survives relaunch", async () => {
  const { store, open, values } = storage();
  const consent = open();
  await consent.allowEmberSharing("a");
  const remove = store.deleteItemAsync;
  store.deleteItemAsync = async () => { throw new Error("Delete failed"); };
  await consent.clearEmberSharing("a");
  assert.deepEqual([...values.values()], ["denied-v1"]);
  assert.equal(await open().canShareWithEmber("a"), false);
  store.deleteItemAsync = remove;
  await open().clearEmberSharing("a");
  assert.equal(values.size, 0);
});

test("if storage fails completely, withdrawal stays blocked in memory and reports failure", async () => {
  const { store, open } = storage();
  const consent = open();
  await consent.allowEmberSharing("a");
  store.deleteItemAsync = async () => { throw new Error("Delete failed"); };
  store.setItemAsync = async () => { throw new Error("Write failed"); };
  await assert.rejects(consent.clearEmberSharing("a"), /Write failed/);
  assert.equal(await consent.canShareWithEmber("a"), false);
});

// Exercise the actual send callbacks without native views or network requests.
async function conversation() {
  const { open, store } = storage();
  const consent = open();
  const alerts = [];
  const requests = [];
  const writes = [];
  const state = [];
  const effects = [];
  const frames = new Map();
  let frameId = 0;
  const schedule = fn => {
    frames.set(++frameId, fn);
    return frameId;
  };
  const cancel = id => frames.delete(id);
  let index;
  let draft;
  let send;
  let quick;
  let list;
  let onReply;
  const react = {
    memo: component => component,
    useState(initial) {
      const key = index++;
      if (!(key in state)) state[key] = typeof initial === "function" ? initial() : initial;
      return [state[key], next => { state[key] = typeof next === "function" ? next(state[key]) : next; }];
    },
    useRef: value => state[index++] ??= { current: value },
    useEffect: effect => effects.push(effect),
    createElement(type, props) {
      if (type === "FlatList") list = props;
      if (props?.accessibilityLabel === "Message Ember") draft = props;
      if (props?.accessibilityLabel === "Send message") send = props.onPress;
      if (props?.key === "Reflect") quick = props.onPress;
      return { type, props };
    },
  };
  const chat = load("app/(tabs)/chat.tsx", {
    react: { ...react, default: react },
    "react-native": {
      Alert: { alert: (...args) => alerts.push(args) },
      FlatList: "FlatList",
      Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
    },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../context/AuthContext": { useAuth: () => ({ user: { id: "a", email: "private@example.test" } }) },
    "../../lib/consent": consent,
    "../../lib/motion": { useReducedMotion: () => true },
    "../../lib/chatScroll": { createChatScroll: scroll => createChatScroll(scroll, schedule, cancel) },
    "../../lib/crisis": { mentionsSelfHarm: () => false },
    "../../lib/history": {
      loadHistory: async () => ({ messages: [], turns: 3, memory: null, memoryError: false }),
    },
    "../../lib/claude": {
      MAX_MESSAGE_LENGTH: 4000,
      chatWithEmberStream: async (_, delta, context) => {
        requests.push(context);
        await onReply?.(delta);
        return "Reply";
      },
      updateMemory: async () => { requests.push("memory"); },
    },
    "../../lib/supabase": {
      supabase: {
        from(table) {
          return {
            select() { return this; },
            eq() { return this; },
            order() { return this; },
            limit() { return this; },
            maybeSingle: async () => ({ data: table === "profiles" ? { name: "private" } : null }),
            insert(row) { writes.push(row); return this; },
            single: async () => ({ data: { id: String(writes.length), created_at: "2026-01-01T00:00:00Z" } }),
          };
        },
      },
    },
  }, {
    requestAnimationFrame: schedule,
    cancelAnimationFrame: cancel,
  });
  const render = () => {
    index = 0;
    effects.length = 0;
    const screen = chat.default();
    screen.type(screen.props);
  };
  render();
  effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  render();
  return {
    consent, store, alerts, requests, writes, render,
    frames,
    list: () => list,
    draft: () => draft,
    send: () => send(),
    quick: () => quick(),
    onReply: fn => { onReply = fn; },
  };
}

test("typing keeps the conversation data and list callbacks stable", async () => {
  const view = await conversation();
  const before = view.list();
  assert.equal(typeof before.onContentSizeChange, "function");
  for (const text of ["H", "He", "Hello"]) {
    view.draft().onChangeText(text);
    view.render();
    assert.equal(view.draft().value, text);
    assert.equal(view.list().data, before.data);
    assert.equal(view.list().renderItem, before.renderItem);
    assert.equal(view.list().keyExtractor, before.keyExtractor);
    assert.equal(view.list().onContentSizeChange, before.onContentSizeChange);
  }
  assert.equal(view.writes.length, 0);
  assert.equal(view.requests.length, 0);
  assert.equal(view.frames.size, 0);
});

test("streaming batches a burst into a single frame and cancels stale frames on completion", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.onReply(delta => {
    for (let i = 0; i < 100; i++) delta("a");
    assert.equal(view.frames.size, 1);
    const [renderFrame] = view.frames.values();
    view.frames.clear();
    renderFrame();
    view.render();
    assert.equal(view.list().data.at(-1).content, "a".repeat(100));
    delta("b");
    assert.equal(view.frames.size, 1);
  });
  await view.quick();
  view.render();
  assert.equal(view.frames.size, 0);
  assert.equal(view.list().data.at(-1).content, "Reply");
});

test("declining keeps the draft, and quick actions also require explicit consent", async () => {
  const view = await conversation();
  view.draft().onChangeText("My draft");
  view.render();
  await view.send();
  assert.equal(view.alerts[0][2][0].style, "cancel");
  view.render();
  assert.equal(view.draft().value, "My draft");
  await view.quick();
  assert.equal(view.alerts.length, 2);
  assert.equal(view.requests.length, 0);
  assert.equal(view.writes.length, 0);
  view.onReply(() => view.consent.clearEmberSharing("a"));
  const approve = view.alerts[1][2][1].onPress;
  await Promise.all([approve(), approve()]);
  assert.equal(view.requests.length, 1);
  assert.equal(view.requests[0].name, undefined);
  assert.equal(view.writes.length, 2);
  assert.equal(await view.consent.canShareWithEmber("a"), false);
});

test("a storage read or write failure prevents sending", async () => {
  const view = await conversation();
  const read = view.store.getItemAsync;
  view.store.getItemAsync = async () => { throw new Error("Unavailable"); };
  await view.quick();
  assert.equal(view.alerts[0][0], "Could not check sharing permission");
  view.store.getItemAsync = read;
  view.store.setItemAsync = async () => { throw new Error("Unavailable"); };
  await view.quick();
  await view.alerts[1][2][1].onPress();
  assert.equal(view.requests.length, 0);
  assert.equal(view.writes.length, 0);
});

test("Profile offers withdrawal, preserves consent on cancel and clears it on deletion", async () => {
  const { open } = storage();
  const consent = open();
  const alerts = [];
  const actions = new Map();
  const react = {
    useCallback: fn => fn,
    useState: initial => [initial, () => {}],
    useRef: value => ({ current: value }),
    createElement(type, props, ...children) {
      if (props?.label) actions.set(props.label, props.onPress);
      if (type === "Pressable" && children.some(child => child?.text === "Delete Account")) {
        actions.set("Delete Account", props.onPress);
      }
      return { text: type === "Text" ? children[0] : undefined };
    },
  };
  const profile = load("app/(tabs)/profile.tsx", {
    "../../lib/motion": { useReducedMotion: () => true },
    react: { ...react, default: react },
    "react-native": {
      Text: "Text", Pressable: "Pressable",
      Alert: { alert: (...args) => alerts.push(args) },
      StyleSheet: { create: styles => styles },
    },
    "expo-router": {
      useFocusEffect() {},
      useRouter: () => ({ canDismiss: () => false, replace() {} }),
    },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../context/AuthContext": { useAuth: () => ({ user: { id: "a" } }) },
    "../../lib/consent": consent,
    "../../lib/journey": { clearPendingJourney: async () => {} },
    "../../lib/supabase": {
      supabase: {
        functions: { invoke: async () => ({ data: { deleted: true } }) },
        auth: { signOut: async () => ({ error: null }) },
      },
    },
  });
  profile.default();
  assert.equal(actions.has("Notifications"), false);
  await consent.allowEmberSharing("a");
  actions.get("Ember sharing")();
  assert.equal(alerts[0][2][0].style, "cancel");
  assert.equal(await consent.canShareWithEmber("a"), true);
  await alerts[0][2][1].onPress();
  assert.equal(alerts[1][0], "Sharing turned off");
  assert.equal(await open().canShareWithEmber("a"), false);
  await consent.allowEmberSharing("a");
  actions.get("Delete Account")();
  await alerts.at(-1)[2][1].onPress();
  assert.equal(await open().canShareWithEmber("a"), false);
});
