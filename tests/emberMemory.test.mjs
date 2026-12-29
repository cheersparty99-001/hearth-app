import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../components/EmberMemory.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
});
const original = { summary: "I prefer short exercises", enabled: true, revision: 0, updated_at: "first", context_after: null };

async function memoryScreen(initial = original) {
  let snapshot = initial;
  let failWrite = false;
  let effect;
  let cleanup;
  let attempt;
  let index;
  let editor;
  const state = [];
  const buttons = new Map();
  const alerts = [];
  const writes = [];
  const react = {
    useState(value) {
      const slot = index++;
      if (!(slot in state)) state[slot] = value;
      return [state[slot], next => { state[slot] = typeof next === "function" ? next(state[slot]) : next; }];
    },
    useRef: value => state[index++] ??= { current: value },
    useEffect(fn, deps) {
      if (attempt !== deps[1]) {
        attempt = deps[1];
        effect = fn;
      }
    },
    createElement(type, props, ...children) {
      if (type === "TextInput") editor = props;
      if (type === "Pressable") buttons.set(children[0].text, props);
      return { text: type === "Text" ? children[0] : undefined };
    },
  };
  const modules = {
    react: { ...react, default: react },
    "react-native": {
      Pressable: "Pressable", Text: "Text", TextInput: "TextInput",
      Alert: { alert: (...args) => alerts.push(args) },
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
    },
    "../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../lib/supabase": { supabase: {} },
    "../lib/history": {
      readMemory: async (_, user) => {
        assert.equal(user, "member");
        return snapshot;
      },
      changeMemory: async (_, user, previous, action, summary) => {
        writes.push({ user, previous, action, summary });
        if (failWrite) throw new Error("Conflict");
        snapshot = { ...original, enabled: action !== "disable", summary: summary ?? null, revision: (previous?.revision ?? 0) + 1 };
        return snapshot;
      },
    },
  };
  const api = {};
  runInNewContext(outputText, { exports: api, require: id => modules[id] ?? {} });
  const render = () => {
    index = 0;
    editor = undefined;
    buttons.clear();
    api.default({ userId: "member", reducedMotion: true, onClose() {} });
    if (effect) {
      cleanup?.();
      cleanup = effect();
      effect = undefined;
    }
  };
  const reload = async () => {
    render();
    await new Promise(resolve => setImmediate(resolve));
    render();
  };
  await reload();
  return {
    render, reload, buttons, alerts, writes,
    edit: text => editor.onChangeText(text),
    press: label => buttons.get(label).onPress(),
    approve: () => alerts.at(-1)[2][1].onPress(),
    fail: () => { failWrite = true; },
    unmount: () => cleanup(),
  };
}

test("editing needs a nonempty change and confirmation against the loaded account revision", async () => {
  const view = await memoryScreen();
  view.press("Edit memory");
  view.render();
  assert.equal(view.buttons.get("Save changes").disabled, true);
  view.edit("   ");
  view.render();
  assert.equal(view.buttons.get("Save changes").disabled, true);
  view.edit("  Short music  ");
  view.render();
  view.press("Save changes");
  assert.equal(view.writes.length, 0);
  assert.match(view.alerts[0][1], /Past chats stay readable/);
  await Promise.all([view.approve(), view.approve()]);
  assert.deepEqual(view.writes, [{ user: "member", previous: original, action: "edit", summary: "Short music" }]);
});

test("clearing keeps memory enabled and disabling and reenabling require separate confirmation", async () => {
  const view = await memoryScreen();
  for (const action of ["Clear memory", "Turn off memory", "Turn on memory"]) {
    view.press(action);
    await view.approve();
    view.render();
  }
  assert.deepEqual(view.writes.map(write => write.action), ["clear", "disable", "enable"]);
  assert.equal(view.buttons.has("Start fresh"), true);
});

test("conflicts force a fresh read and stale confirmations cannot act after unmount", async () => {
  const view = await memoryScreen();
  view.fail();
  view.press("Clear memory");
  await view.approve();
  view.render();
  assert.equal(view.buttons.has("Clear memory"), false);
  view.press("Reload memory");
  await view.reload();
  view.press("Turn off memory");
  view.unmount();
  await view.approve();
  assert.equal(view.writes.length, 1);
});
