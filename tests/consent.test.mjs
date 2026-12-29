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
async function conversation(history = [], initialMemory = null) {
  const { open, store } = storage();
  const consent = open();
  const alerts = [];
  const requests = [];
  let focus;
  let appState;
  let recent = history;
  const reports = [];
  let reportResult = { data: "received" };
  let reportButtons = [];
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
  let modeButtons;
  let feedback;
  let footer;
  let memory = initialMemory;
  let beforeInsert;
  const sent = [];
  const saved = [];
  let suggest;
  let play;
  let list;
  let onReply;
  const playback = [];
  const react = {
    memo: component => component,
    useState(initial) {
      const key = index++;
      if (!(key in state)) state[key] = typeof initial === "function" ? initial() : initial;
      return [state[key], next => { state[key] = typeof next === "function" ? next(state[key]) : next; }];
    },
    useRef: value => state[index++] ??= { current: value },
    useEffect: effect => effects.push(effect),
    useCallback: callback => callback,
    createElement(type, props, ...children) {
      if (type === "FlatList") list = props;
      if (props?.accessibilityLabel === "Message Ember") draft = props;
      if (props?.accessibilityLabel === "Send message") send = props.onPress;
      if (type === "ModeButtons") modeButtons = props;
      if (type === "MusicFeedback") feedback = props;
      if (type === "ClosingActions") footer = props;
      if (props?.accessibilityLabel === "Suggest music") suggest = props;
      if (props?.accessibilityLabel === "Report Ember’s reply") reportButtons.push(props);
      if (props?.accessibilityLabel?.startsWith("Play ")) play = props;
      if (typeof type === "function" && props?.music) type(props);
      return { type, props: { ...props, children: children.length === 1 ? children[0] : children } };
    },
  };
  const chat = load("app/(tabs)/chat.tsx", {
    react: { ...react, default: react },
    "react-native": {
      AppState: { currentState: "active", addEventListener: (_, fn) => {
        appState = fn;
        return { remove() { appState = undefined; } };
      } },
      Alert: { alert: (...args) => alerts.push(args) },
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      StyleSheet: { create: styles => styles },
    },
    "expo-router": { useFocusEffect(fn) { focus = fn; }, router: { navigate: path => playback.push(path) } },
    "../../lib/emberCheckIn": load("lib/emberCheckIn.ts", {
      "expo-secure-store": store,
      "./crisis": load("lib/crisis.ts", {}),
    }),
    "../../components/EmberActions": { ModeButtons: "ModeButtons", MusicFeedback: "MusicFeedback", ClosingActions: "ClosingActions" },
    "../../lib/emberActions": load("lib/emberActions.ts", {}),
    "../../lib/musicRecommendation": load("lib/musicRecommendation.ts", {
      "./emberActions": load("lib/emberActions.ts", {}),
      "./crisis": load("lib/crisis.ts", {}),
    }),
    "../../lib/meditationTracks": load("lib/meditationTracks.ts", {}),
    "../../lib/meditationRequest": {
      requestMeditation: (user, id) => playback.push([user, id]),
    },
    "../../constants/colors": { Colors: { accent: {}, bg: {}, text: {} } },
    "../../context/AuthContext": { useAuth: () => ({ user: { id: "a", email: "private@example.test" } }) },
    "../../lib/consent": consent,
    "../../lib/motion": { useReducedMotion: () => true },
    "../../lib/chatScroll": { createChatScroll: scroll => createChatScroll(scroll, schedule, cancel) },
    "../../lib/crisis": { mentionsSelfHarm: () => false },
    "../../lib/history": {
      loadHistory: async () => ({ messages: history, turns: 3, memory, memoryError: false }),
      loadCheckInMessages: async () => {
        if (recent instanceof Error) throw recent;
        return recent;
      },
      readMemory: async () => memory,
      filterContext: load("lib/history.ts", {}).filterContext,
      changeMemory: async (client, user, previous, action, text) => {
        saved.push({ user, action, text });
        return { enabled: true, summary: text, revision: 1 };
      },
    },
    "../../lib/claude": {
      EmberError: class extends Error {},
      MAX_MESSAGE_LENGTH: 4000,
      chatWithEmberStream: async (messages, delta, context) => {
        sent.push(messages);
        requests.push(context);
        await onReply?.(delta);
        return "Reply";
      },
      updateMemory: async () => { requests.push("memory"); },
    },
    "../../lib/supabase": {
      supabase: {
        rpc: async (name, params) => {
          reports.push([name, params]);
          return reportResult;
        },
        from(table) {
          return {
            select() { return this; },
            eq() { return this; },
            order() { return this; },
            limit() { return this; },
            maybeSingle: async () => ({ data: table === "profiles" ? { name: "private" } : null }),
            insert(row) {
              if (beforeInsert?.(row)) return { select() { return this; }, single: async () => ({ error: { code: "40001" } }) };
              writes.push(row);
              return this;
            },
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
    play = undefined;
    feedback = undefined;
    reportButtons = [];
    effects.at(-1)();
    for (const item of list?.data ?? []) {
      const row = list.renderItem({ item });
      row.type(row.props);
    }
  };
  render();
  effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  render();
  return {
    consent, store, alerts, requests, writes, render,
    reports, reportButtons: () => reportButtons,
    reportResult: value => { reportResult = value; },
    frames,
    list: () => list,
    focus: () => focus(),
    foreground: state => appState(state),
    recent: value => { recent = value; },
    draft: () => draft,
    send: () => send(),
    mode: () => modeButtons,
    feedback: () => feedback,
    footer: () => footer,
    saved, sent,
    setMemory: value => { memory = value; },
    beforeInsert: fn => { beforeInsert = fn; },
    quick: () => {
      draft.onChangeText("Help me reflect");
      render();
      return send();
    },
    suggest: () => suggest,
    play: () => play,
    playback,
    onReply: fn => { onReply = fn; },
  };
}

test("the next-day check-in is view-only, respects sharing and can be dismissed for the day", async () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const history = [{ id: "1", role: "user", content: "I'm sad because my friend moved away", created_at: yesterday.toISOString() }];
  const view = await conversation(history);
  const refresh = async () => {
    await new Promise(resolve => setImmediate(resolve));
    view.render();
    return view.list().ListFooterComponent;
  };
  const blur = view.focus();
  assert.equal(await refresh(), undefined);
  await view.consent.allowEmberSharing("a");
  view.foreground("active");
  const footer = await refresh();
  assert.match(footer.props.children[0].props.children, /my friend moved away/);
  assert.equal(view.list().data.length, 2);
  assert.equal(view.requests.length, 0);
  assert.equal(view.writes.length, 0);
  view.foreground("background");
  assert.equal(await refresh(), undefined);
  view.foreground("active");
  await (await refresh()).props.children[1].props.onPress();
  blur();
  view.focus();
  assert.equal(await refresh(), undefined);
});

test("a late check-in cannot appear after blur or a memory reset", async () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const history = [{ id: "1", role: "user", content: "I'm sad because of work", created_at: yesterday.toISOString() }];
  const view = await conversation(history);
  await view.consent.allowEmberSharing("a");
  const blur = view.focus();
  blur();
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  assert.equal(view.list().ListFooterComponent, undefined);
  const disabled = await conversation(history, { enabled: false, revision: 1 });
  await disabled.consent.allowEmberSharing("a");
  disabled.focus();
  await new Promise(resolve => setImmediate(resolve));
  disabled.render();
  assert.equal(disabled.list().ListFooterComponent, undefined);
});

test("a failed check-in read stays quiet and does not disable memory", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.recent(new Error("offline"));
  view.focus();
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  assert.equal(view.list().ListFooterComponent, undefined);
  view.draft().onChangeText("Good night");
  view.render();
  await view.send();
  view.render();
  assert.equal(view.footer().memoryEnabled, true);
  assert.equal(view.requests.length, 0);
});

test("only saved Ember replies can be reported, with consent and no extra chat request", async () => {
  const view = await conversation([
    { id: "member-message", role: "user", content: "Private", created_at: "2026-01-01T00:00:00Z" },
    { id: "saved-reply", role: "assistant", content: "Fixture reply", created_at: "2026-01-01T00:00:01Z" },
  ]);
  assert.equal(view.reportButtons().length, 1);
  view.reportButtons()[0].onPress();
  assert.equal(view.alerts.at(-1)[2][0].style, "cancel");
  assert.equal(view.reports.length, 0);
  view.reportButtons()[0].onPress();
  const confirm = view.alerts.at(-1)[2][1].onPress;
  await Promise.all([confirm(), confirm()]);
  assert.deepEqual(JSON.parse(JSON.stringify(view.reports)), [
    ["report_ember_reply", { p_user_id: "a", p_message_id: "saved-reply", p_reason: "harmful" }],
  ]);
  assert.equal(view.alerts.at(-1)[0], "Report received");
  view.reportResult({ data: "already_reported" });
  view.reportButtons()[0].onPress();
  await view.alerts.at(-1)[2][1].onPress();
  assert.equal(view.alerts.at(-1)[0], "Already reported");
  assert.equal(view.requests.length, 0);
  assert.equal(view.writes.length, 0);
  assert.equal(await view.consent.canShareWithEmber("a"), false);
});

test("the fresh saved reply uses its database ID and unconfirmed reports allow retry", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.onReply(() => {
    view.render();
    assert.equal(view.reportButtons().length, 0);
  });
  await view.quick();
  view.render();
  assert.equal(view.reportButtons().length, 1);
  view.reportResult({ error: { code: "offline" } });
  view.reportButtons()[0].onPress();
  await view.alerts.at(-1)[2][2].onPress();
  assert.equal(view.alerts.at(-1)[0], "Could not confirm your report");
  view.reportResult({ data: "received" });
  view.reportButtons()[0].onPress();
  await view.alerts.at(-1)[2][2].onPress();
  assert.equal(view.reports.length, 2);
  assert.equal(view.reports[1][1].p_message_id, "2");
  assert.equal(view.reports[1][1].p_reason, "other");
  assert.equal(view.alerts.at(-1)[0], "Report received");
});

test("only a completed reply offers music and tapping it sends no extra message", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.draft().onChangeText("I can't sleep");
  view.render();
  view.onReply(delta => {
    delta("Partial");
    const [frame] = view.frames.values();
    view.frames.clear();
    frame();
    view.render();
    assert.equal(view.play(), undefined);
    assert.deepEqual(view.playback, []);
  });
  await view.send();
  view.render();
  assert.equal(view.play().accessibilityLabel, "Play You Can Rest Now, 6:50");
  assert.deepEqual(view.playback, []);
  assert.equal(view.writes[1].content, "Reply");
  view.play().onPress();
  assert.deepEqual(view.playback, [["a", 1], "/(tabs)/meditation"]);
  assert.equal(view.requests.length, 1);
  assert.equal(view.writes.length, 2);
});

