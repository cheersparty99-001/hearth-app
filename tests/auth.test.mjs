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
  const effects = [];
  let index;
  const react = {
    createContext: () => ({ Provider: "Provider" }),
    useMemo: fn => fn(),
    useEffect: fn => effects.push(fn),
    useLayoutEffect() {},
    useCallback: fn => fn,
    useRef: value => state[index++] ??= { current: value },
    useState: initial => {
      const key = index++;
      if (!(key in state)) state[key] = initial;
      return [state[key], value => { state[key] = typeof value === "function" ? value(state[key]) : value; }];
    },
    createElement(type, props, ...children) {
      if (type === "TextInput") fields.push(props);
      if (type === "Pressable") {
        const label = props.accessibilityRole === "checkbox"
          ? "consent"
          : children.find(child => child?.text)?.text;
        if (label) buttons.set(label, props);
      }
      if (typeof type === "function") return type(props);
      return { text: type === "Text" ? children[0] : undefined, value: props?.value };
    },
  };
  const modules = {
    react: { ...react, default: react },
    "react-native": {
      Text: "Text", TextInput: "TextInput", Pressable: "Pressable",
      useWindowDimensions: () => ({ width: 400 }), Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
      Alert: { alert: (...args) => alerts.push(args) },
    },
    "expo-web-browser": { maybeCompleteAuthSession() {}, openAuthSessionAsync: auth.openBrowser },
    "expo-linking": { createURL: path => "hearth://" + path },
    "../lib/supabase": { supabase: { auth } },
    "../lib/accountDeletion": { deleteAccount: auth.deleteAccount },
    "../../lib/accountDeletion": { deleteAccount: auth.deleteAccount },
    "../lib/adultAccess": {
      hasAdultAccess: auth.hasAdultAccess ?? (async () => false),
      rememberAdultAccess: auth.rememberAdultAccess ?? (async () => {}),
    },
    "../lib/recovery-link": { takeRecoveryCode: () => "code" },
    "../lib/recovery": { exchangeRecovery: async () => "temporary", updateRecoveredPassword: auth.update },
    "expo-router": {
      useFocusEffect() {}, useLocalSearchParams: () => ({ mode: "signin" }),
      useRouter: () => ({
        replace: route => routes.push(route),
        push: route => routes.push(route),
      }),
    },
    "../context/AuthContext": { useAuth: () => auth },
    "../lib/motion": { useReducedMotion: () => true },
    "../../lib/motion": { useReducedMotion: () => true },
    "../../lib/adultAccess": { clearAdultAccess: async () => {} },
    "../../context/AuthContext": { useAuth: () => auth },
    "../../lib/supabase": { supabase: { from: () => ({ upsert: auth.save }) } },
    "../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
  };
  const api = {};
  runInNewContext(outputText, { exports: api, require: name => modules[name] ?? {}, URLSearchParams });
  const render = () => {
    index = 0;
    fields.length = 0;
    buttons.clear();
    return api.AuthProvider ? api.AuthProvider({ children: null }).value : api.default({ userId: "member" });
  };
  render();
  return { render, buttons, fields, alerts, routes, effects };
}

test("a signed-in launch enters Home without a timer or duplicate navigation", () => {
  const view = screen("app/index.tsx", { session: { user: { id: "member" } }, loading: false });
  view.effects[0]();
  view.buttons.get("Continue").onPress();
  assert.deepEqual(view.routes, ["/(tabs)/home"]);
});

test("a failed initial session read releases the loading screen", async () => {
  const view = screen("context/AuthContext.tsx", {
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    getSession: async () => { throw new Error("Unavailable"); },
  });
  view.effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.render().loading, false);
  assert.equal(view.render().session, null);
});

