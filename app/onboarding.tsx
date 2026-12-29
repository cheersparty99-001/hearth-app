import React, { useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Image,
  useWindowDimensions,
  Keyboard,
  Alert,
  NativeSyntheticEvent,
  NativeScrollEvent,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../constants/colors";
import { useAuth } from "../context/AuthContext";
import { useReducedMotion } from "../lib/motion";
import AdultAccess from "../components/AdultAccess";

export default function Onboarding() {
  const { pendingUser } = useAuth();
  return pendingUser ? <AdultAccess key={pendingUser.id} userId={pendingUser.id} /> : <AccountForm />;
}

function AccountForm() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();
  const directSignIn = initialMode === "signin";
  const { signIn, signUp, resetPassword, signInWithProvider } = useAuth();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [page, setPage] = useState(directSignIn ? 2 : 0);
  const previousWidth = useRef(width);
  const [mode, setMode] = useState<"signup" | "signin">(directSignIn ? "signin" : "signup");
  const [accepted, setAccepted] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [sendingReset, setSendingReset] = useState(false);

  React.useLayoutEffect(() => {
    if (!directSignIn && previousWidth.current !== width) {
      scrollRef.current?.scrollTo({ x: page * width, animated: false });
    }
    previousWidth.current = width;
  }, [directSignIn, page, width]);

  const goTo = (idx: number) => {
    if (idx === page || inFlight.current) return;
    if (page === 2) Keyboard.dismiss();
    scrollRef.current?.scrollTo({ x: idx * width, animated: !reducedMotion });
    if (reducedMotion) setPage(idx);
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.max(0, Math.min(2, Math.round(e.nativeEvent.contentOffset.x / width)));
    if (next !== page) setPage(next);
  };

  const canRegister = () => {
    if (accepted) return true;
    Alert.alert("Before you continue", "Please confirm you are at least 18 and agree to the terms and privacy policy.");
    return false;
  };

  const authenticate = async (
    action: () => Promise<{ error: string | null; needsConfirmation?: boolean }>,
    errorTitle: string
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { error, needsConfirmation } = await action();
      if (error) {
        Alert.alert(errorTitle, error);
      } else if (needsConfirmation) {
        Alert.alert(
          "Confirm your email",
          "We sent a confirmation link to your inbox. Confirm it, then sign in."
        );
        setMode("signin");
        setPassword("");
      }
      // AuthGate navigates only after the session listener confirms sign-in.
    } catch {
      Alert.alert(errorTitle, "Please try again.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const submit = () => {
    if (!canRegister()) return;
    if (!email.trim() || !password) {
      Alert.alert("Missing fields", "Please enter both email and password.");
      return;
    }
    if (password.length < 6) {
      Alert.alert("Password too short", "Use at least 6 characters.");
      return;
    }
    if (mode === "signup") {
      return authenticate(() => signUp(email, password, accepted), "Sign up failed");
    }
    return authenticate(() => signIn(email, password, accepted), "Sign in failed");
  };

  const onSocial = (provider: "google" | "apple") => {
    if (!canRegister()) return;
    return authenticate(() => signInWithProvider(provider, accepted), "Sign-in failed");
  };

  const onForgotPassword = async () => {
    if (inFlight.current) return;
    if (!email.trim()) {
      Alert.alert("Enter your email", "Type your email above, then tap reset.");
      return;
    }
    inFlight.current = true;
    setSendingReset(true);
    try {
      const { error } = await resetPassword(email.trim());
      Alert.alert(
        error ? "Could not send reset" : "Check your email",
        error ?? "Open the newest reset link on this phone right away. Older links may no longer work."
      );
    } finally {
      inFlight.current = false;
      setSendingReset(false);
    }
  };

  const submitButton = (
    <Pressable
      accessibilityRole="button"
      style={[styles.cta, mode === "signin" && styles.signInButton, submitting && styles.ctaDisabled]}
      onPress={submit}
      disabled={submitting || sendingReset}
    >
      {submitting ? (
        <ActivityIndicator color={Colors.accent.onPrimary} />
      ) : (
        <Text style={styles.ctaText}>{mode === "signup" ? "Create account" : "Sign in"}</Text>
      )}
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      <StatusBar style="light" />
      <View style={styles.topBar}>
        {page === 2 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => {
              if (inFlight.current) return;
              if (directSignIn) {
                Keyboard.dismiss();
                if (router.canGoBack()) router.back();
                else router.replace("/");
              } else goTo(1);
            }}
            style={styles.link}
          >
            <Ionicons name="arrow-back" size={24} color={Colors.text.primary} />
          </Pressable>
        ) : (
          <>
            <View accessible accessibilityLabel={`Step ${page + 1} of 3`} style={styles.dots}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={[styles.dot, page === i && styles.dotActive]} />
              ))}
            </View>
            <Pressable accessibilityRole="button" onPress={() => goTo(2)} style={styles.link}>
              <Text style={styles.linkText}>Skip</Text>
            </Pressable>
          </>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        scrollEnabled={!directSignIn && !submitting && !sendingReset}
        keyboardDismissMode="on-drag"
        showsHorizontalScrollIndicator={false}
        onScroll={directSignIn ? undefined : onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        {!directSignIn && (
          <>
            <View style={[styles.slide, { width }]}>
              <Image
                source={require("../assets/images/crossroads-forest.png")}
                style={styles.slideImage}
                resizeMode="cover"
              />
              <Text accessibilityRole="header" style={styles.slideTitle}>Your check-in</Text>
              <Text style={styles.slideBody}>
                Answer 15 questions to see how stress, worry, mood and sleep affect your day.
              </Text>
              <Pressable accessibilityRole="button" style={styles.cta} onPress={() => goTo(1)}>
                <Text style={styles.ctaText}>Next</Text>
              </Pressable>
            </View>

            <View style={[styles.slide, { width }]}>
              <Image
                source={require("../assets/images/home-hero.png")}
                style={styles.slideImage}
                resizeMode="cover"
              />
              <Text accessibilityRole="header" style={styles.slideTitle}>Meet Ember</Text>
              <Text style={styles.slideBody}>
                Talk through what’s on your mind with Ember, your AI companion, or listen to instrumental meditation music.
              </Text>
              <Pressable accessibilityRole="button" style={styles.cta} onPress={() => goTo(2)}>
                <Text style={styles.ctaText}>Next</Text>
              </Pressable>
            </View>
          </>
        )}

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ width }}
        >
          <ScrollView
            contentContainerStyle={styles.authContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" && !reducedMotion ? "interactive" : "on-drag"}
          >
            <Text accessibilityRole="header" style={styles.slideTitle}>
              {mode === "signup" ? "Create account" : "Sign in"}
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.link}
              disabled={submitting || sendingReset}
              onPress={() => {
                setAccepted(false);
                setMode(mode === "signup" ? "signin" : "signup");
              }}
            >
              <Text style={styles.linkText}>
                {mode === "signup" ? "Already have an account? Sign in" : "Create an account"}
              </Text>
            </Pressable>

            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              accessibilityLabel="Email"
              value={email}
              onChangeText={value => {
                setEmail(value);
                setAccepted(false);
              }}
              editable={!submitting}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={mode === "signin" ? "username" : "email"}
              keyboardType="email-address"
              style={styles.input}
            />
            <Text style={styles.fieldLabel}>Password</Text>
            <TextInput
              accessibilityLabel="Password"
              value={password}
              onChangeText={setPassword}
              editable={!submitting}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              secureTextEntry
              style={styles.input}
            />
            {mode === "signin" && (
              <Pressable
                accessibilityRole="button"
                style={styles.link}
                onPress={onForgotPassword}
                disabled={sendingReset || submitting}
              >
                <Text style={styles.linkText}>{sendingReset ? "Sending…" : "Forgot password?"}</Text>
              </Pressable>
            )}

            <Text style={styles.consentText}>
              Anthropic processes your messages and relevant profile details to help Ember reply.
            </Text>
            <View style={styles.policyLinks}>
              <Pressable accessibilityRole="link" style={styles.link} onPress={() => router.push("/terms")}>
                <Text style={styles.linkText}>Terms of Service</Text>
              </Pressable>
              <Pressable accessibilityRole="link" style={styles.link} onPress={() => router.push("/privacy")}>
                <Text style={styles.linkText}>Privacy Policy</Text>
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              disabled={submitting}
              onPress={() => setAccepted(!accepted)}
              style={styles.checkbox}
            >
              <Ionicons name={accepted ? "checkbox" : "square-outline"} size={22} color={Colors.accent.light} />
              <Text style={[styles.consentText, styles.agreement]}>
                I’m at least 18 and meet the minimum age in my country. I agree to the Terms of Service and Privacy Policy.
              </Text>
            </Pressable>
            {submitButton}

            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or continue with</Text>
              <View style={styles.dividerLine} />
            </View>

            {Platform.OS === "ios" && (
              <Pressable
                accessibilityRole="button"
                style={[styles.social, styles.socialApple]}
                onPress={() => onSocial("apple")}
                disabled={submitting || sendingReset}
              >
                <Ionicons name="logo-apple" size={20} color={Colors.bg.primary} />
                <Text style={styles.socialAppleText}>Continue with Apple</Text>
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              style={[styles.social, styles.socialGoogle]}
              onPress={() => onSocial("google")}
              disabled={submitting || sendingReset}
            >
              <Ionicons name="logo-google" size={18} color={Colors.text.primary} />
              <Text style={styles.socialGoogleText}>Continue with Google</Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 24,
    minHeight: 48,
  },
  dots: { flexDirection: "row", gap: 8 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.text.muted,
  },
  dotActive: { backgroundColor: Colors.accent.light, width: 22 },
  slide: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: "center",
  },
  slideImage: {
    width: "100%",
    height: 168,
    borderRadius: 12,
    marginBottom: 24,
  },
  slideTitle: {
    color: Colors.text.primary,
    fontSize: 32,
    lineHeight: 42,
    fontFamily: "Literata_700Bold",
  },
  slideBody: {
    color: Colors.text.secondary,
    fontSize: 18,
    lineHeight: 27,
    marginTop: 16,
    marginBottom: 40,
    fontFamily: "DMSans_400Regular",
  },
  authContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  link: {
    alignSelf: "flex-start",
    minWidth: 44,
    minHeight: 44,
    justifyContent: "center",
  },
  linkText: {
    color: Colors.accent.light,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },
  fieldLabel: {
    marginTop: 12,
    marginBottom: 6,
    fontSize: 15,
    color: Colors.text.primary,
    fontFamily: "DMSans_500Medium",
  },
  input: {
    minHeight: 48,
    backgroundColor: Colors.bg.card,
    borderWidth: 1,
    borderColor: Colors.text.muted,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
  },
  consentText: {
    color: Colors.text.secondary,
    marginTop: 16,
    fontFamily: "DMSans_400Regular",
    fontSize: 14,
    lineHeight: 21,
  },
  policyLinks: { flexDirection: "row", flexWrap: "wrap", gap: 18 },
  checkbox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    minHeight: 44,
    marginBottom: 16,
  },
  agreement: { flex: 1, marginTop: 0 },
  cta: {
    minHeight: 52,
    backgroundColor: Colors.accent.light,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    padding: 12,
  },
  signInButton: { marginTop: 16 },
  ctaDisabled: { opacity: 0.7 },
  ctaText: {
    color: Colors.accent.onPrimary,
    fontSize: 16,
    fontFamily: "DMSans_600SemiBold",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: Colors.border,
  },
  dividerText: {
    color: Colors.text.muted,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  social: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 48,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  socialApple: { backgroundColor: Colors.text.primary },
  socialAppleText: {
    color: Colors.bg.primary,
    fontSize: 15,
    fontFamily: "DMSans_600SemiBold",
  },
  socialGoogle: {
    backgroundColor: Colors.bg.card,
    borderWidth: 1,
    borderColor: Colors.text.muted,
  },
  socialGoogleText: {
    color: Colors.text.primary,
    fontSize: 15,
    fontFamily: "DMSans_600SemiBold",
  },
});
