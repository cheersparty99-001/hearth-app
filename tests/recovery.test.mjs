import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function load(name, modules = {}, fetch) {
  const source = readFileSync(new URL("../lib/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const api = {};
  runInNewContext(outputText, { exports: api, require: id => modules[id], fetch });
  return api;
}

test("recovery links keep the code out of navigation and consume it only once", () => {
  const { redirectSystemPath, takeRecoveryCode } = load("recovery-link");
  const path = redirectSystemPath({ path: "hearth://reset-password?code=private-code" });
  assert.equal(path, "/reset-password?request=1");
  assert.equal(takeRecoveryCode("1"), "private-code");
  assert.equal(takeRecoveryCode("1"), "");
  assert.equal(redirectSystemPath({ path: "hearth://auth-callback?code=login" }), "hearth://auth-callback?code=login");
  redirectSystemPath({ path: "hearth://reset-password?error_code=expired&code=invalid" });
  assert.equal(takeRecoveryCode("2"), "");
  redirectSystemPath({ path: "exp://localhost:8082/--/reset-password?code=new-code" });
  assert.equal(takeRecoveryCode("3"), "new-code");
});

function recovery(storage, fetch) {
  let sequence = 0;
  return load("recovery", {
    "./config": { config: { supabaseUrl: "https://example.test", supabaseAnonKey: "anon" } },
    "expo-linking": { createURL: path => "hearth://" + path },
    "expo-crypto": {
      getRandomBytesAsync: n => Buffer.alloc(n, ++sequence),
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      CryptoEncoding: { BASE64: "base64" },
      digestStringAsync: (alg, text, opt) => createHash(alg).update(text).digest(opt.encoding),
    },
    "expo-secure-store": {
      setItemAsync: (key, value) => storage.set(key, value),
      getItemAsync: key => storage.get(key),
      deleteItemAsync: key => storage.delete(key),
    },
  }, fetch);
}

test("PKCE recovery uses the original device and only the exchanged token can update the password", async () => {
  const storage = new Map();
  const calls = [];
  const api = recovery(storage, async (url, init) => {
    calls.push({ url, ...init, body: JSON.parse(init.body) });
    if (calls.length === 2) return Response.json({});
    return Response.json({ access_token: "temporary" });
  });
  assert.equal(await api.exchangeRecovery("code"), null);
  assert.equal(calls.length, 0);
  await api.requestRecovery("user@example.test");
  assert.equal(calls[0].url, "https://example.test/auth/v1/recover?redirect_to=hearth%3A%2F%2Freset-password");
  assert.equal(calls[0].body.code_challenge_method, "s256");
  assert.equal(await api.exchangeRecovery("code"), null);
  assert.equal(storage.size, 1);
  const token = await api.exchangeRecovery("code");
  assert.equal(calls[1].body.auth_code, "code");
  assert.equal(calls[0].body.code_challenge, createHash("sha256").update(calls[1].body.code_verifier).digest("base64url"));
  assert.equal(storage.size, 0);
  assert.equal(await api.updateRecoveredPassword(token, "new-password"), 200);
  assert.equal(calls[3].headers.Authorization, "Bearer temporary");
  assert.equal(calls[3].method, "PUT");
});

test("a rejected resend restores the previously issued recovery verifier", async () => {
  const storage = new Map();
  const original = "01".repeat(32);
  storage.set("hearth-password-recovery", original);
  for (const status of [429, 503, 0]) {
    const api = recovery(storage, async () => {
      if (!status) throw new Error("Offline");
      return new Response(null, { status });
    });
    await assert.rejects(api.requestRecovery("user@example.test"));
    assert.equal(storage.get("hearth-password-recovery"), original);
  }
  const api = recovery(storage, async (_, init) => {
    assert.equal(JSON.parse(init.body).code_verifier, original);
    return Response.json({ access_token: "temporary" });
  });
  assert.equal(await api.exchangeRecovery("first-code"), "temporary");
  assert.equal(storage.size, 0);
});

test("a late exchange cannot remove a newer request's verifier", async () => {
  const storage = new Map();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const api = recovery(storage, async (url, init) => {
    if (url.includes("/recover?")) return Response.json({});
    if (JSON.parse(init.body).auth_code === "first-code") {
      started.resolve();
      await finish.promise;
    }
    return Response.json({ access_token: "temporary" });
  });
  await api.requestRecovery("user@example.test");
  const old = api.exchangeRecovery("first-code");
  await started.promise;
  await api.requestRecovery("user@example.test");
  finish.resolve();
  await old;
  assert.equal(storage.get("hearth-password-recovery"), "02".repeat(32));
  assert.equal(await api.exchangeRecovery("second-code"), "temporary");
  assert.equal(storage.size, 0);
});

test("confirmed survey scores are visible once, only to the submitting account", () => {
  const { setJourneyPreview, takeJourneyPreview, clearJourneyPreview } = load("journey");
  const scores = { stress: 4, anxiety: 4, depression: 4, sleep: 3 };
  for (let submission = 0; submission < 2; submission++) {
    setJourneyPreview("a", scores);
    assert.deepEqual(takeJourneyPreview("a"), scores);
    assert.equal(takeJourneyPreview("a"), undefined);
  }
  setJourneyPreview("a", scores);
  assert.equal(takeJourneyPreview("b"), undefined);
  assert.equal(takeJourneyPreview("a"), undefined);
  setJourneyPreview("a", scores);
  clearJourneyPreview();
  assert.equal(takeJourneyPreview("a"), undefined);
});

test("a lost survey response can be retried after relaunch without reusing another account's ID", async () => {
  const storage = new Map();
  let sequence = 0;
  const open = () => load("journey", {
    "expo-crypto": {
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (algorithm, text) => createHash(algorithm).update(text).digest("hex"),
      randomUUID: () => String(++sequence),
    },
    "expo-secure-store": {
      getItemAsync: async key => storage.get(key),
      setItemAsync: async (key, value) => storage.set(key, value),
      deleteItemAsync: async key => storage.delete(key),
    },
  });
  const answers = "abcdabcdabcdabc";
  const id = await open().pendingJourney("a", answers);
  assert.equal(await open().pendingJourney("a", answers), id);
  assert.notEqual(await open().pendingJourney("b", answers), id);
  await open().clearPendingJourney("a");
  assert.notEqual(await open().pendingJourney("a", answers), id);
});
