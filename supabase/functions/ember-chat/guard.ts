const MAX_BYTES = 128 * 1024;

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
  if (!fields(body, ["type", "messages", "context", "previous", "answers"])) return false;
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
    if (c !== undefined && (!fields(c, ["name", "profile", "memory"]) ||
      !optionalText(c.name, 128) || !optionalText(c.profile, 2000) ||
      !optionalText(c.memory, 4000))) return false;
  } else if (body.type === "memory") {
    if (!fields(body, ["type", "messages", "previous"]) ||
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

function setting(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing server configuration");
  return value;
}

export async function verifiedUser(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization");
  if (!authorization || !/^Bearer \S+$/i.test(authorization)) return null;
  const apikey = setting("SUPABASE_ANON_KEY");
  if (authorization.slice(7) === apikey) return null;
  const res = await fetch(setting("SUPABASE_URL") + "/auth/v1/user", {
    headers: { apikey, authorization },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if ([400, 401, 403].includes(res.status)) return null;
  if (!res.ok) throw new Error("Auth service unavailable");
  const user = await res.json();
  return user?.role === "authenticated" && user.is_anonymous === false &&
    typeof user.id === "string" && user.id ? user.id : null;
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
