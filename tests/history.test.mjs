import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { loadHistory } from "../lib/history.ts";

function client(failedMethod) {
  return createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, options) => {
        const params = new URL(url).searchParams;
        assert.equal(params.get("user_id"), "eq.member");
        if (options.method === failedMethod) return Response.json({}, { status: 503 });
        if (options.method === "HEAD") {
          assert.equal(params.get("role"), "eq.assistant");
          assert.match(options.headers.get("prefer"), /count=exact/);
          return new Response(null, { headers: { "content-range": "0-17/18" } });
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

test("failed queries do not masquerade as an empty conversation", async () => {
  for (const method of ["GET", "HEAD"]) {
    await assert.rejects(loadHistory(client(method), "member"), /Could not load chat history/);
  }
});
