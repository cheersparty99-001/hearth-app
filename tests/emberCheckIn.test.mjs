import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";
import { loadCheckInMessages } from "../lib/history.ts";

const store = new Map();
const modules = {
  "expo-secure-store": {
    getItemAsync: key => store.get(key),
    setItemAsync: (key, value) => store.set(key, value),
    deleteItemAsync: key => store.delete(key),
  },
};
function load(name) {
  const source = readFileSync(new URL("../lib/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function("exports", "require", outputText)(api, id => modules[id] ?? load(id.slice(2)));
  return api;
}
const { checkInText, localDay, skippedToday, skipToday, clearCheckIn, setCheckInsEnabled, checkInsEnabled } = load("emberCheckIn");
const now = new Date(2026, 2, 9, 0, 5);
const user = (content, created_at = new Date(2026, 2, 8, 23, 55).toISOString()) => ({ role: "user", content, created_at });

test("local calendar, not elapsed hours, controls the follow-up", () => {
  const message = user("I feel upset because my meeting went badly.");
  assert.match(checkInText([message], now), /my meeting went badly/);
  assert.match(checkInText([user("我很难过，因为朋友搬走了。")], now), /朋友搬走了/);
  assert.equal(checkInText([message, user("I'm fine", now.toISOString())], now), undefined);
  assert.equal(checkInText([message], new Date(2026, 2, 10)), undefined);
  assert.equal(checkInText([], now), undefined);
  assert.match(checkInText([user("我因为跟朋友吵架很难过")], now), /跟朋友吵架/);
  assert.equal(checkInText([user("Hi", "invalid")], now), undefined);
});

test("no invented cause, stale problem, crisis or declined follow-up", () => {
  for (const text of ["My sister is sad because she lost her job", "I'm not sad because I lost my job",
    "I was sad because of work, but I feel fine now", "I'm sad because my phone is 5551234"]) {
    assert.doesNotMatch(checkInText([user(text)], now), /yesterday/i);
  }
  for (const text of ["Don't bring this up again", "不要再问了", "I want to die", "我不想活了"]) {
    assert.equal(checkInText([user(text), user("I'm sad because of work")], now), undefined);
  }
  assert.doesNotMatch(checkInText([user("I'm upset because of work"), user("I'm fine now")], now), /work/);
  assert.equal(checkInText([{ ...user("I'm sad because of work"), role: "assistant" }], now), undefined);
  assert.equal(checkInText([user("I want to die", new Date(2026, 2, 7).toISOString()), user("Hi")], now), undefined);
});

test("skip stores only a date per account, expires tomorrow and is removed on deletion", async () => {
  const day = localDay(now);
  await skipToday("one", day);
  assert.equal(await load("emberCheckIn").skippedToday("one", day), true);
  assert.equal(await skippedToday("two", day), false);
  assert.equal(await skippedToday("one", localDay(new Date(2026, 2, 10))), false);
  assert.deepEqual([...store.values()], [day]);
  await setCheckInsEnabled("one", false);
  assert.equal(await load("emberCheckIn").checkInsEnabled("one"), false);
  assert.equal(await checkInsEnabled("two"), true);
  await clearCheckIn("one");
  assert.equal(await checkInsEnabled("one"), true);
  assert.equal(store.size, 0);
});

test("history applies account, revision, timestamp cutoff and memory switch", async () => {
  const memory = { revision: 2, enabled: true, context_after: "2026-03-08T01:00:00.123456Z" };
  const current = user("Hi", "2026-03-08T01:00:00.123457Z");
  let requests = 0;
  const db = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async url => {
      requests++;
      const params = new URL(url).searchParams;
      assert.equal(params.get("user_id"), "eq.member");
      assert.equal(params.get("memory_revision"), "eq.2");
      assert.equal(params.get("created_at"), "gt." + (requests === 1 ? memory.context_after : current.created_at));
      return Response.json([current, user("Old", memory.context_after)]);
    } },
  });
  assert.deepEqual(await loadCheckInMessages(db, "member", memory), [current]);
  assert.equal(checkInText(await loadCheckInMessages(db, "member", { ...memory, context_after: current.created_at }), now), undefined);
  assert.deepEqual(await loadCheckInMessages(db, "member", { ...memory, enabled: false }), []);
  assert.equal(requests, 2);
});
