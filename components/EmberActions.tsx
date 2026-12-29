import React, { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Colors } from "../constants/colors";
import type { EmberMode } from "../lib/emberActions";
import { useReducedMotion } from "../lib/motion";

const modes: { value: EmberMode; label: string }[] = [
  { value: "listen", label: "Just listen" },
  { value: "reflect", label: "Help me reflect" },
  { value: "relax", label: "Relax" },
];

type ActionProps = {
  label: string;
  disabled?: boolean;
  selected?: boolean;
  onPress: () => void;
};

function Action({ label, disabled = false, selected, onPress }: ActionProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, selected && styles.selected, disabled && styles.disabled]}
    >
      <Text style={[styles.label, selected && styles.selectedLabel]}>{label}</Text>
    </Pressable>
  );
}

export function ModeButtons({ mode, disabled, onSelect }: {
  mode: EmberMode | undefined;
  disabled: boolean;
  onSelect: (mode: EmberMode | undefined) => void;
}) {
  return (
    <View style={styles.row}>
      {modes.map(({ value, label }) => (
        <Action
          key={value}
          label={label}
          selected={value === mode}
          disabled={disabled}
          onPress={() => onSelect(mode === value ? undefined : value)}
        />
      ))}
    </View>
  );
}

export function MusicFeedback({ liked, disabled, onLike, onSwap }: {
  liked: boolean;
  disabled: boolean;
  onLike: () => void;
  onSwap: () => void;
}) {
  return (
    <View style={styles.row}>
      <Action label="This helps" selected={liked} disabled={disabled} onPress={onLike} />
      <Action label="Another track" disabled={disabled} onPress={onSwap} />
    </View>
  );
}

const exercise = {
  en: [
    "Look around. Find something with a colour you like.",
    "Notice a shape nearby. Follow its outline with your eyes.",
    "Find a small detail you hadn't noticed before.",
  ],
  zh: [
    "看看周围，找一种你喜欢的颜色。",
    "留意身边一个物件的形状，用目光沿着它的轮廓走一圈。",
    "找一个刚才没有留意到的小细节。",
  ],
};

export function QuietExercise({ chinese, disabled }: { chinese: boolean; disabled: boolean }) {
  const [step, setStep] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const prompts = chinese ? exercise.zh : exercise.en;
  if (step === null) {
    return <Action label="Quiet exercise" disabled={disabled} onPress={() => setStep(0)} />;
  }
  const exit = () => {
    setPaused(false);
    setStep(null);
  };
  const last = step === prompts.length - 1;
  return (
    <View style={styles.exercise}>
      <Text style={styles.body} accessibilityLiveRegion="polite">
        {paused ? (chinese ? "已暂停" : "Paused") : prompts[step]}
      </Text>
      <View style={styles.row}>
        <Action label="Exit" onPress={exit} />
        <Action label={paused ? "Resume" : "Pause"} onPress={() => setPaused(!paused)} />
        <Action
          label={last ? "Done" : "Next"}
          disabled={disabled || paused}
          onPress={last ? exit : () => setStep(step + 1)}
        />
      </View>
    </View>
  );
}

export function ClosingActions({ chinese, onResume, onSave, disabled, summary, memoryEnabled }: {
  chinese: boolean;
  onResume: () => void;
  onSave: (text: string) => Promise<void>;
  disabled: boolean;
  summary: string;
  memoryEnabled: boolean;
}) {
  const reduced = useReducedMotion();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  const open = () => {
    setDraft(summary);
    setFailed(false);
    setEditing(true);
  };
  const close = () => {
    if (busy.current) return;
    setEditing(false);
    setDraft("");
  };
  const save = async () => {
    if (disabled || !memoryEnabled || busy.current || !draft.trim()) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(draft.trim());
      setSaved(true);
      setEditing(false);
      setDraft("");
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <View style={styles.closing}>
      <View style={styles.row}>
        <Action label="Continue chatting" disabled={disabled || saving} onPress={onResume} />
        {!memoryEnabled ? (
          <Text style={styles.body}>Memory is off. You can turn it on in Profile.</Text>
        ) : saved ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">Saved to Ember memory</Text>
        ) : (
          <Action label="Remember this" disabled={disabled || saving} onPress={open} />
        )}
      </View>
      <QuietExercise chinese={chinese} disabled={disabled || saving} />
      <Modal
        visible={editing}
        transparent
        animationType={reduced ? "none" : "fade"}
        onRequestClose={close}
      >
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheet}>
            <View style={styles.card}>
              <Text accessibilityRole="header" style={styles.heading}>What should Ember remember?</Text>
              <Text style={styles.body}>
                This adds a note to Ember’s memory. You can edit or remove it in Profile.
              </Text>
              <TextInput
                accessibilityLabel="Memory note"
                style={styles.input}
                multiline
                maxLength={4000}
                value={draft}
                onChangeText={setDraft}
                editable={!saving}
                placeholder="Write a short note for next time"
                placeholderTextColor={Colors.text.muted}
              />
              {failed && (
                <Text accessibilityRole="alert" style={styles.body}>
                  Could not confirm the save. Check Ember memory in Profile before trying again.
                </Text>
              )}
              <View style={styles.row}>
                <Action label="Cancel" disabled={saving} onPress={close} />
                <Action
                  label={saving ? "Saving…" : "Save to Ember memory"}
                  disabled={disabled || !memoryEnabled || saving || !draft.trim()}
                  onPress={save}
                />
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-around",
    alignItems: "center",
    columnGap: 6,
  },
  action: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: "100%",
    paddingHorizontal: 8,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 14,
  },
  selected: { backgroundColor: Colors.bg.elevated },
  disabled: { opacity: 0.5 },
  label: {
    color: Colors.secondary,
    fontFamily: "DMSans_500Medium",
    fontSize: 14,
    textAlign: "center",
  },
  selectedLabel: { color: Colors.accent.light },
  exercise: { paddingHorizontal: 12, paddingTop: 8, backgroundColor: Colors.bg.card, borderRadius: 14 },
  closing: { gap: 4, alignItems: "center", paddingVertical: 8 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { flexGrow: 1, justifyContent: "center", padding: 20 },
  card: { padding: 20, gap: 14, backgroundColor: Colors.bg.card, borderRadius: 20 },
  heading: { color: Colors.text.primary, fontFamily: "Literata_600SemiBold", fontSize: 21 },
  body: { color: Colors.text.secondary, fontSize: 15, lineHeight: 22, fontFamily: "DMSans_400Regular" },
  input: {
    color: Colors.text.primary,
    backgroundColor: Colors.bg.secondary,
    borderRadius: 14,
    minHeight: 100,
    maxHeight: 200,
    padding: 12,
    textAlignVertical: "top",
    fontFamily: "DMSans_400Regular",
    fontSize: 16,
  },
});
