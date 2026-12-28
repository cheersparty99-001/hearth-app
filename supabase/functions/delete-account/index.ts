import { setting, verifiedUser } from "../_shared/auth.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-confirm-account",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return new Response(null, { status: 405, headers });
  try {
    const id = await verifiedUser(req);
    if (!id) return new Response(null, { status: 401, headers });
    // Bind the confirmation to the signed-in account, even if the session changed.
    if (req.headers.get("x-confirm-account") !== id) {
      return new Response(null, { status: 403, headers });
    }
    const key = setting("SUPABASE_SERVICE_ROLE_KEY");
    const result = await fetch(
      setting("SUPABASE_URL") + "/auth/v1/admin/users/" + encodeURIComponent(id),
      {
        method: "DELETE",
        headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ should_soft_delete: false }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!result.ok) return new Response(null, { status: 502, headers });
    return Response.json({ deleted: true }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
});