test("an interrupted reply cannot offer a card or start playback", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.draft().onChangeText("I can't sleep");
  view.render();
  view.onReply(delta => {
    delta("Incomplete");
    throw new Error("Disconnected");
  });
  await view.send();
  view.render();
  assert.equal(view.play(), undefined);
  assert.equal(view.suggest().disabled, true);
  assert.deepEqual(view.playback, []);
  assert.equal(view.frames.size, 0);
  assert.equal(view.writes.length, 1);
});

test("the music button uses no draft, consent grant, model call or chat write", async () => {
  const view = await conversation();
  view.draft().onChangeText("I can't sleep");
  view.render();
  view.suggest().onPress();
  view.render();
  assert.equal(view.play().accessibilityLabel, "Play Hold Yourself Gently, 6:40");
  view.suggest().onPress();
  view.render();
  assert.equal(view.list().data.length, 1);
  assert.equal(view.draft().value, "I can't sleep");
  assert.equal(await view.consent.canShareWithEmber("a"), false);
  assert.deepEqual(view.requests, []);
  assert.deepEqual(view.writes, []);
  assert.deepEqual(view.playback, []);
});

test("restored chats only offer music on request for the latest eligible pair", async () => {
  const history = [
    { id: "1", role: "user", content: "I can't sleep" },
    { id: "2", role: "assistant", content: "I'm here." },
  ];
  const restored = await conversation(history);
  assert.equal(restored.play(), undefined);
  restored.suggest().onPress();
  restored.render();
  assert.equal(restored.play().accessibilityLabel, "Play You Can Rest Now, 6:50");
  const refusal = await conversation([
    ...history,
    { id: "3", role: "user", content: "No music please" },
    { id: "4", role: "assistant", content: "Of course." },
  ]);
  refusal.suggest().onPress();
  refusal.render();
  assert.equal(refusal.play(), undefined);
  assert.match(refusal.alerts.at(-1)[0], /Meditate/);
  const unfinished = await conversation([...history, { id: "3", role: "user", content: "Hello" }]);
  assert.equal(unfinished.play(), undefined);
  const chinese = await conversation([
    { id: "1", role: "user", content: "今天是星期一" },
    { id: "2", role: "assistant", content: "今天过得怎么样？" },
  ]);
  chinese.suggest().onPress();
  chinese.render();
  assert.match(chinese.list().data.at(-1).music.reason, /纯音乐/);
});

