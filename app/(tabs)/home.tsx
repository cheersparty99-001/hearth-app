import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../../constants/colors";
import { QUESTIONS, DAILY_REFLECTION } from "../../constants/questions";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabase";

function greetingForHour(h: number): string {
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  return "evening";
}

export default function Home() {
  const router = useRouter();
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [completed, setCompleted] = useState<number | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!user) return;
    let active = true;
    setLoadFailed(false);
    setName("");
    setCompleted(null);
    (async () => {
      const [{ data: profile, error: profileError }, answers] = await Promise.all([
        supabase
          .from("profiles")
          .select("name")
          .eq("id", user.id)
          .maybeSingle(),
        supabase
          .from("crossroads_answers")
          .select("question_id")
          .eq("user_id", user.id),
      ]);
      if (!active) return;
      const displayName = profile?.name?.trim();
      const emailPrefix = user.email?.split("@")[0];
      if (displayName && displayName !== emailPrefix) setName(displayName);
      if (profileError || answers.error || !answers.data) setLoadFailed(true);
      if (answers.error || !answers.data) return;
      const unique = new Set(answers.data.map((r) => r.question_id));
      setCompleted(unique.size);
    })().catch(() => {
      if (active) setLoadFailed(true);
    });
    return () => { active = false; };
  }, [user, attempt]));

  const greeting = greetingForHour(new Date().getHours());
  const total = QUESTIONS.length;
  const progress = completed === null ? null : Math.min(100, (completed / total) * 100);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={styles.greeting} accessibilityRole="header" numberOfLines={2}>
              Good {greeting}{name ? `, ${name}` : ""}
            </Text>
            <Pressable
              style={styles.profileButton}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              onPress={() => router.push("/(tabs)/profile")}
            >
              <Ionicons name="person-outline" size={22} color={Colors.text.primary} />
            </Pressable>
          </View>

          <Image
            source={require("../../assets/images/home-hero.png")}
            style={styles.hero}
            resizeMode="cover"
            accessible={false}
          />

          {loadFailed && (
            <Pressable
              style={styles.retry}
              accessibilityRole="button"
              onPress={() => setAttempt((n) => n + 1)}
            >
              <Text style={styles.retryText}>Could not load your details. Tap to retry.</Text>
            </Pressable>
          )}

          <Pressable
            style={styles.row}
            accessibilityRole="button"
            onPress={() => router.push("/(tabs)/crossroads")}
          >
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Wellness Profiler</Text>
              <Text style={styles.detail}>
                {completed === null
                  ? (loadFailed ? "Progress unavailable" : "Loading progress…")
                  : `${completed} of ${total} questions answered`}
              </Text>
              {progress !== null && (
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${progress}%` }]} />
                </View>
              )}
            </View>
            <Ionicons name="chevron-forward" size={20} color={Colors.text.secondary} />
          </Pressable>

          <Pressable
            style={styles.row}
            accessibilityRole="button"
            onPress={() => router.push("/(tabs)/chat")}
          >
            <Ionicons name="flame" size={22} color={Colors.accent.light} />
            <Text style={[styles.rowTitle, styles.rowBody]}>Chat with Ember</Text>
            <Ionicons name="chevron-forward" size={20} color={Colors.text.secondary} />
          </Pressable>

          <View style={styles.reflection}>
            <Text style={styles.reflectionLabel} accessibilityRole="header">Today’s reflection</Text>
            <Text style={styles.reflectionText}>{DAILY_REFLECTION}</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  content: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 32 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  greeting: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 26,
    fontFamily: "Literata_600SemiBold",
    lineHeight: 35,
  },
  profileButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  hero: {
    width: "100%",
    height: 160,
    borderRadius: 10,
    marginBottom: 8,
  },
  retry: { minHeight: 44, justifyContent: "center", paddingVertical: 8 },
  retryText: {
    color: Colors.accent.light,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
  },
  row: {
    minHeight: 64,
    paddingVertical: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomColor: Colors.borderSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowBody: { flex: 1 },
  rowTitle: {
    color: Colors.text.primary,
    fontSize: 18,
    fontFamily: "DMSans_600SemiBold",
  },
  detail: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
    marginTop: 4,
  },
  track: {
    backgroundColor: Colors.bg.elevated,
    height: 4,
    borderRadius: 2,
    marginTop: 12,
    overflow: "hidden",
  },
  fill: { backgroundColor: Colors.accent.light, height: "100%" },
  reflection: { paddingTop: 24, gap: 8 },
  reflectionLabel: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },
  reflectionText: {
    color: Colors.text.primary,
    fontSize: 19,
    lineHeight: 29,
    fontFamily: "Literata_500Medium",
  },
});
