import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import { config } from "./config";

const authUrl = `${config.supabaseUrl}/auth/v1`;
const headers = { apikey: config.supabaseAnonKey, "Content-Type": "application/json" };
const verifierKey = "hearth-password-recovery";

// Serialize verifier changes so a late exchange cannot erase a newer request.
let pendingChange = Promise.resolve();
function changeVerifier(task: () => Promise<void>) {
  const next = pendingChange.then(task);
  pendingChange = next.catch(() => {});
  return next;
}

// Use a separate PKCE verifier. The recovery session must never replace the app session.
export async function requestRecovery(email: string) {
  const bytes = await Crypto.getRandomBytesAsync(32);
  const verifier = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const challenge = digest.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const redirect = encodeURIComponent(Linking.createURL("reset-password"));
  await changeVerifier(async () => {
    const previous = await SecureStore.getItemAsync(verifierKey);
    await SecureStore.setItemAsync(verifierKey, verifier);
    try {
      const result = await fetch(`${authUrl}/recover?redirect_to=${redirect}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email: email.trim(), code_challenge: challenge, code_challenge_method: "s256" }),
      });
      if (!result.ok) throw new Error("Recovery request failed");
    } catch (error) {
      if (previous) await SecureStore.setItemAsync(verifierKey, previous);
      else await SecureStore.deleteItemAsync(verifierKey);
      throw error;
    }
  });
}

export async function exchangeRecovery(code: string): Promise<string | null> {
  await pendingChange;
  const verifier = await SecureStore.getItemAsync(verifierKey);
  if (!verifier) return null;
  const response = await fetch(`${authUrl}/token?grant_type=pkce`, {
    method: "POST",
    headers,
    body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
  });
  if (!response.ok) return null;
  const { access_token } = await response.json();
  if (typeof access_token !== "string" || !access_token) return null;
  await changeVerifier(async () => {
    if (await SecureStore.getItemAsync(verifierKey) === verifier) {
      await SecureStore.deleteItemAsync(verifierKey);
    }
  });
  return access_token;
}

export async function updateRecoveredPassword(token: string, password: string) {
  const response = await fetch(`${authUrl}/user`, {
    method: "PUT",
    headers: { ...headers, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ password }),
  });
  return response.status;
}
