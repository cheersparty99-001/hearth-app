import type { SupabaseClient } from "@supabase/supabase-js";

export type Memory = {
  summary: string | null;
  updated_at: string;
  context_after: string | null;
  enabled: boolean;
  revision: number;
};

export async function readMemory(client: SupabaseClient, userId: string): Promise<Memory | null> {
  const { data, error } = await client.from("user_memory")
    .select("summary,updated_at,context_after,enabled,revision")
    .eq("user_id", userId)
    .maybeSingle<Memory>();
  if (error) throw new Error("Could not load Ember's memory.");
  return data;
}

// Postgres timestamps retain microseconds that a JavaScript Date would discard.
function timestamp(value: string) {
  const fraction = value.match(/\.(\d+)(?=Z|[+-]\d\d:\d\d$)/)?.[1] ?? "";
  const seconds = Date.parse(value.replace(/\.\d+/, ""));
  return seconds * 1000 + Number(fraction.padEnd(6, "0").slice(0, 6));
}

export function filterContext<T extends { created_at: string }>(messages: T[], memory: Memory | null): T[] {
  if (!memory?.context_after) return messages;
  const cutoff = timestamp(memory.context_after);
  return messages.filter(message => timestamp(message.created_at) > cutoff);
}

export async function loadHistory(client: SupabaseClient, userId: string) {
  const [history, memory] = await Promise.all([
    client.from("chat_messages")
      .select("id, role, content, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(30),
    readMemory(client, userId).catch(() => undefined),
  ]);
  if (history.error || !history.data) throw new Error("Could not load chat history.");
  const messages = history.data.reverse();
  if (memory === undefined) return { messages, turns: 0, memory: null, memoryError: true };
  if (memory && !memory.enabled) return { messages, turns: 0, memory, memoryError: false };

  // Count replies since the last confirmed summary, including an overdue fourth reply.
  const replies = client.from("chat_messages")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("role", "assistant");
  if (memory) replies.gt("created_at", memory.updated_at);
  const { count, error } = await replies;
  if (error || count == null) throw new Error("Could not load chat history.");
  return { messages, turns: count, memory, memoryError: false };
}

// Refresh on focus: the chat tab can stay mounted overnight or while another device sends messages.
export async function loadCheckInMessages(client: SupabaseClient, userId: string, memory: Memory | null) {
  if (memory?.enabled === false) return [];
  const query = client.from("chat_messages")
    .select("id,role,content,created_at")
    .eq("user_id", userId)
    .eq("memory_revision", memory?.revision ?? 0);
  if (memory?.context_after) query.gt("created_at", memory.context_after);
  const { data, error } = await query.order("created_at", { ascending: false })
    .order("id", { ascending: false }).limit(30);
  if (error || !data) throw new Error("Could not check recent messages.");
  return filterContext(data.reverse(), memory).filter(message => message.role === "user");
}

export async function loadMemoryMessages(
  client: SupabaseClient, userId: string, replyTime: string, memory: Memory | null = null
) {
  if (memory && !memory.enabled) throw new Error("Ember's memory is off.");
  // Include other devices' messages, but never cross a manual reset or the reply being summarized.
  const query = client.from("chat_messages")
    .select("role, content")
    .eq("user_id", userId)
    .lte("created_at", replyTime);
  if (memory?.context_after) query.gt("created_at", memory.context_after);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(12);
  if (error || !data?.length) throw new Error("Could not load messages for memory.");
  return data.reverse();
}

type MemoryAction = "note" | "edit" | "clear" | "disable" | "enable";

async function writeMemory(
  client: SupabaseClient, userId: string, previous: Memory | null,
  action: MemoryAction | "save", summary: string | null, replyTime: string | null
) {
  const { data, error } = await client.rpc("change_ember_memory", {
    p_user_id: userId,
    p_revision: previous?.revision ?? 0,
    p_previous: previous?.updated_at ?? null,
    p_action: action,
    p_summary: summary,
    p_reply_time: replyTime,
  }).maybeSingle<Memory>();
  if (error) throw new Error("Could not save Ember's memory.");
  return data;
}

export async function changeMemory(
  client: SupabaseClient, userId: string, previous: Memory | null, action: MemoryAction, summary?: string
): Promise<Memory> {
  const updated = await writeMemory(client, userId, previous, action,
    (action === "edit" || action === "note") ? summary?.trim() ?? null : null, null);
  if (!updated) throw new Error("Memory changed on another device. Reload and try again.");
  return updated;
}

export async function saveMemory(
  client: SupabaseClient,
  userId: string,
  previous: Memory | null,
  summary: string,
  replyTime: string
) {
  if (previous && !previous.enabled) return false;
  return !!await writeMemory(client, userId, previous, "save", summary, replyTime);
}
