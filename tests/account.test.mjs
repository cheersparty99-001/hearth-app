import test from "node:test";
import assert from "node:assert/strict";
import { mentionsSelfHarm } from "../lib/crisis.ts";

let handle;
globalThis.Deno = {
  env: { get: name => name === "SUPABASE_URL" ? "https://example.test" : name },
  serve: fn => { handle = fn; },
};
await import("../supabase/functions/delete-account/index.ts");

test("only the verified and confirmed account can be deleted", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (url.endsWith("/auth/v1/user")) {
      return Response.json({ id: "owner", role: "authenticated", is_anonymous: false });
    }
    calls.push([url, init.method, JSON.parse(init.body), init.headers.Authorization]);
    return Response.json({});
  };
  const send = (token, id) => handle(new Request("https://example.test", {
    method: "POST", headers: { Authorization: "Bearer " + token, "x-confirm-account": id },
    body: JSON.stringify({ id: "other" }),
  }));
  assert.equal((await send("SUPABASE_ANON_KEY", "owner")).status, 401);
  assert.equal((await send("login", "other")).status, 403);
  assert.deepEqual(calls, []);
  assert.equal((await send("login", "owner")).status, 200);
  assert.deepEqual(calls, [[
    "https://example.test/auth/v1/admin/users/owner", "DELETE",
    { should_soft_delete: false }, "Bearer SUPABASE_SERVICE_ROLE_KEY",
  ]]);
});

test("common crisis phrases trigger local help independently of the model", () => {
  for (const text of ["I want to die", "I might hurt myself", "我不想活了", "bunuh diri"]) {
    assert.equal(mentionsSelfHarm(text), true);
  }
  assert.equal(mentionsSelfHarm("I need to talk about work"), false);
});
