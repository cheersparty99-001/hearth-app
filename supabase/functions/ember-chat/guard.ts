import { setting } from "../_shared/auth.ts";
export { verifiedUser } from "../_shared/auth.ts";

const MAX_BYTES = 128 * 1024;

function validRevision(value: unknown) {
  return value === undefined || (typeof value === "number" && Number.isInteger(value)
    && value >= 0 && value <= 2147483647);
}

export async function readInput(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      void reader.cancel().catch(() => {});
      throw new RangeError("Payload too large");
    }
    raw += decoder.decode(value, { stream: true });
  }
  return JSON.parse(raw + decoder.decode());
}

function fields(value: unknown, allowed: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key));
}

function optionalText(value: unknown, max: number) {
  return value === undefined || (typeof value === "string" && value.length <= max);
}

export function validInput(body: unknown): boolean {
  if (!fields(body, ["type", "messages", "context", "previous", "answers", "revision"])) return false;
  if (body.type === "insight") {
    return fields(body, ["type", "answers"]) && Array.isArray(body.answers) &&
      body.answers.length > 0 && body.answers.length <= 15 &&
      body.answers.every(a => fields(a, ["question_id", "choice"]) &&
        typeof a.question_id === "number" && Number.isInteger(a.question_id) &&
        a.question_id >= 1 && a.question_id <= 15 &&
        typeof a.choice === "string" && /^[a-d]$/.test(a.choice));
  }
  if (body.type === "chat") {
    if (!fields(body, ["type", "messages", "context"])) return false;
    const c = body.context;
    if (c !== undefined && (!fields(c, ["name", "profile", "memory", "mode", "revision"]) ||
      !validRevision(c.revision) ||
      (c.mode !== undefined && !["listen", "reflect", "relax"].includes(c.mode as string)) ||
      !optionalText(c.name, 128) || !optionalText(c.profile, 2000) ||
      !optionalText(c.memory, 4000))) return false;
  } else if (body.type === "memory") {
    if (!fields(body, ["type", "messages", "previous", "revision"]) || !validRevision(body.revision) ||
      !optionalText(body.previous, 4000)) return false;
  } else return false;

  const messages = body.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 30) return false;
  let total = 0;
  for (const m of messages) {
    if (!fields(m, ["role", "content"]) || (m.role !== "user" && m.role !== "assistant") ||
      typeof m.content !== "string" || m.content.length > 4000 || !m.content.trim()) return false;
    total += m.content.length;
  }
  return total <= 16000 && (body.type === "memory" || messages.at(-1).role === "user");
}

// An old client may still hold a summary or the full pre-reset transcript.
export async function currentMemoryVersion(userId: string, body: any): Promise<boolean> {
  const key = setting("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(setting("SUPABASE_URL") + "/rest/v1/user_memory");
  url.searchParams.set("user_id", "eq." + userId);
  url.searchParams.set("select", "revision,enabled");
  const res = await fetch(url.toString(), {
    headers: { apikey: key, Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!res.ok) throw new Error("Memory state unavailable");
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error("Invalid memory state");
  const state = rows[0];
  if (rows.length && (!state || !Number.isInteger(state.revision) || typeof state.enabled !== "boolean")) {
    throw new Error("Invalid memory state");
  }
  const revision = body.type === "chat" ? body.context?.revision : body.revision;
  if ((revision ?? 0) !== (state?.revision ?? 0)) return false;
  if (state?.enabled === false && (body.type === "memory" || body.context?.memory)) return false;
  return !(state?.revision > 0 && body.context?.profile);
}

export async function consumeQuota(userId: string): Promise<boolean> {
  const key = setting("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(setting("SUPABASE_URL") + "/rest/v1/rpc/consume_ember_quota", {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ p_user_id: userId }),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!res.ok) throw new Error("Quota service unavailable");
  const allowed = await res.json();
  if (typeof allowed !== "boolean") throw new Error("Invalid quota response");
  return allowed;
}
