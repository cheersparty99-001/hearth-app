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
    if (url.includes("/rest/v1/user_memory?")) {
      assert.equal(new URL(url).searchParams.get("user_id"), "eq.member");
      assert.equal(init.headers.Authorization, "Bearer SUPABASE_SERVICE_ROLE_KEY");
      calls.push("state");
      return Response.json(options.state ?? [], { status: options.stateStatus ?? 200 });
    }
    if (url.endsWith("/rpc/consume_ember_quota")) {
      calls.push("quota");
      assert.equal(init.headers.Authorization, "Bearer SUPABASE_SERVICE_ROLE_KEY");
      assert.deepEqual(JSON.parse(init.body), { p_user_id: user.id });
      return Response.json(options.allowed ?? true, { status: options.quotaStatus ?? 200 });
    }
    calls.push("provider");
    options.inspect?.(JSON.parse(init.body));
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
    const path = input.type === "insight" ? "auth quota" : "auth state quota";
    await send(input, 429, path, { allowed: false });
    await send(input, 503, path, { quotaStatus: 500 });
    await send(input, 503, path, { allowed: "true" });
    await send(input, 502, path + " provider", { fail: true });
  }
});

test("valid requests retain streaming, memory and insight responses", async () => {
  assert.equal(await send(chat, 200, "auth state quota provider"), "hi");
  assert.equal(JSON.parse(await send(memory, 200, "auth state quota provider")).summary, "summary");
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
  assert.equal(await send(chat, 200, "auth state quota provider", { stream, accept: confirmedStream }), "你好\0");
  assert.equal(await send(chat, 200, "auth state quota provider"), "hi");
});

test("a partial response followed by an error or early EOF fails in both protocols", async () => {
  for (const accept of [undefined, confirmedStream]) {
    for (const tail of ["", "data: [DONE]\n", "data: {\n", 'data: {"type":"error","error":"private detail"}\n']) {
      await assert.rejects(
        send(chat, 200, "auth state quota provider", { stream: delta + tail, accept }),
        /^Error: Ember stream interrupted$/
      );
    }
  }
});

test("mode instructions are bounded and do not change the number of provider calls", async () => {
  for (const mode of ["listen", "reflect", "relax"]) {
    await send({ ...chat, context: { mode, revision: 0 } }, 200, "auth state quota provider", {
      inspect: payload => {
        assert.match(payload.system, /Safety overrides/);
        assert.match(payload.system, { listen: /Do not give advice/, reflect: /what happened/, relax: /quiet pause/ }[mode]);
        assert.deepEqual(payload.messages, chat.messages);
      },
    });
  }
  for (const context of [{ mode: "arbitrary" }, { revision: -1 }, { revision: "1" }]) {
    await send({ ...chat, context }, 400, "auth");
  }
});

test("memory changes stop stale and legacy requests before the model or quota", async () => {
  const state = [{ revision: 2, enabled: false }];
  for (const payload of [chat, memory, { ...memory, revision: 2 },
    { ...chat, context: { revision: 1 } },
    { ...chat, context: { revision: 2, memory: "old" } },
    { ...chat, context: { revision: 2, profile: "old" } }]) {
    await send(payload, 409, "auth state", { state });
  }
  await send({ ...chat, context: { revision: 2 } }, 200, "auth state quota provider", { state });
  await send(chat, 503, "auth state", { stateStatus: 503 });
  await send(chat, 503, "auth state", { state: [{}] });
});
