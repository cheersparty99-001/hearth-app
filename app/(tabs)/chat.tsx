import { allowEmberSharing, canShareWithEmber } from "../../lib/consent";
import { checkInsEnabled, checkInText, localDay, skippedToday, skipToday } from "../../lib/emberCheckIn";
import { detectMode, isClosing, nextTrack, type EmberMode } from "../../lib/emberActions";
import { ClosingActions, ModeButtons, MusicFeedback } from "../../components/EmberActions";
import { createChatScroll } from "../../lib/chatScroll";
import { isMusicCrisis, isMusicRefusal, isMusicRequest, musicTimeLimit, recommendMusic } from "../../lib/musicRecommendation";
import { TRACKS, formatTrackDuration } from "../../lib/meditationTracks";
import { requestMeditation } from "../../lib/meditationRequest";
import { useReducedMotion } from "../../lib/motion";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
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
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabase";
import { changeMemory, readMemory, filterContext, loadCheckInMessages, loadHistory, loadMemoryMessages, saveMemory, type Memory } from "../../lib/history";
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
  report?: () => void;
  created_at?: string;
  music?: { userId: string; trackId: number; reason: string; limit: number; liked?: boolean; onSwap: () => void; onLike: () => void };
}

const WELCOME: Msg = {
  id: "welcome",
  role: "assistant",
  content: "I'm here for you. How are you feeling today?",
  createdAt: new Date(),
};

function formatTime(d: Date): string {
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const h = hours % 12 || 12;
  const m = minutes.toString().padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  return `${h}:${m} ${ampm}`;
}

// Visible history survives a reset, but it cannot drive new actions.
function currentMessages(messages: Msg[], memory: Memory | null): Msg[] {
  if (!memory?.context_after) return messages;
  return filterContext(messages.filter(
    (item): item is Msg & { created_at: string } => !!item.created_at
  ), memory);
}

// Keep the suggestion in the view only. Never include it in chat history or memory.
function withMusic(messages: Msg[], userId: string, feedback: {
  onSwap: () => void;
  onLike: () => void;
  excluded: number[];
  liked?: number;
}, requested = false): Msg[] {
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
  const suggestion = recommendMusic(text, context?.role === "user" ? context.content : undefined, TRACKS, feedback.excluded);
  if (!suggestion) return messages;
  const preferred = feedback.liked;
  const previousTrack = TRACKS.find(track => track.id === preferred);
  if (previousTrack && !feedback.excluded.includes(previousTrack.id) &&
      previousTrack.durationSeconds <= suggestion.limit && requested &&
      suggestion.trackId === 5 && !isMusicRequest(user?.content ?? "")) {
    suggestion.trackId = previousTrack.id;
    suggestion.reason = /[\u3400-\u9fff]/.test(text) ? "你刚才觉得这首适合你。" : "You liked this track earlier.";
  }
  return [...messages.slice(0, -1), { ...reply, music: { userId, ...suggestion, onSwap: feedback.onSwap, onLike: feedback.onLike, liked: feedback.liked === suggestion.trackId } }];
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

function MusicCard({ music, disabled }: { music: NonNullable<Msg["music"]>; disabled: boolean }) {
  const track = TRACKS.find(item => item.id === music.trackId);
  if (!track) return null;
  const duration = formatTrackDuration(track.durationSeconds);
  return (
    <View style={styles.musicCard}>
      <Text style={styles.musicReason}>{music.reason}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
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
      <MusicFeedback liked={!!music.liked} onLike={music.onLike} onSwap={music.onSwap} disabled={disabled} />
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

const MessageRow = React.memo(function MessageRow({ item, disabled }: { item: Msg; disabled?: boolean }) {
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
          {item.music && <MusicCard music={item.music} disabled={!!disabled} />}
          {item.id !== "welcome" && (
            <View style={styles.messageDetails}>
              {item.report && !item.failed && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Report Ember’s reply"
                  onPress={item.report}
                  style={styles.reportButton}
                >
                  <Ionicons name="flag-outline" size={14} color={Colors.text.secondary} />
                  <Text style={styles.reportLabel}>Report</Text>
                </Pressable>
              )}
              <Text style={styles.timestamp}>{formatTime(item.createdAt)}</Text>
            </View>
          )}
        </>
      )}
    </View>
  );
});

const renderItem = ({ item }: { item: Msg }) => <MessageRow item={item} />;
const renderDisabledItem = ({ item }: { item: Msg }) => <MessageRow item={item} disabled />;
const messageKey = (item: Msg) => item.id;

