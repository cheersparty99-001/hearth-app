import { allowEmberSharing, canShareWithEmber } from "../../lib/consent";
import { mentionsSelfHarm } from "../../lib/crisis";
import { createChatScroll } from "../../lib/chatScroll";
import { isMusicCrisis, isMusicRefusal, musicTimeLimit, recommendMusic } from "../../lib/musicRecommendation";
import { TRACKS, formatTrackDuration } from "../../lib/meditationTracks";
import { requestMeditation } from "../../lib/meditationRequest";
import { useReducedMotion } from "../../lib/motion";
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  Pressable,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabase";
import { loadHistory, loadMemoryMessages, saveMemory, type Memory } from "../../lib/history";
import {
  EmberError,
  MAX_MESSAGE_LENGTH,
  chatWithEmberStream,
  updateMemory,
  type EmberContext,
} from "../../lib/claude";

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
  failed?: boolean;
  music?: { userId: string; trackId: number; reason: string };
}

const WELCOME: Msg = {
  id: "welcome",
  role: "assistant",
  content: "I'm here for you. How are you feeling today?",
  createdAt: new Date(),
};

type QuickAction = {
  label: string;
  prompt: string;
};

const QUICK_ACTIONS: QuickAction[] = [
  {
    label: "Reflect",
    prompt: "Help me reflect on what I'm carrying today.",
  },
  {
    label: "Encourage me",
    prompt: "I could use some encouragement right now.",
  },
  {
    label: "Help me calm",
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

// Keep the suggestion in the view only. Never include it in chat history or memory.
function withMusic(messages: Msg[], userId: string, requested = false): Msg[] {
  const reply = messages.at(-1);
  if (!reply || reply.role !== "assistant" || reply.failed || !reply.content.trim() || reply.music) {
    return messages;
  }
  const user = messages.at(-2);
  if (reply.id !== "welcome" && (user?.role !== "user" || !user.content.trim())) return messages;
  const previous = messages.at(-4);
  if (requested && previous?.role === "user" && (isMusicCrisis(previous.content) || isMusicRefusal(previous.content))) {
    return messages;
  }
  const request = /[\u3400-\u9fff]/.test(user?.content ?? "") ? "推荐音乐" : "Recommend music";
  const text = requested ? request : user?.content;
  if (!text) return messages;
  const context = requested ? user : previous;
  const suggestion = recommendMusic(text, context?.role === "user" ? context.content : undefined, TRACKS);
  if (!suggestion) return messages;
  return [...messages.slice(0, -1), { ...reply, music: { userId, ...suggestion } }];
}

function showImmediateSupport(chinese: boolean) {
  Alert.alert(
    chinese ? "请及时寻求帮助" : "Get immediate support",
    chinese
      ? "如果你有伤害自己的可能或正面临危险，请立即联系当地紧急救援服务，并请信任的人陪伴你。"
      : "If you may hurt yourself or are in immediate danger, call your local emergency services now. Reach out to someone you trust who can stay with you."
  );
}

function explainUnavailableMusic(messages: Msg[]) {
  const text = messages.at(-2)?.content ?? "";
  const previous = messages.at(-4)?.content ?? "";
  const chinese = /[\u3400-\u9fff]/.test(text);
  if (isMusicCrisis(text) || isMusicCrisis(previous)) {
    showImmediateSupport(chinese);
    return;
  }
  const shortest = Math.min(...TRACKS.map(track => track.durationSeconds));
  if (!isMusicRefusal(text) && musicTimeLimit(text) < shortest) {
    const duration = formatTrackDuration(shortest);
    Alert.alert(chinese
      ? `最短的曲目也需要 ${duration}，超出了你指定的时间。`
      : `The shortest track is ${duration}, longer than the time you mentioned.`);
    return;
  }
  Alert.alert(chinese
    ? "这次先不推荐。你可以在冥想页自由选择曲目。"
    : "No suggestion for this conversation. You can choose a track in Meditate.");
}

function MusicCard({ music }: { music: NonNullable<Msg["music"]> }) {
  const track = TRACKS.find(item => item.id === music.trackId);
  if (!track) return null;
  const duration = formatTrackDuration(track.durationSeconds);
  return (
    <View style={styles.musicCard}>
      <Text style={styles.musicReason}>{music.reason}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Play ${track.title}, ${duration}`}
        style={styles.musicPlay}
        onPress={() => {
          Keyboard.dismiss();
          requestMeditation(music.userId, track.id);
          router.navigate("/(tabs)/meditation");
        }}
      >
        <Ionicons name="play-circle" color={Colors.accent.light} size={28} />
        <Text style={styles.musicTitle}>{track.title}</Text>
        <Text style={styles.musicReason}>{duration}</Text>
      </Pressable>
    </View>
  );
}

// Only render complete emphasis pairs. Streaming fragments and saved text stay intact.
function renderReply(content: string) {
  const parts: React.ReactNode[] = [];
  let start = 0;
  const emphasis = /(^|[^*\\])(\*\*?)([^\s*](?:[^*\n]*[^\s*])?)\2(?!\*)/g;
  for (const match of content.matchAll(emphasis)) {
    const offset = match.index + match[1].length;
    parts.push(content.slice(start, offset));
    parts.push(
      <Text key={offset} style={match[2] === "**" ? styles.bold : styles.italic}>
        {match[3]}
      </Text>
    );
    start = match.index + match[0].length;
  }
  parts.push(content.slice(start));
  return parts;
}

const MessageRow = React.memo(function MessageRow({ item }: { item: Msg }) {
  const assistant = item.role === "assistant";
  return (
    <View style={assistant ? styles.emberRow : styles.userRow}>
      {item.content === "" ? (
        <ActivityIndicator accessibilityLabel="Ember is replying" color={Colors.secondary} />
      ) : (
        <>
          <Text selectable style={styles.bubbleText}>
            {assistant ? renderReply(item.content) : item.content}
          </Text>
          {item.music && <MusicCard music={item.music} />}
          {item.id !== "welcome" && (
            <Text style={styles.timestamp}>{formatTime(item.createdAt)}</Text>
          )}
        </>
      )}
    </View>
  );
});

const renderItem = ({ item }: { item: Msg }) => <MessageRow item={item} />;
const messageKey = (item: Msg) => item.id;

export default function Chat() {
  const { user } = useAuth();
  return user ? <Conversation key={user.id} userId={user.id} email={user.email} /> : null;
}

function Conversation({ userId, email }: { userId: string; email?: string }) {
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const active = useRef(false);
  const busy = useRef(false);
  const [messages, setMessages] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<FlatList<Msg>>(null);
  const reducedMotion = useReducedMotion();
  const reduceMotionRef = useRef(reducedMotion);
  const [scroll] = useState(() => createChatScroll(animated => {
    listRef.current?.scrollToEnd({ animated: animated && !reduceMotionRef.current });
  }));
  const replyFrame = useRef<number | undefined>(undefined);

  // Per-user context Ember is given each turn (name + wellness profile + memory)
  const contextRef = useRef<EmberContext>({});
  const memoryRef = useRef<Memory | null>(null);
  const memoryAvailable = useRef(false);
  const turnsRef = useRef(0);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    (async () => {
      const [profileResult, history, insightResult] = await Promise.all([
        supabase.from("profiles").select("name").eq("id", userId).maybeSingle(),
        loadHistory(supabase, userId),
        supabase
          .from("insights")
          .select("pattern_title, pattern_body, strengths, growth")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (cancelled) return;
      if (profileResult.error || insightResult.error || history.memoryError) {
        Alert.alert("Some context is unavailable", "Ember may have less context for this conversation.");
      }
      const prof = profileResult.data;
      const ins = insightResult.data;
      memoryAvailable.current = !history.memoryError;
      turnsRef.current = history.turns;
      const loaded: Msg[] = history.messages.map((d) => ({
        id: d.id,
        role: d.role as "user" | "assistant",
        content: d.content,
        createdAt: new Date(d.created_at),
      }));
      setMessages([WELCOME, ...loaded]);

      // New profiles are seeded with the email prefix. Only share a distinct display name.
      const displayName = prof?.name?.trim();
      const name = displayName && !displayName.includes("@") &&
        displayName.toLowerCase() !== email?.split("@")[0].toLowerCase()
        ? displayName
        : undefined;
      let profile = "";
      if (ins) {
        const strengths = Array.isArray(ins.strengths)
          ? (ins.strengths as string[]).join(", ")
          : "";
        profile = `${ins.pattern_title ?? ""}: ${ins.pattern_body ?? ""}`.trim();
        if (strengths) profile += ` Strengths: ${strengths}.`;
        if (ins.growth) profile += ` Growth focus: ${ins.growth}`;
      }
      memoryRef.current = history.memory;
      contextRef.current = { name, profile, memory: history.memory?.summary ?? "" };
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
  }, [userId, email, loadAttempt]);

  useEffect(() => {
    reduceMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  useEffect(() => () => {
    scroll.cancelPending();
    if (replyFrame.current !== undefined) cancelAnimationFrame(replyFrame.current);
  }, [scroll]);

  const send = async (text: string, approved = false) => {
    const trimmed = text.trim();
    if (!trimmed || loading || busy.current || !active.current) return;
    if (mentionsSelfHarm(trimmed)) {
      showImmediateSupport(/[\u3400-\u9fff]/.test(trimmed));
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      Alert.alert("Message too long", new EmberError(413).message);
      return;
    }
    busy.current = true;
    setSending(true);
    try {
      if (approved) await allowEmberSharing(userId);
      if (!await canShareWithEmber(userId)) {
        if (active.current && !approved) {
          Alert.alert(
            "Share with Anthropic?",
            "To reply and update Ember’s memory, Anthropic receives your message, recent conversation and any available display name, wellness profile and memory summary. You can stop sharing in Profile.",
            [
              { text: "Not now", style: "cancel" },
              { text: "Allow and send", onPress: () => send(trimmed, true) },
            ]
          );
        }
        busy.current = false;
        setSending(false);
        return;
      }
    } catch {
      if (active.current) Alert.alert("Could not check sharing permission", "Please try again.");
      busy.current = false;
      setSending(false);
      return;
    }
    if (!active.current) {
      busy.current = false;
      return;
    }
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
    scroll.sent();
    setMessages((m) => {
      const last = m.at(-1);
      if (!last?.music) return [...m, userMsg];
      return [...m.slice(0, -1), { ...last, music: undefined }, userMsg];
    });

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
      if (!active.current) return;
      let acc = "";
      const reply = await chatWithEmberStream(
        history,
        (chunk) => {
          acc += chunk;
          if (!active.current || replyFrame.current !== undefined) return;
          replyFrame.current = requestAnimationFrame(() => {
            replyFrame.current = undefined;
            if (active.current) setAssistant(acc);
          });
        },
        contextRef.current,
        userId
      );
      if (replyFrame.current !== undefined) {
        cancelAnimationFrame(replyFrame.current);
        replyFrame.current = undefined;
      }
      setAssistant(reply);

      let replyTime: string;
      try {
        const { data, error } = await supabase.from("chat_messages")
          .insert({ user_id: userId, role: "assistant", content: reply })
          .select("created_at")
          .single();
        if (error || !data?.created_at) throw new Error();
        replyTime = data.created_at;
      } catch {
        if (active.current) {
          Alert.alert("Reply may be missing from history", "Copy it before leaving this conversation.");
        }
        return;
      }

      if (!active.current) return;
      setMessages(m => withMusic(m, userId));
      turnsRef.current += 1;
      if (turnsRef.current >= 4 && active.current && memoryAvailable.current) {
        try {
          const recent = await loadMemoryMessages(supabase, userId, replyTime);
          if (!await canShareWithEmber(userId) || !active.current) return;
          const previous = memoryRef.current;
          const summary = await updateMemory(recent, previous?.summary ?? "", userId);
          if (!active.current) return;
          // An unchanged summary still covers the newly saved replies.
          if (!await saveMemory(supabase, userId, previous, summary, replyTime)) {
            memoryAvailable.current = false;
            if (active.current) {
              Alert.alert("Memory changed", "Reopen this conversation to refresh Ember’s memory.");
            }
            return;
          }
          memoryRef.current = { summary, updated_at: replyTime };
          contextRef.current = { ...contextRef.current, memory: summary };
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
      if (replyFrame.current !== undefined) {
        cancelAnimationFrame(replyFrame.current);
        replyFrame.current = undefined;
      }
      busy.current = false;
      setSending(false);
    }
  };

  const disabled = loading || sending;
  const sendDisabled = disabled || !input.trim();
  const last = messages.at(-1);
  const musicDisabled = disabled || loadFailed || last?.role !== "assistant" || !!last.failed;
  const showMusic = () => {
    if (musicDisabled || busy.current) return;
    const next = withMusic(messages, userId, true);
    if (!next.at(-1)?.music) {
      explainUnavailableMusic(messages);
      return;
    }
    Keyboard.dismiss();
    scroll.sent();
    setMessages(next);
    scroll.layoutChanged();
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.header}>
          <Ionicons name="flame" size={20} color={Colors.accent.light} />
          <Text accessibilityRole="header" style={styles.headerName}>Ember</Text>
          <Text style={styles.headerRole}>AI companion</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Suggest music"
            accessibilityState={{ disabled: musicDisabled }}
            disabled={musicDisabled}
            onPress={showMusic}
            style={[styles.musicButton, musicDisabled && styles.sendDisabled]}
          >
            <Ionicons name="musical-notes-outline" size={21} color={Colors.secondary} />
          </Pressable>
        </View>

        <KeyboardAvoidingView
          style={styles.body}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {loadFailed || loading ? (
            <View style={styles.loadingArea}>
              {loadFailed ? (
                <Pressable
                  accessibilityRole="button"
                  style={styles.quickBtn}
                  onPress={() => setLoadAttempt(n => n + 1)}
                >
                  <Text style={styles.quickLabel}>Could not load messages. Tap to retry.</Text>
                </Pressable>
              ) : (
                <ActivityIndicator accessibilityLabel="Loading messages" color={Colors.secondary} />
              )}
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={messageKey}
              contentContainerStyle={styles.list}
              renderItem={renderItem}
              onLayout={scroll.layoutChanged}
              onContentSizeChange={scroll.layoutChanged}
              onScrollBeginDrag={scroll.beginDrag}
              onScroll={scroll.onScroll}
              onScrollEndDrag={scroll.endDrag}
              onMomentumScrollBegin={scroll.beginMomentum}
              onMomentumScrollEnd={scroll.endMomentum}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled"
            />
          )}

          <View style={styles.bottomArea}>
            <View style={styles.quickActions}>
              {QUICK_ACTIONS.map((a) => (
                <Pressable
                  key={a.label}
                  style={styles.quickBtn}
                  onPress={() => send(a.prompt)}
                  accessibilityRole="button"
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                >
                  <Text style={styles.quickLabel}>{a.label}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.inputShell}>
              <Text style={styles.disclaimer}>
                In immediate danger? Contact local emergency services.
              </Text>
              <View style={styles.inputBar}>
                <TextInput
                  style={styles.input}
                  placeholder="Message Ember..."
                  accessibilityLabel="Message Ember"
                  placeholderTextColor={Colors.text.muted}
                  value={input}
                  onChangeText={setInput}
                  multiline
                  editable={!disabled}
                />
                <Pressable
                  style={[
                    styles.sendBtn,
                    sendDisabled && styles.sendDisabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Send message"
                  accessibilityState={{ disabled: sendDisabled }}
                  disabled={sendDisabled}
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
    minHeight: 60,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSoft,
  },
  headerName: {
    color: Colors.text.primary,
    fontSize: 24,
    lineHeight: 32,
    fontFamily: "Literata_600SemiBold",
  },
  headerRole: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
    flexShrink: 1,
  },
  musicButton: {
    marginLeft: "auto",
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  musicCard: {
    marginTop: 12,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 4,
    borderRadius: 14,
    backgroundColor: Colors.bg.card,
  },
  musicReason: {
    color: Colors.text.secondary,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: "DMSans_400Regular",
  },
  musicPlay: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    minHeight: 48,
    paddingVertical: 8,
  },
  musicTitle: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 15,
    lineHeight: 21,
    fontFamily: "DMSans_600SemiBold",
  },
  body: { flex: 1 },
  loadingArea: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  list: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    gap: 24,
  },
  emberRow: {
    alignSelf: "flex-start",
    maxWidth: "95%",
  },
  userRow: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    backgroundColor: Colors.chatBubbleUser,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleText: {
    color: Colors.text.primary,
    fontSize: 16,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
  bold: { fontFamily: "DMSans_600SemiBold" },
  italic: { fontStyle: "italic" },
  timestamp: {
    color: Colors.text.secondary,
    fontSize: 12,
    fontFamily: "DMSans_400Regular",
    marginTop: 4,
    alignSelf: "flex-end",
  },
  bottomArea: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderSoft,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  quickActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 8,
    justifyContent: "space-around",
  },
  quickBtn: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: "100%",
    paddingHorizontal: 4,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 1,
  },
  quickLabel: {
    color: Colors.secondary,
    fontSize: 14,
    fontFamily: "DMSans_500Medium",
    textAlign: "center",
  },
  inputShell: {
    gap: 8,
  },
  disclaimer: {
    color: Colors.text.secondary,
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
  },
  inputBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.bg.secondary,
    borderRadius: 14,
    paddingLeft: 14,
    paddingRight: 4,
    paddingVertical: 4,
    gap: 8,
  },
  input: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
    paddingVertical: 8,
    minHeight: 44,
    maxHeight: 120,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: Colors.accent.light,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDisabled: { opacity: 0.5 },
});
