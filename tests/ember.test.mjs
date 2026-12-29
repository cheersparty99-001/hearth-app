import test from "node:test";
import assert from "node:assert/strict";

let handle;
globalThis.Deno = {
  env: { get: name => name === "SUPABASE_URL" ? "https://example.test" : name },
  serve: fn => { handle = fn; },
};
await import("../supabase/functions/ember-chat/index.ts");

const user = { role: "authenticated", id: "member", is_anonymous: false };
const message = { role: "user", content: "hello" };
const chat = { type: "chat", messages: [message] };
const memory = { ...chat, type: "memory", previous: "" };
const insight = { type: "insight", answers: [{ question_id: 1, choice: "a" }] };
const confirmedStream = "application/vnd.hearth.ember-stream";
const delta = 'data: {"type":"content_block_delta","delta":{"text":"hi"}}\n';
const stop = 'data: {"type":"message_stop"}\n';

async function send(payload, status, expected, options = {}) {
  const calls = [];
  const token = options.token ?? "login";
  globalThis.fetch = async (url, init) => {
    if (url.endsWith("/auth/v1/user")) {
      calls.push("auth");
      assert.equal(init.headers.authorization, "Bearer " + token);
      return Response.json(options.user ?? user, { status: options.authStatus ?? 200 });
    }
    if (url.endsWith("/rpc/consume_ember_quota")) {
      calls.push("quota");
      assert.equal(init.headers.Authorization, "Bearer SUPABASE_SERVICE_ROLE_KEY");
      assert.deepEqual(JSON.parse(init.body), { p_user_id: user.id });
      return Response.json(options.allowed ?? true, { status: options.quotaStatus ?? 200 });
    }
    calls.push("provider");
    if (options.fail) return new Response("private provider detail", { status: 500 });
    if (payload.type === "chat") return new Response(options.stream ?? delta + stop);
    return Response.json({ content: [{ text: payload.type === "memory" ? "summary" : '{"title":"ok"}' }] });
  };
  const result = await handle(new Request("https://example.test", {
    method: "POST",
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), Accept: options.accept ?? "text/plain" },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  }));
  assert.equal(result.status, status);
  assert.equal(calls.join(" "), expected);
  if (status === 200 && payload?.type === "chat") {
    assert.equal(result.headers.get("content-type"), options.accept ?? "text/plain; charset=utf-8");
  }
  const text = await result.text();
  assert.doesNotMatch(text, /private provider detail/);
  return text;
}

test("missing, public, expired and anonymous credentials cannot consume quota", async () => {
  await send(chat, 401, "", { token: "" });
  await send(chat, 401, "", { token: "SUPABASE_ANON_KEY" });
  await send(chat, 401, "auth", { authStatus: 401 });
  await send(chat, 401, "auth", { user: { ...user, is_anonymous: true } });
  await send(chat, 503, "auth", { authStatus: 500 });
});

test("reject invalid or oversized inputs before charging", async () => {
  for (const input of ["{", null, { ...chat, type: "other" }, { ...chat, user_id: "other" },
    { ...memory, previous: "x".repeat(4001) }, { ...chat, context: { name: "x".repeat(129) } },
    { ...chat, messages: Array(31).fill(message) }, { ...chat, messages: [{ ...message, role: "system" }] },
    { ...chat, messages: [{ ...message, content: "x".repeat(4001) }] },
    { ...chat, messages: Array(5).fill({ ...message, content: "x".repeat(3300) }) },
    { ...insight, answers: [{ question_id: 1, choice: "other" }] }]) {
    await send(input, 400, "auth");
  }
  await send("界".repeat(44000), 413, "auth");
});

test("all operations fail closed on quota denial or outage", async () => {
  for (const input of [chat, memory, insight]) {
    await send(input, 429, "auth quota", { allowed: false });
    await send(input, 503, "auth quota", { quotaStatus: 500 });
    await send(input, 503, "auth quota", { allowed: "true" });
    await send(input, 502, "auth quota provider", { fail: true });
  }
});

test("valid requests retain streaming, memory and insight responses", async () => {
  assert.equal(await send(chat, 200, "auth quota provider"), "hi");
  assert.equal(JSON.parse(await send(memory, 200, "auth quota provider")).summary, "summary");
  assert.equal(JSON.parse(await send(insight, 200, "auth quota provider")).title, "ok");
});

test("only a completed message gets an end marker, without changing legacy text", async () => {
  const bytes = new TextEncoder().encode(
    'event: ping\r\ndata: {"type":"ping"}\r\n\r\n' + delta.replace("hi", "你好") + stop.trimEnd()
  );
  const split = bytes.indexOf(0xe4) + 1;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  assert.equal(await send(chat, 200, "auth quota provider", { stream, accept: confirmedStream }), "你好\0");
  assert.equal(await send(chat, 200, "auth quota provider"), "hi");
});

test("a partial response followed by an error or early EOF fails in both protocols", async () => {
  for (const accept of [undefined, confirmedStream]) {
    for (const tail of ["", "data: [DONE]\n", "data: {\n", 'data: {"type":"error","error":"private detail"}\n']) {
      await assert.rejects(
        send(chat, 200, "auth quota provider", { stream: delta + tail, accept }),
        /^Error: Ember stream interrupted$/
      );
    }
  }
});
