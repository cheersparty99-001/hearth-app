import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Render the actual callbacks without native views or a live authentication service.
function screen(path, auth) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    },
  });
  const state = [];
  const alerts = [];
  const routes = [];
  const buttons = new Map();
  const fields = [];
  let index;
  const react = {
    useCallback: fn => fn,
    useRef: value => state[index++] ??= { current: value },
    useState: initial => {
      const key = index++;
      if (!(key in state)) state[key] = initial;
      return [state[key], value => { state[key] = value; }];
    },
    createElement(type, props, ...children) {
      if (type === "TextInput") fields.push(props);
      if (type === "Pressable") {
        const label = props.accessibilityRole === "checkbox"
          ? "consent"
          : children.find(child => child?.text)?.text;
        if (label) buttons.set(label, props);
      }
      return { text: type === "Text" ? children[0] : undefined };
    },
  };
  const modules = {
    react: { ...react, default: react },
    "react-native": {
      Text: "Text", TextInput: "TextInput", Pressable: "Pressable",
      Dimensions: { get: () => ({ width: 400 }) }, Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
      Alert: { alert: (...args) => alerts.push(args) },
    },
    "expo-router": {
      useFocusEffect() {}, useLocalSearchParams: () => ({ mode: "signin" }),
      useRouter: () => ({ replace: route => routes.push(route) }),
    },
    "../context/AuthContext": { useAuth: () => auth },
    "../../context/AuthContext": { useAuth: () => auth },
    "../../lib/supabase": { supabase: { from: () => ({ upsert: auth.save }) } },
    "../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
  };
  const api = {};
  runInNewContext(outputText, { exports: api, require: name => modules[name] ?? {} });
  const render = () => {
    index = 0;
    fields.length = 0;
    buttons.clear();
    api.default();
  };
  render();
  return { render, buttons, fields, alerts, routes };
}

test("cancelling a provider leaves the user on the form and permits a retry", async () => {
  let calls = 0;
  const view = screen("app/onboarding.tsx", {
    signInWithProvider: async () => { calls++; return { error: null }; },
  });
  view.buttons.get("consent").onPress();
  view.render();
  const press = view.buttons.get("Continue with Apple").onPress;
  await Promise.all([press(), press()]);
  assert.equal(calls, 1);
  assert.deepEqual(view.routes, []);
  assert.deepEqual(view.alerts, []);
  await press();
  assert.equal(calls, 2);
});

test("a failed password submission unlocks the form and does not send parallel requests", async () => {
  let calls = 0;
  const view = screen("app/onboarding.tsx", {
    signIn: async () => { calls++; throw new Error(); },
  });
  view.fields[0].onChangeText("member@example.test");
  view.fields[1].onChangeText("fixture-only");
  view.render();
  const press = view.buttons.get("Sign in").onPress;
  await Promise.all([press(), press()]);
  assert.equal(calls, 1);
  assert.equal(view.alerts[0][0], "Sign in failed");
  view.render();
  assert.equal(view.buttons.get("Sign in").disabled, false);
});

test("profile failures leave the name editable and let the user retry signing out", async () => {
  const view = screen("app/(tabs)/profile.tsx", {
    user: { id: "member" },
    save: async () => { throw new Error(); },
    signOut: async () => { throw new Error(); },
  });
  view.fields[0].onChangeText("New name");
  view.render();
  await view.buttons.get("Save").onPress();
  assert.equal(view.alerts[0][0], "Could not save");
  view.render();
  assert.equal(view.fields[0].editable, true);
  view.buttons.get("Sign Out").onPress();
  await view.alerts[1][2][1].onPress();
  assert.equal(view.alerts[2][0], "Could not sign out");
  view.render();
  assert.equal(view.buttons.get("Sign Out").disabled, false);
});
