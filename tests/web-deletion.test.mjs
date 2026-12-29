import assert from "node:assert/strict";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { build } from "../web/delete-account/build.mjs";
import { createDeletionFlow } from "../web/delete-account/delete-account.mjs";

const project = "https://fictional-project.supabase.co";
const key = "sb_publishable_fixture";
const env = { EXPO_PUBLIC_SUPABASE_URL: project, EXPO_PUBLIC_SUPABASE_ANON_KEY: key };
const user = {
  id: "00000000-0000-4000-8000-000000000001", email: "member@example.test",
  role: "authenticated", is_anonymous: false,
};
const login = { access_token: "fixture-access", user };

function fixture(replies) {
  const states = [];
  const calls = [];
  const flow = createDeletionFlow({
    project, key, render: state => states.push(state),
    request: async (url, options) => {
      calls.push({ url, options });
      const reply = await replies.shift();
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    },
  });
  return { flow, calls, states, signIn: () => flow.signIn(user.email, "fixture-password") };
}

test("the public deletion page builds only with public configuration and a safe email link", async t => {
  for (const settings of [env, { ...env, HEARTH_SUPPORT_EMAIL: "help@sample-support.org" }]) {
    const dir = await build(settings);
    t.after(() => rm(dir, { recursive: true, force: true }));
    const html = await readFile(join(dir, "index.html"), "utf8");
    assert.match(html, /Delete your Hearth account/);
    assert.ok(html.includes("connect-src " + project));
    assert.ok(html.includes(key));
    assert.doesNotMatch(html, /PROJECT_ORIGIN|PUBLIC_KEY|SUPPORT_(?:EMAIL|LINK|WARNING)/);
    assert.equal(html.includes("mailto:help@sample-support.org"), !!settings.HEARTH_SUPPORT_EMAIL);
    assert.equal(html.includes('<div hidden>\n        <p>Email requests are unavailable'), !!settings.HEARTH_SUPPORT_EMAIL);
    assert.equal(html.includes('<div hidden>\n        <p>Send a deletion request'), !settings.HEARTH_SUPPORT_EMAIL);
    assert.deepEqual((await readdir(dir)).sort(), ["delete-account.mjs", "index.html", "style.css", "vercel.json"]);
  }
  for (const changes of [
    { EXPO_PUBLIC_SUPABASE_URL: "https://example.test" },
    { EXPO_PUBLIC_SUPABASE_ANON_KEY: "sb_secret_fixture" },
    { EXPO_PUBLIC_SUPABASE_ANON_KEY: "a." + Buffer.from('{"role":"service_role"}').toString("base64url") + ".c" },
    { HEARTH_SUPPORT_EMAIL: "support@hearth.app" },
    { HEARTH_SUPPORT_EMAIL: 'x"><script>@sample-support.org' },
  ]) {
    await assert.rejects(build({ ...env, ...changes }));
  }
});

test("identity verification and an explicit confirmation are required before a single deletion", async () => {
  const { flow, signIn, states, calls } = fixture([login, user, { deleted: true }]);
  await flow.confirm(true);
  await Promise.all([signIn(), signIn()]);
  assert.equal(calls.length, 2);
  assert.deepEqual(states.at(-1), { step: "review", email: user.email });
  assert.equal(calls[0].url, project + "/auth/v1/token?grant_type=password");
  assert.equal(calls[1].url, project + "/auth/v1/user");
  assert.equal(calls[1].options.headers.Authorization, "Bearer fixture-access");
  await flow.confirm(false);
  assert.equal(calls.length, 2);
  await Promise.all([flow.confirm(true), flow.confirm(true)]);
  await flow.confirm(true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].url, project + "/functions/v1/delete-account");
  assert.equal(calls[2].options.headers["x-confirm-account"], user.id);
  assert.equal(calls[2].options.headers.Authorization, "Bearer fixture-access");
  assert.equal(calls[2].options.body, "{}");
  assert.equal(states.at(-1).step, "done");
  assert.doesNotMatch(JSON.stringify(states), /fixture-access|fixture-password/);
  for (const { options } of calls) {
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "omit");
  }
});

test("a stale session, anonymous identity or mismatched account cannot reach deletion", async () => {
  for (const identity of [
    { ...user, id: "00000000-0000-4000-8000-000000000002" },
    { ...user, is_anonymous: true },
    { ...user, email: "other@example.test" },
    new Response(null, { status: 401 }),
  ]) {
    const { flow, signIn, states, calls } = fixture([login, identity]);
    await signIn();
    await flow.confirm(true);
    assert.equal(states.at(-1).step, "login");
    assert.equal(calls.length, 2);
  }
});

test("cancel invalidates a delayed login, and a second account cannot reuse the first confirmation", async () => {
  const delayed = Promise.withResolvers();
  const other = { ...user, id: "00000000-0000-4000-8000-000000000002", email: "other@example.test" };
  const { flow, signIn, states, calls } = fixture([
    delayed.promise, { user: other, access_token: "other-session" }, other, { deleted: true },
  ]);
  const pending = signIn();
  flow.reset();
  assert.equal(calls[0].options.signal.aborted, true);
  await flow.signIn(other.email, "fixture-password");
  delayed.resolve(login);
  await pending;
  assert.equal(states.at(-1).email, other.email);
  await flow.confirm(true);
  assert.equal(calls.at(-1).options.headers["x-confirm-account"], other.id);
});

test("ambiguous deletion results require a fresh sign-in and never auto-retry", async () => {
  for (const result of [{ deleted: false }, new Response(null, { status: 403 }), new Error("offline")]) {
    const { flow, signIn, states, calls } = fixture([login, user, result]);
    await signIn();
    await flow.confirm(true);
    await flow.confirm(true);
    assert.equal(calls.length, 4);
    assert.equal(calls.at(-1).url, project + "/auth/v1/logout?scope=local");
    assert.equal(states.at(-1).step, "login");
    assert.match(states.at(-1).message, /couldn’t confirm deletion/);
  }
});

test("cancelling the review revokes the local session and cannot submit deletion", async () => {
  const { flow, signIn, calls, states } = fixture([login, user, {}]);
  await signIn();
  flow.reset();
  await flow.confirm(true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].url, project + "/auth/v1/logout?scope=local");
  assert.equal(states.at(-1).step, "login");
});

test("sign-in failures distinguish bad credentials, rate limits and outages", async () => {
  for (const [failure, expected] of [
    [new Response(null, { status: 400 }), /sign-in details/],
    [new Response(null, { status: 429 }), /Too many attempts/],
    [new Response(null, { status: 503 }), /connection/],
    [new Error("offline"), /connection/],
  ]) {
    const { signIn, states } = fixture([failure]);
    await signIn();
    assert.match(states.at(-1).message, expected);
  }
});