test("an urgent situation in this or the preceding turn blocks both music paths", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  for (const text of ["我有危险，睡不着", "我想听音乐", "睡不着", "我好孤独"]) {
    view.draft().onChangeText(text);
    view.render();
    await view.send();
    view.render();
    assert.equal(view.play(), undefined);
    view.suggest().onPress();
    view.render();
    assert.equal(view.play(), undefined);
    assert.match(view.alerts.at(-1)[0], /寻求帮助/);
    assert.doesNotMatch(view.alerts.at(-1).join(" "), /音乐|冥想/);
  }
  assert.deepEqual(view.playback, []);
});

test("the music button explains a short time limit in the language of the conversation", async () => {
  const view = await conversation([
    { id: "1", role: "user", content: "只有五分钟，想听音乐" },
    { id: "2", role: "assistant", content: "我明白。" },
  ]);
  view.suggest().onPress();
  view.render();
  assert.equal(view.play(), undefined);
  assert.match(view.alerts.at(-1)[0], /最短.*5:18/);
  assert.deepEqual(view.playback, []);
});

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

test("declining keeps the draft, and mode selection does not bypass consent", async () => {
  const view = await conversation();
  view.draft().onChangeText("My draft");
  view.render();
  await view.send();
  assert.equal(view.alerts[0][2][0].style, "cancel");
  view.render();
  assert.equal(view.draft().value, "My draft");
  view.mode().onSelect("reflect");
  view.render();
  assert.equal(view.alerts.length, 1);
  await view.send();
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

test("listen persists across turns, switches on request and does not send a mode selection", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.mode().onSelect("listen");
  view.render();
  assert.equal(view.requests.length, 0);
  for (const text of ["I'm lonely", "I can't sleep", "帮我理清这件事"]) {
    view.draft().onChangeText(text);
    view.render();
    await view.send();
    view.render();
    assert.equal(view.play(), undefined);
  }
  assert.deepEqual(view.requests.filter(item => item !== "memory").map(item => item.mode), ["listen", "listen", "reflect"]);
});

test("feedback changes the current card without writing history or exceeding the time limit", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.draft().onChangeText("I can't sleep, 7 minutes");
  view.render();
  await view.send();
  view.render();
  view.feedback().onLike();
  view.render();
  assert.equal(view.feedback().liked, true);
  view.feedback().onSwap();
  view.render();
  assert.equal(view.play().accessibilityLabel, "Play Hold Yourself Gently, 6:40");
  assert.equal(view.feedback().liked, false);
  assert.equal(view.requests.length, 1);
  assert.equal(view.writes.length, 2);
});

