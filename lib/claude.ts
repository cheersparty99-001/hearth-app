import { fetch as expoFetch } from "expo/fetch";
import { supabase } from "./supabase";
import { canShareWithEmber } from "./consent";
import { config } from "./config";
import type { EmberMode } from "./emberActions";

const FN_URL = `${config.supabaseUrl}/functions/v1/ember-chat`;
const CONFIRMED_STREAM = "application/vnd.hearth.ember-stream";
export const MAX_MESSAGE_LENGTH = 4000;

export type EmberContext = {
  mode?: EmberMode;
  revision?: number;
  name?: string;
  profile?: string;
  memory?: string;
};

type ChatMessage = { role: "user" | "assistant"; content: string };

export class EmberError extends Error {
  constructor(status: number) {
    super(
      status === 409
        ? "Ember’s memory changed. Please try again."
        : status === 401 || status === 403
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

async function request(payload: { type: string; [key: string]: unknown }, expectedUserId?: string) {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token || (expectedUserId !== undefined && session.user?.id !== expectedUserId)) {
    throw new EmberError(401);
  }
  // Recheck after session refresh so a withdrawal during sign-in blocks the request.
  if (!session.user?.id || !await canShareWithEmber(session.user.id)) {
    throw new Error("Allow sharing in Ember to continue.");
  }
  const res = await expoFetch(FN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: payload.type === "chat" ? CONFIRMED_STREAM : "application/json",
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
  context: EmberContext | undefined,
  expectedUserId: string
): Promise<string> {
  const res = await request({
    type: "chat",
    messages: recentMessages(messages),
    context: context && {
      mode: context.mode,
      revision: context.revision,
      name: context.name?.slice(0, 128),
      profile: context.profile?.slice(0, 2000),
      memory: context.memory?.slice(0, 4000),
    },
  }, expectedUserId);
  if (!res.body) throw new EmberError(502);

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const contentType = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const confirmed = contentType === CONFIRMED_STREAM;
  if (!confirmed && contentType !== "text/plain") throw new EmberError(502);
  let ended = false;
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    let chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
    if (chunk) {
      if (ended) throw new EmberError(502);
      if (confirmed && chunk.endsWith("\0")) {
        ended = true;
        chunk = chunk.slice(0, -1);
      }
      if (chunk.includes("\0")) throw new EmberError(502);
      if (chunk) {
        full += chunk;
        onDelta(chunk);
      }
    }
    if (done) break;
  }
  // The deployed legacy endpoint returns plain text without a terminator.
  if ((confirmed && !ended) || !full.trim()) throw new EmberError(502);
  return full;
}

export async function updateMemory(
  messages: ChatMessage[],
  previous: string,
  expectedUserId: string,
  revision?: number
): Promise<string> {
  const res = await request({
    type: "memory",
    revision,
    messages: recentMessages(messages),
    previous: previous.slice(0, 4000),
  }, expectedUserId);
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