test("an older session read cannot override a sign-out event", async () => {
  const read = Promise.withResolvers();
  let listener;
  const view = screen("context/AuthContext.tsx", {
    onAuthStateChange: fn => {
      listener = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getSession: () => read.promise,
  });
  view.effects[0]();
  listener("SIGNED_OUT", null);
  const stale = { user: { id: "member" } };
  listener("INITIAL_SESSION", stale);
  read.resolve({ data: { session: stale } });
  await read.promise;
  assert.equal(view.render().loading, false);
  assert.equal(view.render().session, null);
});

test("provider callbacks require the exact route and unambiguous credentials", async () => {
  const calls = [];
  let url;
  const auth = screen("context/AuthContext.tsx", {
    signInWithOAuth: async () => ({ data: { url: "https://example.test" } }),
    openBrowser: async () => ({ type: "success", url }),
    exchangeCodeForSession: async code => { calls.push(code); return { data: { session: null } }; },
    setSession: async tokens => { calls.push(tokens.access_token); return { data: { session: null } }; },
  }).render();
  const callback = "hearth://auth-callback";
  for (url of [
    callback + "-other?code=ok",
    callback + "?code=one#code=two",
    callback + "?code=one&error_code=expired",
    callback + "?code=one#access_token=two&refresh_token=three",
    callback + "#access_token=one&refresh_token=two&refresh_token=three",
  ]) {
    assert.ok((await auth.signInWithProvider("google", true)).error);
  }
  assert.equal(calls.length, 0);
  url = callback + "?code=one";
  assert.equal((await auth.signInWithProvider("google", true)).error, null);
  url = callback + "#access_token=two&refresh_token=three";
  assert.equal((await auth.signInWithProvider("apple", true)).error, null);
  assert.deepEqual(calls, ["one", "two"]);
});

test("two immediate password reset taps only submit once and a failure permits retry", async () => {
  let calls = 0;
  const view = screen("app/reset-password.tsx", { update: async () => { calls++; return 503; } });
  view.effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  for (const field of view.fields) field.onChangeText("fixture-only");
  view.render();
  const press = view.buttons.get("Update password").onPress;
  await Promise.all([press(), press()]);
  assert.equal(calls, 1);
  view.render();
  await view.buttons.get("Update password").onPress();
  assert.equal(calls, 2);
});

test("cancelling a provider leaves the user on the form and permits a retry", async () => {
  let calls = 0;
  const view = screen("app/onboarding.tsx", {
    signInWithProvider: async () => { calls++; return { error: null }; },
  });
  assert.equal(view.buttons.has("Next"), false);
  assert.equal(view.buttons.has("Skip"), false);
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
  view.buttons.get("consent").onPress();
  view.render();
  const press = view.buttons.get("Sign in").onPress;
  await Promise.all([press(), press()]);
  assert.equal(calls, 1);
  assert.equal(view.alerts[0][0], "Sign in failed");
  view.render();
  assert.equal(view.buttons.get("Sign in").disabled, false);
});

test("email and provider access require adult confirmation, while recovery stays available", async () => {
  const calls = [];
  const view = screen("app/onboarding.tsx", {
    signIn: async () => { calls.push("signin"); return {}; },
    signUp: async () => { calls.push("signup"); return {}; },
    signInWithProvider: async () => { calls.push("provider"); return {}; },
    resetPassword: async () => { calls.push("reset"); return {}; },
  });
  view.fields[0].onChangeText("member@example.test");
  view.fields[1].onChangeText("fixture-only");
  view.render();
  for (const label of ["Sign in", "Continue with Apple", "Continue with Google"]) {
    await view.buttons.get(label).onPress();
    assert.match(view.alerts.at(-1)[1], /18/);
  }
  await view.buttons.get("Forgot password?").onPress();
  assert.deepEqual(calls, ["reset"]);
  view.buttons.get("consent").onPress();
  view.render();
  await view.buttons.get("Sign in").onPress();
  view.buttons.get("Create an account").onPress();
  view.render();
  await view.buttons.get("Create account").onPress();
  assert.deepEqual(calls, ["reset", "signin"]);
  view.buttons.get("consent").onPress();
  view.render();
  await view.buttons.get("Create account").onPress();
  assert.deepEqual(calls, ["reset", "signin", "signup"]);
});

test("unconfirmed attempts cannot start authentication even when called outside the form", async () => {
  const calls = [];
  const auth = screen("context/AuthContext.tsx", {
    signInWithPassword: () => calls.push("signin"),
    signUp: () => calls.push("signup"),
    signInWithOAuth: () => calls.push("provider"),
  }).render();
  assert.match((await auth.signIn("member@example.test", "fixture-only", false)).error, /18/);
  assert.match((await auth.signUp("member@example.test", "fixture-only", false)).error, /18/);
  assert.match((await auth.signInWithProvider("apple", false)).error, /18/);
  assert.deepEqual(calls, []);
});

test("a restored session stays blocked until confirmed and cannot share approval between accounts", async () => {
  const approved = new Set();
  let listener;
  const auth = screen("context/AuthContext.tsx", {
    onAuthStateChange: fn => {
      listener = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getSession: async () => ({ data: { session: null } }),
    hasAdultAccess: async id => approved.has(id),
    rememberAdultAccess: async id => { approved.add(id); },
  });
  auth.effects[0]();
  const restore = async id => {
    listener("SIGNED_IN", { user: { id } });
    assert.equal(auth.render().session, null);
    auth.effects.at(-1)();
    await new Promise(resolve => setImmediate(resolve));
    return auth.render();
  };
  const first = await restore("first");
  assert.equal(first.pendingUser.id, "first");
  assert.equal(first.user, null);
  await first.confirmAdult("first");
  assert.equal(auth.render().user.id, "first");
  const second = await restore("second");
  assert.equal(second.pendingUser.id, "second");
  assert.equal(second.user, null);
  await first.confirmAdult("first");
  assert.equal(auth.render().session, null);
  assert.equal((await restore("first")).user.id, "first");
  listener("SIGNED_OUT", null);
  assert.equal(auth.render().pendingUser, null);
});

test("failed device storage requires explicit approval again after sign-out", async () => {
  let listener;
  const auth = screen("context/AuthContext.tsx", {
    onAuthStateChange: fn => {
      listener = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getSession: async () => ({ data: { session: null } }),
    hasAdultAccess: async () => { throw new Error("storage unavailable"); },
    rememberAdultAccess: async () => { throw new Error("storage unavailable"); },
  });
  auth.effects[0]();
  const signIn = async () => {
    listener("SIGNED_IN", { user: { id: "member" } });
    auth.render();
    auth.effects.at(-1)();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(auth.render().session, null);
    assert.equal(auth.render().pendingUser.id, "member");
  };
  await signIn();
  await auth.render().confirmAdult("member");
  assert.equal(auth.render().user.id, "member");
  listener("SIGNED_OUT", null);
  auth.render();
  auth.effects.at(-1)();
  await signIn();
});

test("native access markers are versioned and account-scoped, web reloads require confirmation", async () => {
  const values = new Map();
  const platform = { OS: "ios" };
  const source = readFileSync(new URL("../lib/adultAccess.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  runInNewContext(outputText, {
    exports: api,
    require: name => name === "react-native" ? { Platform: platform } : {
      getItemAsync: async key => values.get(key),
      setItemAsync: async (key, value) => values.set(key, value),
      deleteItemAsync: async key => values.delete(key),
    },
  });
  assert.equal(await api.hasAdultAccess("first"), false);
  await api.rememberAdultAccess("first");
  assert.equal(await api.hasAdultAccess("first"), true);
  assert.equal(await api.hasAdultAccess("other"), false);
  platform.OS = "web";
  assert.equal(await api.hasAdultAccess("first"), false);
  await api.rememberAdultAccess("other");
  assert.equal(values.size, 1);
  platform.OS = "ios";
  await api.clearAdultAccess("first");
  assert.equal(await api.hasAdultAccess("first"), false);
});

test("an unconfirmed account can access the policies, sign out and request deletion", async () => {
  const calls = [];
  const view = screen("components/AdultAccess.tsx", {
    confirmAdult: async () => calls.push("confirmed"),
    signOut: async () => { calls.push("signed out"); return {}; },
    deleteAccount: async userId => {
      calls.push("delete-account", userId);
      return true;
    },
  });
  assert.equal(view.buttons.get("Continue").disabled, true);
  view.buttons.get("Privacy Policy").onPress();
  view.buttons.get("Terms of Service").onPress();
  assert.deepEqual(view.routes, ["/privacy", "/terms"]);
  await view.buttons.get("Continue").onPress();
  assert.deepEqual(calls, []);
  await view.buttons.get("Sign Out").onPress();
  view.buttons.get("Delete Account").onPress();
  assert.deepEqual(calls, ["signed out"]);
  await view.alerts.at(-1)[2][1].onPress();
  assert.deepEqual(calls, ["signed out", "delete-account", "member"]);
  view.buttons.get("consent").onPress();
  view.render();
  await view.buttons.get("Continue").onPress();
  assert.equal(calls.at(-1), "confirmed");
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
