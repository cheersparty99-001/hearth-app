import { mentionsSelfHarm } from "../../lib/crisis";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  Image,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabase";
import { loadHistory } from "../../lib/history";
import {
  EmberError,
  MAX_MESSAGE_LENGTH,
  chatWithEmberStream,
  updateMemory,
  type EmberContext,
} from "../../lib/claude";

type IoniconName = React.ComponentProps<typeof Ionicons>["name"];

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
  failed?: boolean;
}

const WELCOME: Msg = {
  id: "welcome",
  role: "assistant",
  content: "I'm here for you. How are you feeling today?",
  createdAt: new Date(),
};

type QuickAction = {
  label: string;
  icon: IoniconName;
  iconColor: string;
  prompt: string;
};

const QUICK_ACTIONS: QuickAction[] = [
  {
    label: "Reflect",
    icon: "body",
    iconColor: "#aecfa8",
    prompt: "Help me reflect on what I'm carrying today.",
  },
  {
    label: "Encourage Me",
    icon: "heart",
    iconColor: "#ffb876",
    prompt: "I could use some encouragement right now.",
  },
  {
    label: "Help Me Calm",
    icon: "leaf",
    iconColor: "#fcba65",
    prompt: "Help me find calm. Let's breathe together.",
  },
];

function formatTime(d: Date): string {
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const h = hours % 12 || 12;
  const m = minutes.toString().padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  return `${h}:${m} ${ampm}`;
}

export default function Chat() {
  const { user } = useAuth();
  return user ? <Conversation key={user.id} userId={user.id} email={user.email} /> : null;
}