test("ending the chat stops requests until the user resumes and requires explicit memory saving", async () => {
  const view = await conversation();
  await view.consent.allowEmberSharing("a");
  view.draft().onChangeText("I can't sleep");
  view.render();
  await view.send();
  view.render();
  view.draft().onChangeText("今天先这样");
  view.render();
  await view.send();
  view.render();
  assert.equal(view.play(), undefined);
  assert.equal(view.requests.length, 1);
  assert.equal(view.saved.length, 0);
  assert.equal(view.footer().summary, "I can't sleep");
  await view.footer().onSave("Edited");
  assert.deepEqual(view.saved, [{ user: "a", action: "note", text: "Edited" }]);
  view.footer().onResume();
  view.render();
  assert.equal(view.draft().value, "");
});

test("a reset on another device excludes older chat, profile and summary", async () => {
  const view = await conversation([
    { id: "1", role: "user", content: "Old", created_at: "2025-01-01T00:00:00Z" },
    { id: "2", role: "assistant", content: "Old reply", created_at: "2025-01-01T00:01:00Z" },
  ]);
  await view.consent.allowEmberSharing("a");
  view.setMemory({ revision: 1, enabled: false, context_after: "2025-12-31T00:00:00Z", summary: null });
  view.draft().onChangeText("Hello");
  view.render();
  await view.send();
  view.render();
  assert.equal(view.sent[0].length, 1);
  assert.equal(view.sent[0][0].content, "Hello");
  assert.equal(view.requests[0].revision, 1);
  assert.equal(view.requests[0].profile, undefined);
  assert.equal(view.requests[0].memory, undefined);
  assert.equal(view.writes[0].memory_revision, 1);
  assert.equal(view.writes[1].memory_revision, 1);
  assert.equal(view.requests.length, 1);
});

