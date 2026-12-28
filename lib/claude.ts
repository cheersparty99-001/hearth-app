import { fetch as expoFetch } from "expo/fetch";
import { supabase } from "./supabase";
import { config } from "./config";

const FN_URL = `${config.supabaseUrl}/functions/v1/ember-chat`;
export const MAX_MESSAGE_LENGTH = 4000;

export type EmberContext = {
  name?: string;
  profile?: string;
  memory?: string;
};

type ChatMessage = { role: "user" | "assistant"; content: string };

export class EmberError extends Error {
  constructor(status: number) {
    super(
      status === 401 || status === 403
        ? "Please sign in again to chat with Ember."
        : status === 429
          ? "You've reached Ember's usage limit. Please try again later."
          : status === 413
            ? "Please shorten your message and try again."
            : "Ember is unavailable right now. Please try again later."
    );
  }
}

// Keep a contiguous recent history within the server's input limits.
function recentMessages(messages: ChatMessage[]) {
  const recent: ChatMessage[] = [];
  let remaining = 16000;
  for (const { role, content } of messages.slice(-30).reverse()) {
    if (!content.trim() || content.length > MAX_MESSAGE_LENGTH || content.length > remaining) {
      if (!recent.length) throw new EmberError(413);
      break;
    }
    recent.unshift({ role, content });
    remaining -= content.length;
  }
  return recent;
}

async function request(payload: object) {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token) throw new EmberError(401);
  const res = await expoFetch(FN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new EmberError(res.status);
  return res;
}

export async function chatWithEmberStream(
  messages: ChatMessage[],
  onDelta: (chunk: string) => void,
  context?: EmberContext
): Promise<string> {
  const res = await request({
    type: "chat",
    messages: recentMessages(messages),
    context: context && {
      name: context.name?.slice(0, 128),
      profile: context.profile?.slice(0, 2000),
      memory: context.memory?.slice(0, 4000),
    },
  });
  if (!res.body) throw new EmberError(502);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    if (!chunk) continue;
    full += chunk;
    onDelta(chunk);
  }
  if (!full.trim()) throw new EmberError(502);
  return full;
}

export async function updateMemory(
  messages: ChatMessage[],
  previous: string
): Promise<string> {
  const res = await request({
    type: "memory",
    messages: recentMessages(messages),
    previous: previous.slice(0, 4000),
  });
  const data = await res.json();
  if (typeof data.summary !== "string" || !data.summary.trim()) throw new EmberError(502);
  return data.summary;
}

export async function generateInsight(
  answers: { question_id: number; choice: string }[]
): Promise<{ title: string; body: string; strengths: string[]; growth: string }> {
  const res = await request({ type: "insight", answers });
  return res.json();
}
