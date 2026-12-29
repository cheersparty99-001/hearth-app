import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { supabase } from "../lib/supabase";
import { requestRecovery } from "../lib/recovery";
import { hasAdultAccess, rememberAdultAccess } from "../lib/adultAccess";

WebBrowser.maybeCompleteAuthSession();

type OAuthProvider = "google" | "apple";

function callbackParams(url: string, redirectTo: string) {
  const [path, ...parts] = url.split(/[?#]/);
  if (path !== redirectTo.split(/[?#]/)[0]) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(parts.join("&"));
  } catch {
    return null;
  }
  if (params.has("error") || params.has("error_code")) return null;
  for (const key of ["code", "access_token", "refresh_token"]) {
    if (params.getAll(key).length > 1) return null;
  }
  return params;
}

interface AuthState {
  session: Session | null;
  user: User | null;
  loading: boolean;
  pendingUser: User | null;
  confirmAdult: (userId: string) => Promise<void>;
  signIn: (email: string, password: string, accepted: boolean) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string,
    accepted: boolean
  ) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  signInWithProvider: (
    provider: OAuthProvider,
    accepted: boolean
  ) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [access, setAccess] = useState<{ userId: string; allowed: boolean } | null>(null);
  const userId = session?.user.id;
  const currentUser = useRef<string | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    let receivedEvent = false;
    const updateSession = (next: Session | null) => {
      currentUser.current = next?.user.id;
      setSession(next);
      setLoading(false);
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (!mounted || (event === "INITIAL_SESSION" && receivedEvent)) return;
      receivedEvent = true;
      updateSession(s);
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted || receivedEvent) return;
      updateSession(error ? null : data.session);
    }).catch(() => {
      if (!mounted || receivedEvent) return;
      updateSession(null);
    });

    return () => {
      mounted = false;
      currentUser.current = undefined;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setAccess(null);
      return;
    }
    let active = true;
    const apply = (allowed: boolean) => {
      if (!active) return;
      setAccess(current => current?.userId === userId && current.allowed ? current : { userId, allowed });
    };
    hasAdultAccess(userId).then(apply, () => apply(false));
    return () => { active = false; };
  }, [userId]);

  const confirmAdult = async (id: string) => {
    try {
      await rememberAdultAccess(id);
    } catch {
      // Explicit approval remains valid for this session only if storage is unavailable.
    }
    if (currentUser.current === id) setAccess({ userId: id, allowed: true });
  };

  const ageError = "Please confirm you are at least 18 and agree to the terms and privacy policy.";
  const signIn = async (email: string, password: string, accepted: boolean) => {
    if (!accepted) return { error: ageError };
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (!error && data.session) await confirmAdult(data.session.user.id);
    return { error: error?.message ?? null };
  };

  const signUp = async (email: string, password: string, accepted: boolean) => {
    if (!accepted) return { error: ageError, needsConfirmation: false };
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });
    if (error) return { error: error.message, needsConfirmation: false };
    if (data.session) await confirmAdult(data.session.user.id);
    // When email confirmation is required, no session is returned yet.
    return { error: null, needsConfirmation: !data.session };
  };

  const resetPassword = async (email: string) => {
    try {
      await requestRecovery(email);
      return { error: null };
    } catch {
      return { error: "Could not send the reset link. Please try again later." };
    }
  };

  const signInWithProvider = async (provider: OAuthProvider, accepted: boolean) => {
    if (!accepted) return { error: ageError };
    const redirectTo = Linking.createURL("auth-callback");
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error) return { error: error.message };
    if (!data?.url) return { error: "Could not start sign-in." };

    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type === "cancel" || result.type === "dismiss") return { error: null };
    if (result.type !== "success" || !result.url) return { error: "Sign-in did not complete." };

    const params = callbackParams(result.url, redirectTo);
    if (!params) return { error: "Sign-in did not complete." };
    const code = params.get("code");
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (params.has("code") && (params.has("access_token") || params.has("refresh_token"))) {
      return { error: "Sign-in did not complete." };
    }
    // PKCE flow returns ?code=...
    if (code) {
      const { data: result, error: exErr } = await supabase.auth.exchangeCodeForSession(code);
      if (!exErr && result.session) await confirmAdult(result.session.user.id);
      return { error: exErr?.message ?? null };
    }
    // Implicit flow returns tokens in the URL fragment.
    if (access_token && refresh_token) {
      const { data: result, error: sErr } = await supabase.auth.setSession({
        access_token,
        refresh_token,
      });
      if (!sErr && result.session) await confirmAdult(result.session.user.id);
      return { error: sErr?.message ?? null };
    }
    return { error: "Sign-in did not complete." };
  };

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  };

  const allowed = !!userId && access?.userId === userId && access.allowed;
  const checking = !!userId && access?.userId !== userId;
  const value = useMemo<AuthState>(
    () => ({
      session: allowed ? session : null,
      user: allowed ? session?.user ?? null : null,
      loading: loading || checking,
      pendingUser: !allowed && !checking ? session?.user ?? null : null,
      confirmAdult,
      signIn,
      signUp,
      resetPassword,
      signInWithProvider,
      signOut,
    }),
    [session, loading, allowed, checking]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
