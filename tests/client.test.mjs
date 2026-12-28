import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../lib/claude.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const messages = [{ role: "user", content: "Hello" }];

function setup(session, response) {
  const calls = [];
  const capture = async (url, init) => {
    calls.push({ url, ...init, body: JSON.parse(init.body) });
    return response;
  };
  const modules = {
    "expo/fetch": { fetch: capture },
    "./config": { config: { supabaseUrl: "https://example.test", supabaseAnonKey: "public" } },
    "./supabase": { supabase: { auth: { getSession: async () => ({ data: { session } }) } } },
  };
  const api = {};
  runInNewContext(outputText, {
    exports: api, require: (name) => modules[name], TextDecoder, fetch: capture,
  });
  return { api, calls };
}

function actions(api) {
  return [
    () => api.chatWithEmberStream(messages, () => {}),
    () => api.updateMemory(messages, ""),
    () => api.generateInsight([{ question_id: 1, choice: "a" }]),
  ];
}

test("no provider key or direct provider requests in the client", () => {
  assert.doesNotMatch(source, /anthropic|x-api-key/i);
});

test("all operations require a session before sending data", async () => {
  const { api, calls } = setup(null);
  for (const action of actions(api)) await assert.rejects(action, /sign in again/);
  assert.equal(calls.length, 0);
});

test("all operations stop at the edge on rate limits", async () => {
  const { api, calls } = setup({ access_token: "session" }, new Response(null, { status: 429 }));
  for (const action of actions(api)) await assert.rejects(action, /usage limit/);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.url, "https://example.test/functions/v1/ember-chat");
    assert.equal(call.headers.Authorization, "Bearer session");
  }
});

test("chat keeps newest messages and bounds context while streaming", async () => {
  const { api, calls } = setup({ access_token: "session" }, new Response("你好"));
  const long = "a".repeat(4000);
  const history = [...Array(40).fill({ role: "user", content: long }), ...messages];
  let received = "";
  const reply = await api.chatWithEmberStream(history, (s) => { received += s; }, {
    name: long, profile: long, memory: long + long,
  });
  assert.equal(received, "你好");
  assert.equal(reply, received);
  const { messages: sent, context } = calls[0].body;
  assert.deepEqual(sent, history.slice(-4));
  assert.equal(context.name.length, 128);
  assert.equal(context.profile.length, 2000);
  assert.equal(context.memory.length, 4000);
});

test("oversize new message is never silently truncated or sent", async () => {
  const { api, calls } = setup({ access_token: "session" });
  await assert.rejects(
    api.chatWithEmberStream([{ role: "user", content: "a".repeat(4001) }], () => {}),
    /shorten/
  );
  assert.equal(calls.length, 0);
});
