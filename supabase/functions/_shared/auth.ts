export function setting(name: string) {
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