test("reset during a reply or immediately before insertion never revives the old conversation", async () => {
  for (const stage of ["stream", "insert"]) {
    const view = await conversation();
    await view.consent.allowEmberSharing("a");
    view.draft().onChangeText("I can't sleep");
    view.render();
    const reset = { revision: 1, enabled: false, context_after: "2026-01-01T00:00:00Z", summary: null };
    if (stage === "stream") view.onReply(() => view.setMemory(reset));
    else view.beforeInsert(row => row.role === "assistant");
    await view.send();
    view.render();
    assert.equal(view.list().data.at(-1).failed, true);
    assert.equal(view.writes.length, 1);
    assert.equal(view.play(), undefined);
    assert.equal(view.requests.length, 1);
    assert.equal(view.frames.size, 0);
  }
});

test("manual recommendations cannot use a prior conversation after clearing memory", async () => {
  const view = await conversation([
    { id: "1", role: "user", content: "I can't sleep", created_at: "2025-01-01T00:00:00Z" },
    { id: "2", role: "assistant", content: "I'm here.", created_at: "2025-01-01T00:00:01Z" },
  ], { revision: 1, enabled: true, context_after: "2025-12-31T00:00:00Z", summary: null });
  assert.equal(view.suggest().disabled, true);
  view.suggest().onPress();
  view.render();
  assert.equal(view.play(), undefined);
  assert.equal(view.list().data.length, 3);
});

test("a failed reply after a memory reset stays visible when a later message gets music", async () => {
  const view = await conversation([], {
    revision: 1, enabled: false, context_after: "2025-12-31T00:00:00Z", summary: null,
  });
  await view.consent.allowEmberSharing("a");
  view.onReply(() => { throw new Error("Disconnected"); });
  view.draft().onChangeText("First message");
  view.render();
  await view.send();
  view.render();
  const before = view.list().data.map(item => item.content);
  view.onReply(() => {});
  view.draft().onChangeText("I can't sleep");
  view.render();
  await view.send();
  view.render();
  assert.deepEqual(view.list().data.slice(0, -2).map(item => item.content), before);
  assert.equal(view.list().data[2].failed, true);
  assert.equal(view.play().accessibilityLabel, "Play You Can Rest Now, 6:50");
});

test("Profile offers withdrawal, preserves consent on cancel and clears it on deletion", async () => {
  const { open, store } = storage();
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
  const checkIns = load("lib/emberCheckIn.ts", { "expo-secure-store": store });
  const adults = load("lib/adultAccess.ts", { "expo-secure-store": store, "react-native": { Platform: { OS: "ios" } } });
  const account = load("lib/accountDeletion.ts", {
    "./consent": consent,
    "./emberCheckIn": checkIns,
    "./adultAccess": adults,
    "./journey": { clearPendingJourney: async () => {} },
    "./supabase": { supabase: {
      functions: { invoke: async () => ({ data: { deleted: true } }) },
      auth: { signOut: async () => ({ error: null }) },
    } },
  });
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
    "../../lib/emberCheckIn": checkIns,
    "../../lib/accountDeletion": account,
  });
  profile.default();
  assert.equal(actions.has("Notifications"), false);
  await actions.get("Daily check-ins")();
  assert.equal(alerts.at(-1)[2][1].text, "Turn off");
  await alerts.at(-1)[2][1].onPress();
  await actions.get("Daily check-ins")();
  assert.equal(alerts.at(-1)[2][1].text, "Turn on");
  alerts.length = 0;
  await consent.allowEmberSharing("a");
  actions.get("Ember sharing")();
  assert.equal(alerts[0][2][0].style, "cancel");
  assert.equal(await consent.canShareWithEmber("a"), true);
  await alerts[0][2][1].onPress();
  assert.equal(alerts[1][0], "Sharing turned off");
  assert.equal(await open().canShareWithEmber("a"), false);
  await consent.allowEmberSharing("a");
  await adults.rememberAdultAccess("a");
  actions.get("Delete Account")();
  await alerts.at(-1)[2][1].onPress();
  assert.equal(await open().canShareWithEmber("a"), false);
  assert.equal(await adults.hasAdultAccess("a"), false);
  assert.equal(await checkIns.checkInsEnabled("a"), true);
});
