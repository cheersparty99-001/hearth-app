import type { SupabaseClient } from "@supabase/supabase-js";

export async function loadHistory(client: SupabaseClient, userId: string) {
  const [history, replies] = await Promise.all([
    client.from("chat_messages")
      .select("id, role, content, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(30),
    client.from("chat_messages")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("role", "assistant"),
  ]);
  if (history.error || !history.data || replies.error || replies.count == null) {
    throw new Error("Could not load chat history.");
  }
  return { messages: history.data.reverse(), turns: replies.count % 4 };
}
