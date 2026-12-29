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
const session = { access_token: "session", user: { id: "member" } };
const streamHeaders = { "Content-Type": "application/vnd.hearth.ember-stream" };

function setup(session, response, canShareWithEmber = async () => true) {
  const calls = [];
  const capture = async (url, init) => {
    calls.push({ url, ...init, body: JSON.parse(init.body) });
    return response;
  };
  const modules = {
    "expo/fetch": { fetch: capture },
    "./config": { config: { supabaseUrl: "https://example.test", supabaseAnonKey: "public" } },
    "./consent": { canShareWithEmber },
    "./supabase": { supabase: { auth: { getSession: async () => ({ data: { session: await session } }) } } },
  };
  const api = {};
  runInNewContext(outputText, {
    exports: api, require: (name) => modules[name], TextDecoder, fetch: capture,
  });
  return { api, calls };
}

function actions(api) {
  return [
    () => api.chatWithEmberStream(messages, () => {}, undefined, "member"),
    () => api.updateMemory(messages, "", "member"),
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

test("withdrawal during session refresh prevents every provider request", async () => {
  let release;
  const refreshing = new Promise(resolve => { release = resolve; });
  let allowed = true;
  const { api, calls } = setup(refreshing, undefined, async id => id === "member" && allowed);
  const pending = actions(api).map(action => assert.rejects(action, /Allow sharing/));
  allowed = false;
  release(session);
  await Promise.all(pending);
  assert.equal(calls.length, 0);
});

test("all operations stop at the edge on rate limits", async () => {
  const { api, calls } = setup(session, new Response(null, { status: 429 }));
  for (const action of actions(api)) await assert.rejects(action, /usage limit/);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.url, "https://example.test/functions/v1/ember-chat");
    assert.equal(call.headers.Authorization, "Bearer session");
  }
});

test("chat keeps newest messages and bounds context while streaming", async () => {
  const { api, calls } = setup(session, new Response("你好"));
  const long = "a".repeat(4000);
  const history = [...Array(40).fill({ role: "user", content: long }), ...messages];
  let received = "";
  const reply = await api.chatWithEmberStream(history, (s) => { received += s; }, {
    name: long, profile: long, memory: long + long,
  }, "member");
  assert.equal(received, "你好");
  assert.equal(reply, received);
  assert.equal(calls[0].headers.Accept, streamHeaders["Content-Type"]);
  const { messages: sent, context } = calls[0].body;
  assert.deepEqual(sent, history.slice(-4));
  assert.equal(context.name.length, 128);
  assert.equal(context.profile.length, 2000);
  assert.equal(context.memory.length, 4000);
});

test("oversize new message is never silently truncated or sent", async () => {
  const { api, calls } = setup(session);
  await assert.rejects(
    api.chatWithEmberStream([{ role: "user", content: "a".repeat(4001) }], () => {}, undefined, "member"),
    /shorten/
  );
  assert.equal(calls.length, 0);
});

test("a changed account cannot send the previous user's messages or memory", async () => {
  const { api, calls } = setup({ ...session, user: { id: "other" } });
  for (const action of actions(api).slice(0, 2)) await assert.rejects(action, /sign in again/);
  assert.equal(calls.length, 0);
});

test("confirmed streams never expose the end marker or accept a partial reply", async () => {
  const bytes = new TextEncoder().encode("你好\0");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 1));
      controller.enqueue(bytes.slice(1, -1));
      controller.enqueue(bytes.slice(-1));
      controller.close();
    },
  });
  const { api } = setup(session, new Response(stream, { headers: streamHeaders }));
  let received = "";
  const reply = await api.chatWithEmberStream(messages, chunk => { received += chunk; }, undefined, "member");
  assert.equal(reply, "你好");
  assert.equal(received, reply);
  for (const body of ["partial", "partial\0more", "\0", "partial\0\0"]) {
    const { api } = setup(session, new Response(body, { headers: streamHeaders }));
    await assert.rejects(api.chatWithEmberStream(messages, () => {}, undefined, "member"), /unavailable/);
  }
});

test("a read failure after a partial response rejects the reply", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("partial"));
    },
    pull(controller) {
      controller.error(new Error("Disconnected"));
    },
  });
  const { api } = setup(session, new Response(stream, { headers: streamHeaders }));
  await assert.rejects(api.chatWithEmberStream(messages, () => {}, undefined, "member"), /Disconnected/);
});

test("mode and memory revision travel only in the appropriate requests", async () => {
  const { api, calls } = setup(session, new Response("Hello"));
  await api.chatWithEmberStream(messages, () => {}, { mode: "listen", revision: 2 }, "member");
  assert.deepEqual(calls[0].body.context, { mode: "listen", revision: 2 });
  const summary = setup(session, Response.json({ summary: "ok" }));
  await summary.api.updateMemory(messages, "", "member", 2);
  assert.equal(summary.calls[0].body.revision, 2);
  assert.equal(summary.calls[0].body.context, undefined);
});
