import React, { useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  Modal,
  TextInput,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";
import EmberMemory from "../../components/EmberMemory";
import { useAuth } from "../../context/AuthContext";
import { clearEmberSharing } from "../../lib/consent";
import { checkInsEnabled, clearCheckIn, setCheckInsEnabled } from "../../lib/emberCheckIn";
import { clearPendingJourney } from "../../lib/journey";
import { supabase } from "../../lib/supabase";
import { useReducedMotion } from "../../lib/motion";

type IoniconName = React.ComponentProps<typeof Ionicons>["name"];

type StatItem = {
  value: number | null;
  label: string;
  route: "/(tabs)/crossroads" | "/(tabs)/insight" | "/(tabs)/chat";
};

export default function Profile() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const reducedMotion = useReducedMotion();
  const userId = user?.id;
  const fallbackName = user?.email?.split("@")[0] || "Friend";
  const [name, setName] = useState(fallbackName);
  const [crossroadsCount, setCrossroadsCount] = useState<number | null>(null);
  const [chatCount, setChatCount] = useState<number | null>(null);
  const [insightCount, setInsightCount] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const inFlight = useRef(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      const [{ data: profile, error: profileError }, answers, chats, insights] = await Promise.all([
        supabase.from("profiles").select("name").eq("id", userId).maybeSingle(),
        supabase
          .from("crossroads_answers")
          .select("question_id", { count: "exact", head: true })
          .eq("user_id", userId),
        supabase
          .from("chat_messages")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId),
        supabase
          .from("insights")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId),
      ]);
      if (!active) return;
      setLoadFailed(!!profileError || !!answers.error || !!chats.error || !!insights.error ||
        answers.count === null || chats.count === null || insights.count === null);
      if (!profileError) setName(profile?.name || fallbackName);
      if (!answers.error && answers.count !== null) setCrossroadsCount(answers.count);
      if (!chats.error && chats.count !== null) setChatCount(chats.count);
      if (!insights.error && insights.count !== null) setInsightCount(insights.count);
    })().catch(() => {
      if (active) setLoadFailed(true);
    });
    return () => { active = false; };
  }, [userId, fallbackName, attempt]));

  const openEditName = () => {
    setDraftName(name);
    setEditing(true);
  };

  const saveName = async () => {
    if (inFlight.current) return;
    const trimmed = draftName.trim();
    if (!trimmed || !user) {
      Alert.alert("Could not save", "Enter a name and try again.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .upsert({ id: user.id, name: trimmed });
      if (error) throw error;
      setName(trimmed);
      setEditing(false);
    } catch {
      Alert.alert("Could not save", "Please try again.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const confirmWithdrawal = () => {
    if (!user || inFlight.current) return;
    Alert.alert(
      "Stop sharing with Anthropic?",
      "On this device, Ember will ask for permission before your next message. Your saved conversations and memory will remain in Hearth.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Stop sharing",
          style: "destructive",
          onPress: async () => {
            try {
              await clearEmberSharing(user.id);
              Alert.alert("Sharing turned off", "You can allow sharing again in Ember.");
            } catch {
              Alert.alert("Could not save your choice", "Sharing is paused. Please try again.");
            }
          },
        },
      ]
    );
  };

  const manageCheckIns = async () => {
    if (!userId || inFlight.current) return;
    try {
      const enabled = await checkInsEnabled(userId);
      Alert.alert(
        "Daily check-ins",
        "When memory and sharing are on, Ember can ask about yesterday’s chat. This setting applies to this device.",
        [
          { text: "Cancel", style: "cancel" },
          { text: enabled ? "Turn off" : "Turn on", onPress: async () => {
            if (inFlight.current) return;
            inFlight.current = true;
            try {
              await setCheckInsEnabled(userId, !enabled);
              Alert.alert(enabled ? "Check-ins turned off" : "Check-ins turned on");
            } catch {
              Alert.alert("Could not save your choice", "Please try again.");
            } finally {
              inFlight.current = false;
            }
          } },
        ]
      );
    } catch {
      Alert.alert("Could not load check-in settings", "Please try again.");
    }
  };

  const showAbout = () => {
    Alert.alert(
      "Hearth v1.0",
      "A quiet space for reflection and gentle self-understanding. You control whether Ember can share your conversations with Anthropic."
    );
  };

  const handleSignOut = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      Alert.alert("Could not sign out", "Please try again.");
    } finally {
      inFlight.current = false;
      setSigningOut(false);
    }
  };

  const confirmSignOut = () => {
    Alert.alert("Sign out?", "You can sign back in anytime.", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign Out", style: "destructive", onPress: handleSignOut },
    ]);
  };

  const [deleting, setDeleting] = useState(false);

  const deleteAccount = async () => {
    if (!user || inFlight.current) return;
    inFlight.current = true;
    setDeleting(true);
    let deleted = false;
    try {
      const { data, error } = await supabase.functions.invoke("delete-account", {
        headers: { "x-confirm-account": user.id },
        body: {},
      });
      if (error || data?.deleted !== true) throw new Error();
      deleted = true;
      const cleared = await Promise.allSettled([
        clearEmberSharing(user.id),
        clearCheckIn(user.id),
        clearPendingJourney(user.id),
      ]);
      if (cleared.some(result => result.status === "rejected")) {
        Alert.alert("Account deleted", "Could not clear all settings on this device.");
      }
      const { error: logoutError } = await supabase.auth.signOut({ scope: "local" });
      if (logoutError) throw logoutError;
      if (router.canDismiss()) router.dismissAll();
      router.replace("/onboarding");
    } catch {
      Alert.alert(
        deleted ? "Account deleted" : "Deletion unconfirmed",
        deleted ? "Please sign out again to clear this device." : "Please check your connection and try again."
      );
    } finally {
      inFlight.current = false;
      setDeleting(false);
    }
  };

  const confirmDeletion = () => {
    Alert.alert(
      "Delete your account?",
      "This permanently deletes your profile, answers, insights, conversations and Ember’s memory. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete Account", style: "destructive", onPress: deleteAccount },
      ]
    );
  };

  const stats: StatItem[] = [
    { value: crossroadsCount, label: "Questions", route: "/(tabs)/crossroads" },
    { value: insightCount, label: "Insights", route: "/(tabs)/insight" },
    { value: chatCount, label: "Messages", route: "/(tabs)/chat" },
  ];

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          <Text style={styles.headerBrand} accessibilityRole="header">Profile</Text>
          <View style={styles.profileBlock}>
            <View style={styles.avatar}>
              <Ionicons name="person" size={24} color={Colors.secondary} />
            </View>
            <View style={styles.identity}>
              <Pressable
                style={styles.nameRow}
                onPress={openEditName}
                accessibilityRole="button"
                accessibilityLabel={`Edit name, ${name}`}
              >
                <Text style={styles.name} numberOfLines={1}>{name}</Text>
                <Ionicons name="pencil" size={16} color={Colors.text.secondary} />
              </Pressable>
              <Text style={styles.email} numberOfLines={1} ellipsizeMode="middle">
                {user?.email ?? ""}
              </Text>
            </View>
          </View>

          {loadFailed && (
            <Pressable onPress={() => setAttempt((n) => n + 1)}>
              <Text style={styles.aboutText}>Some details could not be loaded. Tap to retry.</Text>
            </Pressable>
          )}
          <View style={styles.statsRow}>
            {stats.map((s) => (
              <Pressable
                key={s.label}
                style={styles.statCard}
                accessibilityRole="button"
                accessibilityLabel={`${s.label}, ${s.value ?? "Unavailable"}`}
                onPress={() => router.push(s.route)}
              >
                <Text style={styles.statValue}>{s.value ?? "—"}</Text>
                <Text style={styles.statLabel}>{s.label}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.sectionTitle}>Settings</Text>
          <View style={styles.menuCard}>
            <MenuRow
              icon="sparkles-outline"
              label="Ember memory"
              onPress={() => { if (userId && !inFlight.current) setShowMemory(true); }}
            />
            <Divider />
            <MenuRow icon="chatbubble-outline" label="Ember sharing" onPress={confirmWithdrawal} />
            <Divider />
            <MenuRow icon="sunny-outline" label="Daily check-ins" onPress={manageCheckIns} />
            <Divider />
            <MenuRow
              icon="shield"
              label="Privacy Policy"
              onPress={() => router.push("/privacy")}
            />
            <Divider />
            <MenuRow
              icon="document-text-outline"
              label="Terms of Service"
              onPress={() => router.push("/terms")}
            />
            <Divider />
            <MenuRow icon="bulb" label="About Hearth" onPress={showAbout} />
          </View>

          <Pressable accessibilityRole="button" disabled={deleting || signingOut} style={styles.signOutBtn} onPress={confirmSignOut}>
            <Ionicons name="log-out-outline" size={20} color={Colors.text.secondary} />
            <Text style={styles.signOutText}>{signingOut ? "Signing out…" : "Sign Out"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.signOutBtn} disabled={deleting || signingOut} onPress={confirmDeletion}>
            <Ionicons name="trash-outline" size={20} color={Colors.accent.light} />
            <Text style={[styles.signOutText, { color: Colors.accent.light }]}>
              {deleting ? "Deleting…" : "Delete Account"}
            </Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>

      {showMemory && userId && (
        <EmberMemory
          key={userId}
          userId={userId}
          reducedMotion={reducedMotion}
          onClose={() => setShowMemory(false)}
        />
      )}

      {/* Edit name modal */}
      <Modal visible={editing} transparent animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => { if (!saving) setEditing(false); }}>
        <Pressable style={styles.modalBackdrop} disabled={saving} onPress={() => setEditing(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Your name</Text>
            <TextInput
              style={styles.modalInput}
              value={draftName}
              onChangeText={setDraftName}
              editable={!saving}
              placeholder="How should we call you?"
              placeholderTextColor={Colors.text.muted}
              autoFocus
              maxLength={40}
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.modalCancel} disabled={saving} onPress={() => setEditing(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.modalSave}
                onPress={saveName}
                disabled={saving}
              >
                <Text style={styles.modalSaveText}>{saving ? "Saving..." : "Save"}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function MenuRow({
  icon,
  label,
  trailing,
  onPress,
}: {
  icon: IoniconName;
  label: string;
  trailing?: string;
  onPress?: () => void;
}) {
  return (
    <Pressable style={styles.menuRow} accessibilityRole="button" onPress={onPress}>
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color={Colors.secondary} />
      </View>
      <Text style={styles.menuLabel}>{label}</Text>
      <View style={{ flex: 1 }} />
      {trailing && <Text style={styles.menuTrailing}>{trailing}</Text>}
      <Ionicons name="chevron-forward" size={18} color={Colors.text.secondary} />
    </Pressable>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  scroll: { flex: 1 },
  headerBrand: {
    color: Colors.text.primary,
    fontSize: 28,
    lineHeight: 38,
    fontFamily: "Literata_700Bold",
  },
  content: {
    paddingHorizontal: 24,
    paddingVertical: 16,
    gap: 16,
  },
  profileBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.bg.card,
    alignItems: "center",
    justifyContent: "center",
  },
  identity: { flex: 1 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: 8,
  },
  name: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 20,
    lineHeight: 28,
    fontFamily: "Literata_600SemiBold",
  },
  email: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  statsRow: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderSoft,
  },
  statCard: {
    flex: 1,
    paddingVertical: 12,
    alignItems: "center",
    gap: 4,
  },
  statValue: {
    color: Colors.text.primary,
    fontSize: 24,
    lineHeight: 30,
    fontFamily: "Literata_600SemiBold",
  },
  statLabel: {
    color: Colors.text.secondary,
    fontSize: 13,
    fontFamily: "DMSans_500Medium",
  },
  sectionTitle: {
    color: Colors.text.primary,
    fontSize: 20,
    lineHeight: 28,
    fontFamily: "Literata_600SemiBold",
  },
  menuCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderSoft,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    minHeight: 48,
    gap: 12,
  },
  menuIcon: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  menuLabel: {
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
  },
  menuTrailing: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.borderSoft,
    marginLeft: 36,
  },
  aboutText: {
    color: Colors.text.secondary,
    fontSize: 16,
    lineHeight: 24,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
  },
  signOutBtn: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.borderSoft,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
  },
  signOutText: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },

  // Edit-name modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  modalCard: {
    width: "100%",
    backgroundColor: Colors.bg.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 24,
  },
  modalTitle: {
    color: Colors.text.primary,
    fontSize: 20,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 16,
  },
  modalInput: {
    backgroundColor: Colors.bg.primary,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
    marginBottom: 20,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
  },
  modalCancel: {
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  modalCancelText: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },
  modalSave: {
    backgroundColor: Colors.accent.primary,
    borderRadius: 9999,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  modalSaveText: {
    color: Colors.accent.onPrimary,
    fontSize: 15,
    fontFamily: "DMSans_600SemiBold",
  },
});
