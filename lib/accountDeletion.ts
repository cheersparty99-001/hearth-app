import { clearAdultAccess } from "./adultAccess";
import { clearEmberSharing } from "./consent";
import { clearCheckIn } from "./emberCheckIn";
import { clearPendingJourney } from "./journey";
import { supabase } from "./supabase";

// An acknowledged deletion is final, even if local cleanup fails.
export async function deleteAccount(userId: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke("delete-account", {
    headers: { "x-confirm-account": userId },
    body: {},
  });
  if (error || data?.deleted !== true) throw new Error("Deletion unconfirmed");
  const cleared = await Promise.allSettled([
    clearEmberSharing(userId), clearAdultAccess(userId), clearCheckIn(userId), clearPendingJourney(userId),
  ]);
  try {
    const { error: logoutError } = await supabase.auth.signOut({ scope: "local" });
    return !logoutError && cleared.every(result => result.status === "fulfilled");
  } catch {
    return false;
  }
}
