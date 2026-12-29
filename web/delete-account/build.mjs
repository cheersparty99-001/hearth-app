import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function publicKey(value) {
  if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(value)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return false;
  try {
    const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
    return claims.role === "anon";
  } catch {
    return false;
  }
}

export async function build(env) {
  const project = env.EXPO_PUBLIC_SUPABASE_URL;
  const key = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const email = env.HEARTH_SUPPORT_EMAIL?.trim() ?? "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project)) {
    throw new Error("Expected an HTTPS Supabase project origin without a trailing slash.");
  }
  if (!publicKey(key)) throw new Error("Expected a public anon or publishable key.");
  if (email && (!/^[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
      /@(?:example\.(?:com|org|net)|hearth\.app|.*\.(?:test|invalid|example))$/i.test(email))) {
    throw new Error("Use a confirmed support email, not a placeholder.");
  }
  const page = await readFile(new URL("index.html", import.meta.url), "utf8");
  const markup = page.replaceAll("PROJECT_ORIGIN", project)
    .replace("PUBLIC_KEY", key)
    .replaceAll("SUPPORT_EMAIL", email)
    .replace(email ? "SUPPORT_WARNING_HIDDEN" : "SUPPORT_LINK_HIDDEN", "hidden")
    .replace(/SUPPORT_(?:LINK|WARNING)_HIDDEN/g, "");
  const output = await mkdtemp(join(tmpdir(), "hearth-delete-account-"));
  await writeFile(join(output, "index.html"), markup);
  for (const name of ["style.css", "delete-account.mjs"]) {
    await copyFile(new URL(name, import.meta.url), join(output, name));
  }
  await writeFile(join(output, "vercel.json"), JSON.stringify({
    headers: [{ source: "/(.*)", headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "no-store" },
    ] }],
  }, null, 2));
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await build(process.env));
}
