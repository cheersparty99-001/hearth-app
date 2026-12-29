import type { SupabaseClient } from "@supabase/supabase-js";

export type Memory = { summary: string | null; updated_at: string | null };

export async function loadHistory(client: SupabaseClient, userId: string) {
  const [history, memory] = await Promise.all([
    client.from("chat_messages")
      .select("id, role, content, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(30),
    client.from("user_memory")
      .select("summary, updated_at")
      .eq("user_id", userId)
      .maybeSingle<Memory>(),
  ]);
  if (history.error || !history.data) throw new Error("Could not load chat history.");
  const messages = history.data.reverse();
  if (memory.error) return { messages, turns: 0, memory: null, memoryError: true };

  // Count replies since the last confirmed summary, including an overdue fourth reply.
  const replies = client.from("chat_messages")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("role", "assistant");
  if (memory.data?.updated_at) replies.gt("created_at", memory.data.updated_at);
  const { count, error } = await replies;
  if (error || count == null) throw new Error("Could not load chat history.");
  return { messages, turns: count, memory: memory.data, memoryError: false };
}

export async function loadMemoryMessages(client: SupabaseClient, userId: string, replyTime: string) {
  // Include other devices' messages without advancing past the reply being summarized.
  const { data, error } = await client.from("chat_messages")
    .select("role, content")
    .eq("user_id", userId)
    .lte("created_at", replyTime)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(12);
  if (error || !data?.length) throw new Error("Could not load messages for memory.");
  return data.reverse();
}

export async function saveMemory(
  client: SupabaseClient,
  userId: string,
  previous: Memory | null,
  summary: string,
  replyTime: string
) {
  // Keep the precise server timestamp. A device clock or a rounded Date can skip replies.
  const next = { summary, updated_at: replyTime };
  const table = client.from("user_memory");
  if (!previous) {
    const { error } = await table.insert({ user_id: userId, ...next });
    if (error?.code === "23505") return false;
    if (error) throw error;
    return true;
  }
  // Only replace the version used to generate this summary.
  const update = table.update(next).eq("user_id", userId);
  if (previous.updated_at) {
    update.eq("updated_at", previous.updated_at).lt("updated_at", replyTime);
  } else {
    update.is("updated_at", null);
  }
  const { data, error } = await update.select("user_id").maybeSingle();
  if (error) throw error;
  return !!data;
}
