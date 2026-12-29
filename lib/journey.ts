import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import type { WellnessDimension } from "../constants/questions";

// Only the next visit to Insights can show the just-confirmed result.
let preview: { userId: string; scores: Record<WellnessDimension, number> } | undefined;

export function setJourneyPreview(userId: string, scores: Record<WellnessDimension, number>) {
  preview = { userId, scores };
}

export function takeJourneyPreview(userId: string) {
  const current = preview;
  clearJourneyPreview();
  return current?.userId === userId ? current.scores : undefined;
}

export function clearJourneyPreview() {
  preview = undefined;
}

const keyFor = (userId: string) => "hearth-journey-" + userId;

// Keep only the pending identifier and a fingerprint until the server confirms.
export async function pendingJourney(userId: string, choices: string) {
  const key = keyFor(userId);
  const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, choices);
  const pending = await SecureStore.getItemAsync(key);
  if (pending) {
    const [previous, id] = pending.split(":");
    if (previous === fingerprint && id) return id;
  }
  const id = Crypto.randomUUID();
  await SecureStore.setItemAsync(key, fingerprint + ":" + id);
  return id;
}

export function clearPendingJourney(userId: string) {
  return SecureStore.deleteItemAsync(keyFor(userId));
}
