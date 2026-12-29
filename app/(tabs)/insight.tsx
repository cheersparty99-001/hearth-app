import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useRef, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../../constants/colors";
import { PROFILES, QUESTIONS, WellnessDimension } from "../../constants/questions";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabase";

type Scores = {
  stress: number;
  anxiety: number;
  depression: number;
  sleep: number;
};

interface ProfileView {
  name: string;
  dimensionLabel: string;
  description: string;
  strengths: string[];
  growth: string;
  scores: Scores;
  topDimension: WellnessDimension;
}

const BARS: { key: keyof Scores; label: string }[] = [
  { key: "stress", label: "Stress" },
  { key: "anxiety", label: "Anxiety" },
  { key: "depression", label: "Low Mood" },
  { key: "sleep", label: "Sleep" },
];

function topOf(scores: Scores): WellnessDimension {
  return (Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0]) as WellnessDimension;
}

export default function Insight() {
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{
    stress?: string;
    anxiety?: string;
    depression?: string;
    sleep?: string;
    topDimension?: string;
  }>();

  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastPreview = useRef<string | null>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoadFailed(false);
    setLoading(true);
    setProfile(null);
    if (!user) {
      setLoading(false);
      return;
    }
    // Keep the confirmed submission visible until the next focus.
    const preview = [params.topDimension, params.stress, params.anxiety, params.depression, params.sleep].join("/");
    if (lastPreview.current !== preview && params.topDimension &&
      PROFILES[params.topDimension as WellnessDimension]) {
      const topDimension = params.topDimension as WellnessDimension;
      const scores: Scores = {
        stress: Number(params.stress) || 0,
        anxiety: Number(params.anxiety) || 0,
        depression: Number(params.depression) || 0,
        sleep: Number(params.sleep) || 0,
      };
      const p = PROFILES[topDimension];
      setProfile({
        name: p.name,
        dimensionLabel: p.dimension,
        description: p.description,
        strengths: p.strengths,
        growth: p.growth,
        scores,
        topDimension,
      });
      lastPreview.current = preview;
      setLoading(false);
      return;
    }

    (async () => {
      const { data, error } = await supabase
        .from("insights")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!active) return;
      if (error) throw error;
      if (data) {
        const scores: Scores = {
          stress: data.stress_score ?? 0,
          anxiety: data.anxiety_score ?? 0,
          depression: data.depression_score ?? 0,
          sleep: data.sleep_score ?? 0,
        };
        const topDimension = topOf(scores);
        const strengths = Array.isArray(data.strengths)
          ? (data.strengths as string[])
          : [];
        setProfile({
          name: data.pattern_title,
          dimensionLabel: PROFILES[topDimension].dimension,
          description: data.pattern_body,
          strengths,
          growth: data.growth ?? "",
          scores,
          topDimension,
        });
      } else setProfile(null);
      setLoading(false);
    })().catch(() => {
      if (!active) return;
      setLoadFailed(true);
      setLoading(false);
    });
    return () => { active = false; };
  }, [
    user,
    attempt,
    params.topDimension,
    params.stress,
    params.anxiety,
    params.depression,
    params.sleep,
  ]));

  if (loading) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <SafeAreaView style={styles.safe} edges={["top"]}>
          <View style={styles.empty}>
            <Text style={styles.emptyText}>Loading your profile…</Text>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  if (loadFailed || !profile) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <SafeAreaView style={styles.safe} edges={["top"]}>
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{loadFailed ? "Profile unavailable" : "No profile yet"}</Text>
            <Text style={styles.emptyText}>
              {loadFailed ? "Check your connection and try again." :
                "Complete the Wellness Profiler to see your results."}
            </Text>
            <Pressable
              style={styles.talkBtn}
              accessibilityRole="button"
              onPress={() => loadFailed ? setAttempt((n) => n + 1) : router.push("/(tabs)/crossroads")}
            >
              <Text style={styles.talkBtnText}>{loadFailed ? "Retry" : "Start questionnaire"}</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.name} accessibilityRole="header">{profile.name}</Text>
          <Text style={styles.primaryArea}>Main focus: {profile.dimensionLabel}</Text>
          <Text style={styles.description}>{profile.description}</Text>

          <Text style={styles.sectionLabel} accessibilityRole="header">Your answers</Text>
          <View style={styles.bars}>
            {BARS.map((bar) => {
              const score = profile.scores[bar.key];
              const isTop = profile.topDimension === bar.key;
              return (
                <View key={bar.key} accessible accessibilityLabel={`${bar.label}, ${score} of ${QUESTIONS.length}`}>
                  <View style={styles.barRow}>
                    <Text style={styles.barLabel}>{bar.label}</Text>
                    <Text style={styles.barScore}>{score} / {QUESTIONS.length}</Text>
                  </View>
                  <View style={styles.barContainer}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${(score / QUESTIONS.length) * 100}%`,
                          backgroundColor: isTop ? Colors.accent.light : Colors.secondary,
                        },
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>

          {profile.strengths.length > 0 && (
            <>
              <Text style={styles.sectionLabel} accessibilityRole="header">Your strengths</Text>
              <Text style={styles.description}>{profile.strengths.join(", ")}</Text>
            </>
          )}

          {!!profile.growth && (
            <>
              <Text style={styles.sectionLabel} accessibilityRole="header">Something to try</Text>
              <Text style={styles.description}>{profile.growth}</Text>
            </>
          )}

          <Pressable
            style={styles.talkBtn}
            accessibilityRole="button"
            onPress={() => router.push("/(tabs)/chat")}
          >
            <Ionicons name="chatbubble-outline" size={20} color={Colors.accent.onPrimary} />
            <Text style={styles.talkBtnText}>Talk to Ember</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  content: { paddingHorizontal: 24, paddingTop: 24, paddingBottom: 32 },
  name: {
    color: Colors.text.primary,
    fontSize: 28,
    lineHeight: 38,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 8,
  },
  primaryArea: {
    color: Colors.accent.light,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
    marginBottom: 16,
  },
  description: {
    color: Colors.text.primary,
    fontSize: 17,
    lineHeight: 26,
    fontFamily: "DMSans_400Regular",
    marginBottom: 24,
  },
  sectionLabel: {
    fontFamily: "Literata_600SemiBold",
    color: Colors.text.primary,
    fontSize: 20,
    lineHeight: 28,
    marginBottom: 12,
  },
  bars: { gap: 16, marginBottom: 28 },
  barRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 8,
  },
  barLabel: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
  },
  barContainer: {
    height: 6,
    backgroundColor: Colors.bg.elevated,
    borderRadius: 3,
    overflow: "hidden",
  },
  barFill: { height: "100%" },
  barScore: {
    color: Colors.text.secondary,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  talkBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: Colors.accent.light,
    borderRadius: 12,
    minHeight: 52,
    padding: 12,
    marginBottom: 8,
  },
  talkBtnText: {
    flexShrink: 1,
    color: Colors.accent.onPrimary,
    fontSize: 16,
    fontFamily: "DMSans_600SemiBold",
  },
  empty: {
    flex: 1,
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    color: Colors.text.primary,
    fontSize: 22,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 8,
  },
  emptyText: {
    color: Colors.text.secondary,
    fontSize: 16,
    textAlign: "center",
    marginBottom: 24,
    maxWidth: 280,
    fontFamily: "DMSans_400Regular",
    lineHeight: 22,
  },
});
