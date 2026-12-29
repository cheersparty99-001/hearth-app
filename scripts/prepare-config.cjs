const { copyFileSync, constants, existsSync } = require("node:fs");
const { join } = require("node:path");

const destination = join(__dirname, "../lib/config.ts");
const existing = existsSync(destination);
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (existing && process.env.EAS_BUILD === "true") {
  throw new Error("Exclude lib/config.ts from the EAS build archive.");
}
// A hand-written local config may have no environment variables. Otherwise
// validate both values on every run, including for an existing template.
if (existing && url === undefined && key === undefined) return;
if (!url || !key) {
  throw new Error("Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY before building.");
}

let project;
try {
  project = new URL(url);
} catch {
  throw new Error("Expected an HTTPS Supabase project URL.");
}
if (project.protocol !== "https:" || project.origin !== url) {
  throw new Error("Expected an HTTPS Supabase project URL without a trailing slash.");
}

// Accept a publishable key or a legacy JWT with the anon role only.
let publicKey = /^sb_publishable_[a-zA-Z0-9_-]+$/.test(key);
if (!publicKey && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    publicKey = payload.role === "anon";
  } catch {
    publicKey = false;
  }
}
if (!publicKey) {
  throw new Error("Expected a public Supabase anon or publishable key.");
}

if (!existing) {
  copyFileSync(join(__dirname, "../lib/config.example.ts"), destination, constants.COPYFILE_EXCL);
}