function Conversation({ userId, email }: { userId: string; email?: string }) {
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const fallbackName = useRef(email?.split("@")[0] || "");
  const active = useRef(false);
  const busy = useRef(false);
  const [messages, setMessages] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<FlatList<Msg>>(null);

  // Per-user context Ember is given each turn (name + wellness profile + memory)
  const contextRef = useRef<EmberContext>({});
  const memoryRef = useRef<string>("");
  const memoryAvailable = useRef(false);
  const turnsRef = useRef(0);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    (async () => {
      const [profileResult, history, insightResult, memoryResult] = await Promise.all([
        supabase.from("profiles").select("name").eq("id", userId).maybeSingle(),
        loadHistory(supabase, userId),
        supabase
          .from("insights")
          .select("pattern_title, pattern_body, strengths, growth")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("user_memory")
          .select("summary")
          .eq("user_id", userId)
          .maybeSingle(),
      ]);

      if (cancelled) return;
      if (profileResult.error || insightResult.error || memoryResult.error) {
        Alert.alert("Some context is unavailable", "Ember may have less context for this conversation.");
      }
      const prof = profileResult.data;
      const ins = insightResult.data;
      const mem = memoryResult.data;
      memoryAvailable.current = !memoryResult.error;
      turnsRef.current = history.turns;
      const loaded: Msg[] = history.messages.map((d) => ({
        id: d.id,
        role: d.role as "user" | "assistant",
        content: d.content,
        createdAt: new Date(d.created_at),
      }));
      setMessages([WELCOME, ...loaded]);

      const name = prof?.name || fallbackName.current;
      let profile = "";
      if (ins) {
        const strengths = Array.isArray(ins.strengths)
          ? (ins.strengths as string[]).join(", ")
          : "";
        profile = `${ins.pattern_title ?? ""}: ${ins.pattern_body ?? ""}`.trim();
        if (strengths) profile += ` Strengths: ${strengths}.`;
        if (ins.growth) profile += ` Growth focus: ${ins.growth}`;
      }
      const memory = mem?.summary ?? "";
      memoryRef.current = memory;
      contextRef.current = { name, profile, memory };
      setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setLoadFailed(true);
      }
    });
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [userId, loadAttempt]);

  useEffect(() => {
    const t = setTimeout(
      () => listRef.current?.scrollToEnd({ animated: true }),
      100
    );
    return () => clearTimeout(t);
  }, [messages]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading || busy.current) return;
    if (mentionsSelfHarm(trimmed)) {
      Alert.alert("Get immediate support", "If you may hurt yourself or are in immediate danger, call your local emergency services now. Reach out to someone you trust who can stay with you.");
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      Alert.alert("Message too long", new EmberError(413).message);
      return;
    }
    busy.current = true;
    setSending(true);
    let userMsg: Msg;
    try {
      const { data, error } = await supabase.from("chat_messages")
        .insert({ user_id: userId, role: "user", content: trimmed })
        .select("id, created_at")
        .single();
      if (error || !data) throw new Error("Message save failed");
      userMsg = {
        id: data.id,
        role: "user",
        content: trimmed,
        createdAt: new Date(data.created_at),
      };
    } catch {
      if (active.current) {
        Alert.alert("Could not confirm your message was saved", "Check your chat history before trying again.");
      }
      busy.current = false;
      setSending(false);
      return;
    }
    if (!active.current) {
      busy.current = false;
      setSending(false);
      return;
    }
    setInput("");
    setMessages((m) => [...m, userMsg]);

    const history = [...messages, userMsg]
      .filter((m) => m.id !== "welcome" && !m.failed)
      .map((m) => ({ role: m.role, content: m.content }));

    // Add an empty assistant bubble that fills in as tokens stream.
    const assistantId = `e-${Date.now()}`;
    setMessages((m) => [
      ...m,
      { id: assistantId, role: "assistant", content: "", createdAt: new Date() },
    ]);

    const setAssistant = (content: string) =>
      setMessages((m) =>
        m.map((msg) => (msg.id === assistantId ? { ...msg, content } : msg))
      );

    try {
      let acc = "";
      const reply = await chatWithEmberStream(
        history,
        (chunk) => {
          acc += chunk;
          setAssistant(acc);
        },
        contextRef.current
      );
      setAssistant(reply);

      try {
        const { error } = await supabase.from("chat_messages")
          .insert({ user_id: userId, role: "assistant", content: reply });
        if (error) throw error;
      } catch {
        if (active.current) {
          Alert.alert("Reply may be missing from history", "Copy it before leaving this conversation.");
        }
        return;
      }

      turnsRef.current += 1;
      if (turnsRef.current >= 4 && active.current && memoryAvailable.current) {
        const recent = [...history, { role: "assistant" as const, content: reply }].slice(-12);
        try {
          const summary = await updateMemory(recent, memoryRef.current);
          if (!active.current) return;
          if (summary !== memoryRef.current) {
            const { error } = await supabase.from("user_memory").upsert({
              user_id: userId,
              summary,
              updated_at: new Date().toISOString(),
            });
            if (error) throw error;
            memoryRef.current = summary;
            contextRef.current = { ...contextRef.current, memory: summary };
          }
          turnsRef.current = 0;
        } catch {
          if (active.current) {
            Alert.alert("Memory update failed", "Your messages are saved. Ember will try again later.");
          }
        }
      }
    } catch (e) {
      const content = e instanceof EmberError ? e.message : new EmberError(503).message;
      setMessages((m) =>
        m.map((msg) => msg.id === assistantId ? { ...msg, content, failed: true } : msg)
      );
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const isLastEmber = useMemo(() => {
    if (messages.length === 0) return -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  const renderItem = ({ item, index }: { item: Msg; index: number }) => {
    if (item.role === "assistant") {
      const focus = index === isLastEmber && index === messages.length - 1;
      return (
        <View style={styles.emberRow}>
          <View style={styles.emberAvatar}>
            <Ionicons
              name="flame"
              size={16}
              color={Colors.accent.light}
            />
          </View>
          <View
            style={[
              styles.bubbleEmber,
              focus && styles.bubbleEmberFocus,
            ]}
          >
            {item.content === "" ? (
              <ActivityIndicator color={Colors.accent.light} />
            ) : (
              <>
                <Text selectable style={styles.bubbleText}>{item.content}</Text>
                <View style={styles.emberMeta}>
                  {focus && (
                    <Ionicons
                      name="heart"
                      size={12}
                      color={Colors.accent.light}
                    />
                  )}
                  <View style={{ flex: 1 }} />
                  <Text style={styles.timestamp}>
                    {formatTime(item.createdAt)}
                  </Text>
                </View>
              </>
            )}
          </View>
        </View>
      );
    }
    return (
      <View style={styles.userRow}>
        <View style={styles.bubbleUser}>
          <Text selectable style={styles.bubbleText}>{item.content}</Text>
          <View style={styles.userMeta}>
            <Text style={styles.timestamp}>
              {formatTime(item.createdAt)}
            </Text>
            <Ionicons
              name="checkmark-done"
              size={12}
              color={Colors.accent.light}
            />
          </View>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Pressable hitSlop={10}>
              <Ionicons
                name="arrow-back"
                size={24}
                color={Colors.text.primary}
              />
            </Pressable>
            <View>
              <View style={styles.headerNameRow}>
                <Ionicons
                  name="flame"
                  size={20}
                  color={Colors.accent.light}
                />
                <Text style={styles.headerName}>Ember</Text>
              </View>
              <Text style={styles.headerRole}>Your AI Companion</Text>
            </View>
          </View>
          <View style={styles.headerRight}>
            <Pressable hitSlop={10}>
              <Ionicons
                name="settings-outline"
                size={22}
                color={Colors.text.secondary}
              />
            </Pressable>
            <View style={styles.headerAvatar}>
              <Image
                source={require("../../assets/images/ember-avatar.png")}
                style={styles.headerAvatarImg}
              />
            </View>
          </View>
        </View>

        <KeyboardAvoidingView
          style={styles.body}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 0}
        >
          {loadFailed ? (
            <Pressable style={styles.quickBtn} onPress={() => setLoadAttempt(n => n + 1)}>
              <Text style={styles.quickLabel}>Could not load messages. Tap to retry.</Text>
            </Pressable>
          ) : loading ? (
            <ActivityIndicator color={Colors.accent.light} />
          ) : (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={(m) => m.id}
              contentContainerStyle={styles.list}
              renderItem={renderItem}
            />
          )}

          <View style={styles.bottomArea}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickActions}
            >
              {QUICK_ACTIONS.map((a) => (
                <Pressable
                  key={a.label}
                  style={styles.quickBtn}
                  onPress={() => send(a.prompt)}
                  disabled={loading || sending}
                >
                  <Ionicons name={a.icon} size={18} color={a.iconColor} />
                  <Text style={styles.quickLabel}>{a.label}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.inputShell}>
              <Text style={styles.disclaimer}>
                In immediate danger? Contact local emergency services.
              </Text>
              <View style={styles.inputBar}>
                <TextInput
                  style={styles.input}
                  placeholder="Message Ember..."
                  placeholderTextColor="rgba(215, 195, 179, 0.5)"
                  value={input}
                  onChangeText={setInput}
                  multiline
                  editable={!loading && !sending}
                />
                <Pressable
                  style={[
                    styles.sendBtn,
                    (!input.trim() || loading || sending) && styles.sendDisabled,
                  ]}
                  disabled={!input.trim() || loading || sending}
                  onPress={() => send(input)}
                >
                  <Ionicons
                    name="arrow-up"
                    size={20}
                    color={Colors.accent.onPrimary}
                  />
                </Pressable>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  header: {
    height: 64,
    paddingHorizontal: 24,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  headerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerName: {
    color: Colors.text.primary,
    fontSize: 24,
    lineHeight: 28,
    fontFamily: "Literata_600SemiBold",
  },
  headerRole: {
    color: Colors.text.secondary,
    fontSize: 14,
    opacity: 0.8,
    fontFamily: "DMSans_500Medium",
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  headerAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255, 184, 118, 0.2)",
    backgroundColor: Colors.bg.elevated,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  headerAvatarImg: {
    width: "100%",
    height: "100%",
  },
  body: { flex: 1 },
  list: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 24,
    gap: 32,
  },
  emberRow: {
    flexDirection: "row",
    gap: 16,
    maxWidth: "85%",
    marginBottom: 32,
  },
  userRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginBottom: 32,
  },
  emberAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.bg.secondary,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  bubbleEmber: {
    backgroundColor: Colors.chatBubbleEmber,
    borderTopWidth: 1,
    borderTopColor: "rgba(212, 232, 212, 0.05)",
    borderRadius: 12,
    borderTopLeftRadius: 0,
    padding: 16,
    flex: 1,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 15,
    shadowOffset: { width: 4, height: 4 },
  },
  bubbleEmberFocus: {
    borderWidth: 1,
    borderColor: "rgba(255, 184, 118, 0.2)",
  },
  bubbleUser: {
    backgroundColor: Colors.chatBubbleUser,
    borderTopWidth: 1,
    borderTopColor: "rgba(212, 232, 212, 0.08)",
    borderRadius: 12,
    borderTopRightRadius: 0,
    padding: 16,
    maxWidth: "85%",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 15,
    shadowOffset: { width: -4, height: 4 },
  },
  bubbleText: {
    color: Colors.text.primary,
    fontSize: 16,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
  emberMeta: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    gap: 4,
  },
  userMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    marginTop: 8,
    gap: 4,
  },
  timestamp: {
    color: Colors.text.secondary,
    fontSize: 10,
    fontFamily: "DMSans_400Regular",
  },
  bottomArea: {
    paddingBottom: 8,
  },
  quickActions: {
    paddingHorizontal: 24,
    paddingBottom: 16,
    gap: 12,
  },
  quickBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9999,
    backgroundColor: Colors.bg.low,
    borderWidth: 1,
    borderColor: "rgba(82, 68, 56, 0.3)",
  },
  quickLabel: {
    color: Colors.text.primary,
    fontSize: 14,
    fontFamily: "DMSans_500Medium",
    letterSpacing: 0.7,
  },
  inputShell: {
    backgroundColor: Colors.glassPanel,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSoft,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
  },
  disclaimer: {
    color: Colors.text.muted,
    fontSize: 10,
    lineHeight: 14,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
    marginBottom: 10,
  },
  inputBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.bg.lowest,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    minHeight: 48,
  },
  input: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
    paddingVertical: 6,
    maxHeight: 120,
  },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: Colors.accent.light,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: Colors.accent.primary,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
  sendDisabled: { opacity: 0.5 },
});
