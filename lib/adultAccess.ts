import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

// Store the acknowledgement version only, never a date of birth or identity document.
const keyFor = (userId: string) => "hearth-adult-access-" + userId;
const version = "18-plus-v1";

export async function hasAdultAccess(userId: string) {
  if (Platform.OS === "web") return false;
  return await SecureStore.getItemAsync(keyFor(userId)) === version;
}

export async function rememberAdultAccess(userId: string) {
  // Browsers without SecureStore require a fresh acknowledgement after reload.
  if (Platform.OS !== "web") await SecureStore.setItemAsync(keyFor(userId), version);
}

export async function clearAdultAccess(userId: string) {
  if (Platform.OS !== "web") await SecureStore.deleteItemAsync(keyFor(userId));
}
