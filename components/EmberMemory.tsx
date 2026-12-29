import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../constants/colors";
import { changeMemory, readMemory, type Memory } from "../lib/history";
import { supabase } from "../lib/supabase";

const actions = {
  edit: { label: "Save changes", description: "Ember will use your edited summary." },
  clear: { label: "Clear memory", description: "Ember will forget this summary and start a new one as you chat." },
  disable: { label: "Turn off memory", description: "This clears your summary and stops new summaries and daily check-ins." },
  enable: { label: "Turn on memory", description: "Ember can make a new summary from your next conversations." },
};

const resetNotice = "Past chats stay readable. Across your devices, Ember will stop using those messages and your earlier wellness profile.";

export default function EmberMemory({ userId, reducedMotion, onClose }: {
  userId: string;
  reducedMotion: boolean;
  onClose: () => void;
}) {
  const [memory, setMemory] = useState<Memory | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    setError("");
    readMemory(supabase, userId).then(result => {
      if (!cancelled) setMemory(result);
    }).catch(() => {
      if (!cancelled) setError("Could not load memory. Check your connection and try again.");
    });
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [userId, attempt]);

  const close = () => {
    if (!busy.current) onClose();
  };

  const confirm = (action: keyof typeof actions) => {
    if (memory === undefined || busy.current || !active.current) return;
    const { description } = actions[action];
    const label = action === "clear" && !memory?.summary ? "Start fresh" : actions[action].label;
    Keyboard.dismiss();
    Alert.alert(label + "?", description + "\n\n" + resetNotice, [
      { text: "Cancel", style: "cancel" },
      {
        text: label,
        style: action === "clear" || action === "disable" ? "destructive" : "default",
        onPress: async () => {
          if (!active.current || busy.current) return;
          busy.current = true;
          setSaving(true);
          try {
            const result = await changeMemory(supabase, userId, memory, action, draft?.trim());
            if (active.current) setMemory(result);
          } catch {
            if (active.current) {
              setMemory(undefined);
              setError("Could not confirm the change. Memory may have changed on another device. Reload before trying again.");
            }
          } finally {
            busy.current = false;
            if (active.current) {
              setDraft(null);
              setSaving(false);
            }
          }
        },
      },
    ]);
  };

  const enabled = memory?.enabled !== false;
  const summary = memory?.summary ?? "";
  const revised = draft?.trim() ?? "";
  const canSave = revised.length > 0 && revised !== summary.trim() && revised.length <= 4000;

  return (
    <Modal visible animationType={reducedMotion ? "none" : "slide"} onRequestClose={close}>
      <SafeAreaView style={styles.screen}>
        <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">Ember memory</Text>
            <Pressable style={styles.button} disabled={saving} accessibilityRole="button" onPress={close}>
              <Text style={styles.action}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {error ? (
              <>
                <Text style={styles.body} accessibilityRole="alert">{error}</Text>
                <Pressable style={styles.button} accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}>
                  <Text style={styles.action}>Reload memory</Text>
                </Pressable>
              </>
            ) : memory === undefined || saving ? (
              <ActivityIndicator color={Colors.secondary} accessibilityLabel={saving ? "Saving memory" : "Loading memory"} />
            ) : draft !== null ? (
              <>
                <TextInput
                  accessibilityLabel="Memory summary"
                  style={styles.input}
                  multiline
                  value={draft}
                  onChangeText={setDraft}
                  textAlignVertical="top"
                  autoCorrect={false}
                />
                {revised.length > 4000 && <Text style={styles.body}>Use 4,000 characters or fewer.</Text>}
                <Pressable style={styles.button} accessibilityRole="button" disabled={!canSave} onPress={() => confirm("edit")}>
                  <Text style={[styles.action, !canSave && styles.disabled]}>Save changes</Text>
                </Pressable>
                <Pressable style={styles.button} accessibilityRole="button" onPress={() => setDraft(null)}>
                  <Text style={styles.body}>Cancel</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.body}>
                  {enabled ? "Ember uses a short summary to remember what matters to you." :
                    "Memory is off. Ember can still use recent messages from your current conversation."}
                </Text>
                {enabled && (
                  <Text style={styles.summary} selectable>{summary || "No saved memory yet."}</Text>
                )}
                {enabled && (
                  <>
                    {!!summary && (
                      <Pressable style={styles.button} accessibilityRole="button" onPress={() => setDraft(summary)}>
                        <Text style={styles.action}>Edit memory</Text>
                      </Pressable>
                    )}
                    <Pressable style={styles.button} accessibilityRole="button" onPress={() => confirm("clear")}>
                      <Text style={styles.action}>{summary ? "Clear memory" : "Start fresh"}</Text>
                    </Pressable>
                  </>
                )}
                <Pressable style={styles.button} accessibilityRole="button" onPress={() => confirm(enabled ? "disable" : "enable")}>
                  <Text style={styles.action}>{enabled ? "Turn off memory" : "Turn on memory"}</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg.primary },
  header: { paddingHorizontal: 24, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, fontFamily: "Literata_600SemiBold", color: Colors.text.primary, fontSize: 24 },
  content: { padding: 24, gap: 12 },
  body: { color: Colors.text.secondary, fontFamily: "DMSans_400Regular", fontSize: 16, lineHeight: 24 },
  summary: { color: Colors.text.primary, fontFamily: "DMSans_400Regular", fontSize: 16, lineHeight: 24, paddingVertical: 12 },
  input: {
    color: Colors.text.primary, fontFamily: "DMSans_400Regular", fontSize: 16,
    minHeight: 160, maxHeight: 320, padding: 16, backgroundColor: Colors.bg.card, borderRadius: 12,
  },
  button: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  action: { color: Colors.accent.light, fontFamily: "DMSans_500Medium", fontSize: 16 },
  disabled: { opacity: 0.5 },
});
