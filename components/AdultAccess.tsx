import React, { useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Colors } from "../constants/colors";
import { useAuth } from "../context/AuthContext";
import { deleteAccount } from "../lib/accountDeletion";

// A restored session can manage its account even when access to the app is blocked.
export default function AdultAccess({ userId }: { userId: string }) {
  const { confirmAdult, signOut } = useAuth();
  const router = useRouter();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const run = async (action: () => Promise<void>, errorTitle: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      Alert.alert(errorTitle, "Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const removeAccount = async () => {
    if (!await deleteAccount(userId)) {
      Alert.alert("Account deleted", "Some local settings may remain. Please sign out again.");
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">Hearth is for adults</Text>
        <Text style={styles.body}>Please confirm your eligibility to keep using Hearth.</Text>
        <View style={styles.links}>
          <Pressable accessibilityRole="link" onPress={() => router.push("/terms")}>
            <Text style={styles.link}>Terms of Service</Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => router.push("/privacy")}>
            <Text style={styles.link}>Privacy Policy</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: accepted, disabled: busy }}
          style={styles.checkbox}
          disabled={busy}
          onPress={() => setAccepted(!accepted)}
        >
          <Ionicons name={accepted ? "checkbox" : "square-outline"} color={Colors.accent.light} size={22} />
          <Text style={[styles.body, styles.agreement]}>
            I’m at least 18 and meet the minimum age in my country. I agree to the Terms of Service and Privacy Policy.
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!accepted || busy}
          style={[styles.button, (!accepted || busy) && styles.disabled]}
          onPress={() => accepted && run(() => confirmAdult(userId), "Could not save your confirmation")}
        >
          <Text style={styles.buttonText}>Continue</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => run(signOut, "Could not sign out")}>
          <Text style={styles.link}>Sign Out</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => Alert.alert("Delete account?", "This permanently deletes your account and associated data. This cannot be undone.", [
            { text: "Cancel", style: "cancel" },
            { text: "Delete Account", style: "destructive", onPress: () => run(removeAccount, "Deletion unconfirmed") },
          ])}
        >
          <Text style={styles.link}>Delete Account</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg.primary },
  content: { flexGrow: 1, justifyContent: "center", padding: 28, gap: 16 },
  title: { color: Colors.text.primary, fontFamily: "Literata_700Bold", fontSize: 27 },
  body: { color: Colors.text.secondary, fontFamily: "DMSans_400Regular", fontSize: 16, lineHeight: 24 },
  links: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  link: { color: Colors.accent.light, fontFamily: "DMSans_500Medium", fontSize: 16, paddingVertical: 12 },
  checkbox: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  agreement: { flex: 1 },
  button: { backgroundColor: Colors.accent.primary, padding: 16, borderRadius: 28 },
  buttonText: { color: Colors.accent.onPrimary, fontFamily: "DMSans_600SemiBold", textAlign: "center" },
  disabled: { opacity: 0.5 },
});
