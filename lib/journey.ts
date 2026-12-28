import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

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
