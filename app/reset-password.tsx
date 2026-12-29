import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../constants/colors";
import { useAuth } from "../context/AuthContext";
import { exchangeRecovery, updateRecoveredPassword } from "../lib/recovery";
import { takeRecoveryCode } from "../lib/recovery-link";

export default function ResetPassword() {
  const { request } = useLocalSearchParams<{ request?: string }>();
  return <RecoveryForm key={request} request={request} />;
}

function RecoveryForm({ request }: { request?: string }) {
  const router = useRouter();
  const { session } = useAuth();
  const exchange = useRef<Promise<string | null> | null>(null);
  const [token, setToken] = useState<string | null>();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    if (!exchange.current) {
      const code = takeRecoveryCode(request ?? "");
      exchange.current = code ? exchangeRecovery(code) : Promise.resolve(null);
    }
    exchange.current.then(
      value => { if (active) setToken(value); },
      () => { if (active) setToken(null); }
    );
    return () => { active = false; };
  }, [request]);

  const close = () => router.replace(session ? "/(tabs)/home" : "/onboarding");

  const submit = async () => {
    if (!token || submitting.current) return;
    if (password.length < 6 || password !== confirmation) {
      Alert.alert("Check your password", "Use at least six characters and enter the same password twice.");
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      const status = await updateRecoveredPassword(token, password);
      if (status === 401 || status === 403) {
        setToken(null);
      } else if (status >= 200 && status < 300) {
        Alert.alert("Password updated", "You can now sign in with your new password.");
        close();
      } else {
        Alert.alert("Could not update password", "Choose a different password or try again later.");
      }
    } catch {
      Alert.alert("Connection error", "Check your connection and try again.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Reset password</Text>
        {token === undefined ? (
          <ActivityIndicator color={Colors.accent.primary} />
        ) : token === null ? (
          <Text style={styles.body}>This link is invalid or expired. Request a new link and open it on the same device.</Text>
        ) : (
          <>
            <TextInput
              style={styles.input}
              placeholder="New password"
              placeholderTextColor={Colors.text.muted}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
              value={password}
              onChangeText={setPassword}
              editable={!saving}
            />
            <TextInput
              style={styles.input}
              placeholder="Confirm new password"
              placeholderTextColor={Colors.text.muted}
              secureTextEntry
              autoCapitalize="none"
              value={confirmation}
              onChangeText={setConfirmation}
              editable={!saving}
            />
            <Pressable style={styles.button} disabled={saving} onPress={submit}>
              <Text style={styles.buttonText}>{saving ? "Saving…" : "Update password"}</Text>
            </Pressable>
          </>
        )}
        <Pressable disabled={saving} onPress={close}>
          <Text style={styles.body}>{token === null ? "Return to Hearth" : "Cancel"}</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  form: { flexGrow: 1, justifyContent: "center", padding: 28, gap: 20 },
  title: { color: Colors.text.primary, fontFamily: "Literata_700Bold", fontSize: 28, textAlign: "center" },
  body: { color: Colors.text.secondary, fontFamily: "DMSans_400Regular", fontSize: 16, textAlign: "center" },
  input: {
    color: Colors.text.primary, backgroundColor: Colors.bg.card, padding: 16,
    borderRadius: 14, fontFamily: "DMSans_400Regular", fontSize: 16,
  },
  button: { backgroundColor: Colors.accent.primary, padding: 16, borderRadius: 28 },
  buttonText: { color: Colors.accent.onPrimary, fontFamily: "DMSans_600SemiBold", textAlign: "center" },
});
