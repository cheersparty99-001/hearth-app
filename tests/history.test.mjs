import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { changeMemory, filterContext, loadHistory, loadMemoryMessages, readMemory, saveMemory } from "../lib/history.ts";

const previous = {
  summary: "A fact", updated_at: "2026-01-01T00:00:00.123456+00:00",
  enabled: true, revision: 0, context_after: null,
};
const replyTime = "2026-01-01T00:00:00.123457+00:00";

function client(failedMethod, memory = previous, count = 2) {
  return createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, options) => {
        const params = new URL(url).searchParams;
        assert.equal(params.get("user_id"), "eq.member");
        if (options.method === failedMethod) return Response.json({}, { status: 503 });
        if (new URL(url).pathname.endsWith("/user_memory")) {
          assert.equal(params.get("select"), "summary,updated_at,context_after,enabled,revision");
          return Response.json(memory ? [memory] : []);
        }
        if (options.method === "HEAD") {
          assert.equal(params.get("role"), "eq.assistant");
          assert.match(options.headers.get("prefer"), /count=exact/);
          assert.equal(params.get("created_at"), memory ? "gt." + memory.updated_at : null);
          return new Response(null, { headers: { "content-range": "*/" + count } });
        }
        assert.equal(params.get("order"), "created_at.desc,id.desc");
        assert.equal(params.get("limit"), "30");
        return Response.json(Array.from({ length: 30 }, (_, i) => ({ id: 36 - i })));
      },
    },
  });
}

test("only the last 30 messages in chronological order and the persisted turn count", async () => {
  const history = await loadHistory(client(), "member");
  assert.deepEqual(history.messages.map(m => m.id), Array.from({ length: 30 }, (_, i) => i + 7));
  assert.equal(history.turns, 2);
});

test("reopening with a failed fourth summary preserves the pending turns", async () => {
  for (const memory of [null, previous]) {
    const history = await loadHistory(client(null, memory, 4), "member");
    assert.equal(history.turns, 4);
    assert.deepEqual(history.memory, memory);
  }
  assert.equal((await loadHistory(client(null, previous, 5), "member")).turns, 5);
  assert.equal((await loadHistory(client(null, { ...previous, updated_at: replyTime }, 0), "member")).turns, 0);
});

test("memory reloads both devices' messages through the saved reply only", async () => {
  const rows = [
    { role: "user", content: "Sent from another device" },
    { role: "assistant", content: "Current reply" },
  ];
  const db = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async url => {
        const { pathname, searchParams } = new URL(url);
        assert.equal(pathname, "/rest/v1/chat_messages");
        assert.equal(searchParams.get("user_id"), "eq.member");
        assert.deepEqual(searchParams.getAll("created_at"), [
          "lte." + replyTime, "gt." + previous.updated_at,
        ]);
        assert.equal(searchParams.get("order"), "created_at.desc,id.desc");
        assert.equal(searchParams.get("limit"), "12");
        return Response.json([...rows].reverse());
      },
    },
  });
  assert.deepEqual(await loadMemoryMessages(db, "member", replyTime, { ...previous, context_after: previous.updated_at }), rows);
});

test("unchanged summaries advance to the server timestamp without overwriting a newer version", async () => {
  let current = previous;
  const db = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, options) => {
        assert.equal(new URL(url).pathname, "/rest/v1/rpc/change_ember_memory");
        assert.equal(options.method, "POST");
        const args = JSON.parse(options.body);
        assert.equal(args.p_user_id, "member");
        assert.equal(args.p_action, "save");
        assert.equal(args.p_reply_time, replyTime);
        if (args.p_previous !== current.updated_at || args.p_revision !== current.revision) {
          return Response.json([]);
        }
        current = { ...current, summary: args.p_summary, updated_at: args.p_reply_time };
        return Response.json([current]);
      },
    },
  });
  assert.equal(await saveMemory(db, "member", previous, previous.summary, replyTime), true);
  assert.deepEqual(current, { ...previous, updated_at: replyTime });
  assert.equal(await saveMemory(db, "member", previous, "Stale summary", replyTime), false);
  assert.equal(current.summary, previous.summary);
});

test("failed queries do not masquerade as an empty conversation", async () => {
  for (const method of ["GET", "HEAD"]) {
    await assert.rejects(loadHistory(client(method), "member"), /Could not load chat history/);
  }
});


test("a reset filters model context at microsecond precision without deleting visible history", () => {
  const history = [previous.updated_at, replyTime, "2026-01-01T01:00:00.123455+01:00"]
    .map(created_at => ({ created_at }));
  const reset = { ...previous, context_after: previous.updated_at, revision: 1 };
  assert.deepEqual(filterContext(history, reset), [history[1]]);
  assert.equal(history.length, 3);
  assert.equal(filterContext(history, null), history);
});

test("disabled memory does not count, read or save summaries", async () => {
  const disabled = { ...previous, enabled: false, summary: null, revision: 1 };
  const db = client("HEAD", disabled);
  const history = await loadHistory(db, "member");
  assert.equal(history.turns, 0);
  assert.equal(history.messages.length, 30);
  assert.equal(await saveMemory(db, "member", disabled, "Old fact", replyTime), false);
  await assert.rejects(loadMemoryMessages(db, "member", replyTime, disabled), /off/);
});

test("manual changes use the last seen version and reject a stale response", async () => {
  const updated = { ...previous, summary: null, context_after: replyTime, updated_at: replyTime, revision: 1 };
  const db = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, options) => {
        assert.equal(new URL(url).pathname, "/rest/v1/rpc/change_ember_memory");
        const args = JSON.parse(options.body);
        assert.equal(args.p_user_id, "member");
        assert.equal(args.p_reply_time, null);
        if (args.p_action === "edit") {
          assert.equal(args.p_summary, "New fact");
          assert.equal(args.p_revision, 1);
          return Response.json([]);
        }
        assert.deepEqual(args, {
          p_user_id: "member", p_revision: 0, p_previous: previous.updated_at,
          p_action: "clear", p_summary: null, p_reply_time: null,
        });
        return Response.json([updated]);
      },
    },
  });
  assert.deepEqual(await changeMemory(db, "member", previous, "clear"), updated);
  await assert.rejects(changeMemory(db, "member", updated, "edit", " New fact "), /another device/);
  await assert.rejects(readMemory(client("GET"), "member"), /memory/);
});
