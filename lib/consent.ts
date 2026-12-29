import * as SecureStore from "expo-secure-store";

const keyFor = (userId: string) => "hearth-ember-sharing-" + userId;
const version = "allowed-v1";

// Block sharing immediately on withdrawal, including while a storage operation is pending.
const blocked = new Set<string>();
const writes = new Map<string, Promise<void>>();

export async function canShareWithEmber(userId: string) {
  if (blocked.has(userId)) return false;
  const value = await SecureStore.getItemAsync(keyFor(userId));
  return value === version && !blocked.has(userId);
}

async function writeConsent(userId: string, allow: boolean) {
  blocked.add(userId);
  const previous = writes.get(userId) ?? Promise.resolve();
  const key = keyFor(userId);
  const next = previous.catch(() => {}).then(async () => {
    if (allow) return SecureStore.setItemAsync(key, version);
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // A failed deletion must not leave a previous grant active after relaunch.
      await SecureStore.setItemAsync(key, "denied-v1");
    }
  });
  writes.set(userId, next);
  try {
    await next;
    if (allow && writes.get(userId) === next) blocked.delete(userId);
  } finally {
    if (writes.get(userId) === next) writes.delete(userId);
  }
}

export const allowEmberSharing = (userId: string) => writeConsent(userId, true);
export const clearEmberSharing = (userId: string) => writeConsent(userId, false);
