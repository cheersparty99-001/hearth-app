import * as SecureStore from "expo-secure-store";
import { mentionsCrisis } from "./crisis";

type Message = { role: string; content: string; created_at: string };

export function localDay(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

// Only quote a short reason the person explicitly linked to their own feelings.
function reason(text: string) {
  const english = /^(?:i(?:'m| am| was| feel| felt)|i've been) (?:really |so |very |a bit )?(?:sad|upset|unhappy|hurt|anxious|worried|stressed|lonely|down|overwhelmed) (?:because|about|that) ([^.!?\n]+)[.!]?$/i;
  const chinese = /^我(?:今天|现在|現在)?(?:很|好|特别|特別|有点|有點)?(?:难过|難過|不开心|不開心|伤心|傷心|担心|擔心|焦虑|焦慮|委屈|生气|生氣)[，, ]*(?:因为|因為)([^。！？\n]+)[。！]?$/;
  const reversed = /^我?因为([^。！？\n]+?)(?:而|所以)?(?:很|好|特别|有点)?(?:难过|不开心|伤心|委屈|生气|焦虑)[。！]?$/;
  const cause = (text.replace(/’/g, "'").match(english) ?? text.match(chinese) ?? text.match(reversed))?.[1].trim();
  if (!cause || cause.length > 80 || /[\d@:/<>"“”「」\r\n,，;；]|\b(?:but|now|however)\b|但是|不过|不過|现在|現在/i.test(cause)) return;
  return cause;
}

export function checkInText(messages: readonly Message[], now: Date) {
  const today = localDay(now);
  const yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const recent = messages.filter(message => message.role === "user");
  if (recent.some(message => {
    const date = new Date(message.created_at);
    return !Number.isFinite(date.getTime()) || date > now || localDay(date) === today;
  })) return;

  const previous = recent.filter(message => localDay(new Date(message.created_at)) === yesterday);
  if (!previous.length || recent.some(message => mentionsCrisis(message.content))) return;
  if (previous.some(message =>
    /(?:don't|don’t|do not|never|stop) (?:ask|bring|mention|talk|remind|follow|check)|(?:别|別|不要|不用)(?:再)?(?:问|問|提|聊|提醒)/i.test(message.content))) return;

  const last = previous[previous.length - 1].content.trim();
  const chinese = /[\u3400-\u9fff]/.test(last);
  const cause = reason(last);
  if (cause) {
    return chinese
      ? `昨天你提到「${cause}」。今天想聊聊这件事吗？`
      : `Yesterday you mentioned “${cause}”. How are you feeling about it today?`;
  }
  return chinese ? "今天过得怎么样？有什么想跟我说的吗？" : "How’s your day going? Anything you’d like to talk about?";
}

const skipKey = (userId: string) => "hearth-ember-skip-" + userId;
const offKey = (userId: string) => "hearth-ember-checkins-off-" + userId;

export async function checkInsEnabled(userId: string) {
  return await SecureStore.getItemAsync(offKey(userId)) !== "off";
}

export function setCheckInsEnabled(userId: string, enabled: boolean) {
  return enabled ? SecureStore.deleteItemAsync(offKey(userId)) : SecureStore.setItemAsync(offKey(userId), "off");
}

export async function skippedToday(userId: string, day: string) {
  return await SecureStore.getItemAsync(skipKey(userId)) === day;
}

export function skipToday(userId: string, day: string) {
  return SecureStore.setItemAsync(skipKey(userId), day);
}

export async function clearCheckIn(userId: string) {
  const results = await Promise.allSettled([
    SecureStore.deleteItemAsync(skipKey(userId)),
    SecureStore.deleteItemAsync(offKey(userId)),
  ]);
  if (results.some(result => result.status === "rejected")) throw new Error("Could not clear check-in preferences.");
}