export default function Chat() {
  const { user } = useAuth();
  return user ? <Conversation key={user.id} userId={user.id} email={user.email} /> : null;
}

function Conversation({ userId, email }: { userId: string; email?: string }) {
  const [loading, setLoading] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [checkIn, setCheckIn] = useState<{ text: string; day: string }>();
  const skippedDay = useRef<string | undefined>(undefined);
  const lastUserId = useRef<string | undefined>(undefined);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const active = useRef(false);
  const busy = useRef(false);
  const [messages, setMessages] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState<EmberMode | undefined>(undefined);
  const [closing, setClosing] = useState<{ chinese: boolean; summary: string } | undefined>(undefined);
  const excluded = useRef<number[]>([]);
  const liked = useRef<number | undefined>(undefined);
  const [musicNotice, setMusicNotice] = useState("");
  const sessionStart = useRef(0);
  const crisisInSession = useRef(false);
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

  const turnsRef = useRef(0);
  const reporting = useRef(new Set<string>());

  const reportReply = useCallback((messageId: string) => {
    if (!active.current) return;
    if (reporting.current.has(messageId)) {
      Alert.alert("Sending your report", "Please wait for confirmation.");
      return;
    }
    Keyboard.dismiss();
    let submitted = false;
    const submit = async (reason: "harmful" | "other") => {
      if (submitted || reporting.current.has(messageId) || !active.current) return;
      submitted = true;
      reporting.current.add(messageId);
      try {
        const { data, error } = await supabase.rpc("report_ember_reply", {
          p_user_id: userId, p_message_id: messageId, p_reason: reason,
        });
        if (error || (data !== "received" && data !== "already_reported")) throw new Error("Report unconfirmed");
        if (active.current) {
          if (data === "already_reported") Alert.alert("Already reported", "We’ve received a report for this reply.");
          else Alert.alert("Report received", "Thank you. We’ll review this reply.");
        }
      } catch {
        if (active.current) Alert.alert("Could not confirm your report", "Tap Report to try again.");
      } finally {
        reporting.current.delete(messageId);
      }
    };
    Alert.alert(
      "Report this reply?",
      "Choose a reason to send your report. The Hearth team can review this reply, including any personal details in it. Your other messages aren’t included.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Harmful or offensive", onPress: () => submit("harmful") },
        { text: "Other issue", onPress: () => submit("other") },
      ]
    );
  }, [userId]);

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
      if (history.memoryError) throw new Error("Memory unavailable");
      if (profileResult.error || insightResult.error) {
        Alert.alert("Some context is unavailable", "Ember may have less context for this conversation.");
      }
      const prof = profileResult.data;
      const ins = insightResult.data;

      turnsRef.current = history.turns;
      const loaded: Msg[] = history.messages.map((d) => ({
        id: d.id,
        role: d.role as "user" | "assistant",
        content: d.content,
        createdAt: new Date(d.created_at),
        created_at: d.created_at,
        report: d.role === "assistant" ? () => reportReply(d.id) : undefined,
      }));
      setMessages([WELCOME, ...loaded]);
      lastUserId.current = loaded.slice().reverse().find(message => message.role === "user")?.id;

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
      setMemoryEnabled(history.memory?.enabled !== false);
      contextRef.current = { name, profile: history.memory?.context_after ? undefined : profile };
      sessionStart.current = loaded.length + 1;
      crisisInSession.current = currentMessages(loaded, history.memory).slice(-4).some(m => m.role === "user" && isMusicCrisis(m.content));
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
  }, [userId, email, loadAttempt, reportReply]);

  useEffect(() => {
    reduceMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  useEffect(() => () => {
    scroll.cancelPending();
    if (replyFrame.current !== undefined) cancelAnimationFrame(replyFrame.current);
  }, [scroll]);

  // A check-in is a view-only footer. It never becomes a saved message or a model request.
  useFocusEffect(useCallback(() => {
    if (loading || loadFailed) return;
    let generation = 0;
    const hide = () => {
      generation++;
      setCheckIn(undefined);
    };
    const refresh = async (request: number) => {
      const valid = () => request === generation && !busy.current && active.current;
      if (!valid()) return;
      const current = await readMemory(supabase, userId);
      if (!valid()) return;
      if (current?.revision !== memoryRef.current?.revision) {
        setClosing(undefined);
        setMode(undefined);
        excluded.current = [];
        liked.current = undefined;
        setMusicNotice("");
        setLoadAttempt(n => n + 1);
        return;
      }
      setMemoryEnabled(current?.enabled !== false);
      const day = localDay(new Date());
      if (current?.enabled === false || skippedDay.current === day ||
          !await canShareWithEmber(userId) || !valid() || !await checkInsEnabled(userId) ||
          await skippedToday(userId, day) || !valid()) return;
      const recent = await loadCheckInMessages(supabase, userId, current);
      if (!valid()) return;
      const now = new Date();
      const text = checkInText(recent, now);
      if (!text || localDay(now) !== day) return;
      if (recent.length && recent.at(-1)?.id !== lastUserId.current) {
        // Keep the user's reply to the check-in in the same context they see on screen.
        setLoadAttempt(n => n + 1);
        return;
      }
      const latest = await readMemory(supabase, userId);
      if (!valid() || latest?.enabled === false || latest?.revision !== current?.revision ||
          !await canShareWithEmber(userId) || !valid() || skippedDay.current === day) return;
      if (localDay(new Date()) === day) setCheckIn({ day, text });
    };
    const open = () => {
      hide();
      refresh(generation).catch(() => {
        // A failed optional check-in must not change the user's memory settings.
      });
    };
    if (AppState.currentState === "active" || AppState.currentState == null) open();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") open();
      else hide();
    });
    return () => {
      hide();
      subscription.remove();
    };
  }, [userId, loading, loadFailed]));

  const dismissCheckIn = async () => {
    if (!checkIn) return;
    skippedDay.current = checkIn.day;
    setCheckIn(undefined);
    try {
      await skipToday(userId, checkIn.day);
    } catch {
      if (active.current) Alert.alert("Could not save your choice", "This check-in is hidden for this session.");
    }
  };

  const activeMusic = useRef<Msg["music"]>(undefined);
  useEffect(() => {
    activeMusic.current = messages.at(-1)?.music;
    if (activeMusic.current?.liked) liked.current = activeMusic.current.trackId;
  }, [messages]);
  const feedback = {
    liked: liked.current,
    excluded: excluded.current,
    onLike: () => {
      if (busy.current) return;
      if (activeMusic.current?.liked) liked.current = undefined;
      setMessages(current => {
        const last = current.at(-1);
        if (!last?.music) return current;
        const music = last.music;
        return [...current.slice(0, -1), { ...last, music: { ...music, liked: !music.liked } }];
      });
    },
    onSwap: () => {
      if (busy.current) return;
      const music = activeMusic.current;
      if (!music) return;
      const next = nextTrack(TRACKS, [...excluded.current, music.trackId], music.limit);
      const chinese = /[\u3400-\u9fff]/.test(music.reason);
      if (next === undefined) {
        setMusicNotice(chinese ? "没有其他符合时长的曲目了。" : "No other tracks fit your time limit.");
        return;
      }
      excluded.current.push(music.trackId);
      if (liked.current === music.trackId) liked.current = undefined;
      setMusicNotice("");
      setMessages(current => {
        const last = current.at(-1);
        if (!last?.music || last.music.trackId !== music.trackId) return current;
        return [...current.slice(0, -1), { ...last, music: {
          ...music, trackId: next, liked: liked.current === next,
          reason: chinese ? "换一首纯音乐，给自己一点时间。" : "Another instrumental track for a quiet moment.",
        } }];
      });
    },
  };

  const closeConversation = (chinese: boolean) => {
    const recent = currentMessages(messages.slice(sessionStart.current), memoryRef.current);
    if (crisisInSession.current) {
      showImmediateSupport(chinese);
      return;
    }
    const lastUser = recent.slice().reverse().find(m => m.role === "user");
    if (checkIn) void dismissCheckIn();
    Keyboard.dismiss();
    setMode(undefined);
    setMessages(m => m.map(item => item.music ? { ...item, music: undefined } : item));
    setClosing({ chinese, summary: lastUser?.content ?? "" });
    setMusicNotice("");
    scroll.sent();
    scroll.layoutChanged();
  };

  const saveClosing = async (text: string) => {
    if (busy.current || !active.current || memoryRef.current?.enabled === false) {
      throw new Error("Memory is unavailable.");
    }
    const next = await changeMemory(supabase, userId, memoryRef.current, "note", text);
    if (!active.current) return;
    memoryRef.current = next;
    turnsRef.current = 0;
  };

  const send = async (text: string, approved = false) => {
    const trimmed = text.trim();
    if (!trimmed || loading || busy.current || !active.current || closing) return;
    if (isClosing(trimmed)) {
      setInput("");
      closeConversation(/[\u3400-\u9fff]/.test(trimmed));
      return;
    }
    if (isMusicCrisis(trimmed)) {
      crisisInSession.current = true;
      setMessages(m => m.map(item => item.music ? { ...item, music: undefined } : item));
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
    const selectedMode = detectMode(trimmed) ?? mode;
    try {
      const current = await readMemory(supabase, userId);
      if (!active.current) {
        busy.current = false;
        return;
      }
      if (current?.revision !== memoryRef.current?.revision) {
        turnsRef.current = 0;
        sessionStart.current = messages.length;
        excluded.current = [];
        liked.current = undefined;
      }
      memoryRef.current = current;
      setMemoryEnabled(current?.enabled !== false);
      if (current?.context_after) contextRef.current = { name: contextRef.current.name };
      const { data, error } = await supabase.from("chat_messages")
        .insert({ user_id: userId, role: "user", content: trimmed, memory_revision: current?.revision ?? 0 })
        .select("id, created_at")
        .single();
      if (error || !data) throw new Error("Message save failed");
      userMsg = {
        id: data.id,
        role: "user",
        content: trimmed,
        createdAt: new Date(data.created_at),
        created_at: data.created_at,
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
    setMode(selectedMode);
    lastUserId.current = userMsg.id;
    setCheckIn(undefined);
    setMusicNotice("");
    scroll.sent();
    setMessages((m) => {
      const last = m.at(-1);
      if (!last?.music) return [...m, userMsg];
      return [...m.slice(0, -1), { ...last, music: undefined }, userMsg];
    });

    const current = memoryRef.current;
    const history = currentMessages([...messages, userMsg], current)
      .filter(m => m.id !== "welcome" && !m.failed)
      .map((m) => ({ role: m.role, content: m.content }));

    // Add an empty assistant bubble that fills in as tokens stream.
    const assistantId = `e-${userMsg.id}`;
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
        {
          ...contextRef.current,
          mode: selectedMode,
          revision: current?.revision ?? 0,
          memory: current?.enabled === false ? undefined : current?.summary ?? undefined,
        },
        userId
      );
      if (replyFrame.current !== undefined) {
        cancelAnimationFrame(replyFrame.current);
        replyFrame.current = undefined;
      }
      const latest = await readMemory(supabase, userId);
      if (!active.current || (latest?.revision ?? 0) !== (current?.revision ?? 0)) {
        throw new EmberError(409);
      }
      setAssistant(reply);
      let replyTime: string;
      let replyId: string;
      try {
        const { data, error } = await supabase.from("chat_messages")
          .insert({ user_id: userId, role: "assistant", content: reply, memory_revision: current?.revision ?? 0 })
          .select("id, created_at")
          .single();
        if (error?.code === "40001") throw new EmberError(409);
        if (error || !data?.id || !data.created_at) throw new Error();
        replyId = data.id;
        replyTime = data.created_at;
      } catch (e) {
        if (e instanceof EmberError) throw e;
        if (active.current) {
          Alert.alert("Reply may be missing from history", "Copy it before leaving this conversation.");
        }
        return;
      }

      if (!active.current) return;
      setMessages(m => {
        const saved = m.map(item => item.id === assistantId
          ? { ...item, created_at: replyTime, report: () => reportReply(replyId) }
          : item);
        if (crisisInSession.current || (selectedMode && selectedMode !== "relax" && !isMusicRequest(trimmed))) return saved;
        const eligible = currentMessages(saved, current);
        const card = withMusic(eligible, userId, feedback).at(-1);
        return card?.id === assistantId ? [...saved.slice(0, -1), card] : saved;
      });
      turnsRef.current += 1;
      if (turnsRef.current >= 4 && active.current && current?.enabled !== false) {
        try {
          const recent = await loadMemoryMessages(supabase, userId, replyTime, current);
          if (!await canShareWithEmber(userId) || !active.current) return;
          const previous = current;
          const summary = await updateMemory(recent, previous?.summary ?? "", userId, current?.revision ?? 0);
          if (!active.current) return;
          // An unchanged summary still covers the newly saved replies.
          if (!await saveMemory(supabase, userId, previous, summary, replyTime)) {
            const refreshed = await readMemory(supabase, userId);
            if (active.current) {
              setMemoryEnabled(refreshed?.enabled !== false);
              if (refreshed?.revision !== previous?.revision) {
                sessionStart.current = messages.length + 2;
                setMessages(items => items.map(item => item.music ? { ...item, music: undefined } : item));
                contextRef.current = { name: contextRef.current.name };
                excluded.current = [];
                liked.current = undefined;
              }
              memoryRef.current = refreshed;
              turnsRef.current = 0;
              Alert.alert("Memory changed", "Ember will use your latest memory settings.");
            }
            return;
          }
          memoryRef.current = { enabled: true, revision: 0, context_after: null, ...previous, summary, updated_at: replyTime };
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

  const disabled = loading || sending || loadFailed || !!closing;
  const sendDisabled = disabled || !input.trim();
  const last = messages.at(-1);
  const musicDisabled = disabled || last?.role !== "assistant" || !!last.failed ||
    (memoryRef.current?.context_after != null && !currentMessages(messages, memoryRef.current).length);
  const showMusic = () => {
    if (musicDisabled || busy.current) return;
    if (crisisInSession.current) {
      showImmediateSupport(/[\u3400-\u9fff]/.test(messages.at(-2)?.content ?? ""));
      return;
    }
    const eligible = currentMessages(messages, memoryRef.current);
    if (!eligible.length) {
      Alert.alert("Start a new conversation", "Send a message or choose a track in Meditate.");
      return;
    }
    const next = withMusic(eligible, userId, feedback, true);
    if (!next.at(-1)?.music) {
      explainUnavailableMusic(eligible);
      return;
    }
    Keyboard.dismiss();
    scroll.sent();
    const card = next.at(-1);
    if (card && card.id === last?.id) setMessages([...messages.slice(0, -1), card]);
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
          <Pressable accessibilityRole="button" accessibilityLabel="End conversation"
            disabled={disabled} style={styles.musicButton}
            onPress={() => closeConversation(/[\u3400-\u9fff]/.test(messages.at(-2)?.content ?? ""))}>
            <Ionicons name="checkmark-circle-outline" size={22} color={Colors.secondary} />
          </Pressable>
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
              ListFooterComponent={closing ? (
                <View>
                  <Text style={styles.bubbleText}>
                    {closing.chinese ? "好，今天就到这里。你可以随时回来。" : "We can leave it here. I’m here whenever you’re ready."}
                  </Text>
                  <ClosingActions
                    key={closing.summary}
                    chinese={closing.chinese}
                    summary={closing.summary}
                    onSave={saveClosing}
                    onResume={() => {
                      setClosing(undefined);
                      excluded.current = [];
                      liked.current = undefined;
                      sessionStart.current = messages.length;
                    }}
                    memoryEnabled={memoryEnabled}
                    disabled={sending}
                  />
                </View>
              ) : checkIn && !sending ? (
                <View style={styles.emberRow}>
                  <Text style={styles.bubbleText}>{checkIn.text}</Text>
                  <Pressable onPress={dismissCheckIn} accessibilityRole="button" style={styles.quickBtn}>
                    <Text style={styles.quickLabel}>Not today</Text>
                  </Pressable>
                </View>
              ) : undefined}
              keyExtractor={messageKey}
              contentContainerStyle={styles.list}
              renderItem={disabled ? renderDisabledItem : renderItem}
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
            {!closing && (
              <ModeButtons mode={mode} disabled={disabled} onSelect={value => {
                setMode(value);
                if (value === "listen") {
                  setMusicNotice("");
                  setMessages(items => items.map(item => item.music ? { ...item, music: undefined } : item));
                }
              }} />
            )}
            {!!musicNotice && <Text style={styles.musicReason}>{musicNotice}</Text>}
            {!closing && (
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
            )}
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
    flex: 1,
  },
  musicButton: {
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
  messageDetails: { flexDirection: "row", alignItems: "center", gap: 12, alignSelf: "flex-end" },
  reportButton: { minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", gap: 5 },
  reportLabel: { color: Colors.text.secondary, fontFamily: "DMSans_500Medium", fontSize: 13 },
  timestamp: {
    color: Colors.text.secondary,
    fontSize: 12,
    fontFamily: "DMSans_400Regular",
  },
  bottomArea: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderSoft,
    paddingHorizontal: 16,
    paddingBottom: 12,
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
