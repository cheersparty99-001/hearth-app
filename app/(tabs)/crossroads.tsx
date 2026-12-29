import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import React, { useLayoutEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  Animated,
  Easing,
} from "react-native";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../../constants/colors";
import {
  QUESTIONS,
  DIMENSION_MAP,
  PROFILES,
  ChoiceId,
  WellnessDimension,
} from "../../constants/questions";
import { useAuth } from "../../context/AuthContext";
import { pendingJourney, clearPendingJourney, setJourneyPreview } from "../../lib/journey";
import { supabase } from "../../lib/supabase";
import { useProgressFill, useReducedMotion } from "../../lib/motion";

export default function Crossroads() {
  const router = useRouter();
  const { user } = useAuth();
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, ChoiceId>>({});
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const question = QUESTIONS[index];
  const selected = answers[question.id];
  const isLast = index === QUESTIONS.length - 1;
  const total = QUESTIONS.length;
  const progress = (index + 1) / total;
  const fill = useProgressFill(progress);
  const reducedMotion = useReducedMotion();
  const previousIndex = useRef(index);
  const [entrance] = useState(() => new Animated.Value(1));
  const [direction, setDirection] = useState(1);

  useLayoutEffect(() => {
    const prior = previousIndex.current;
    previousIndex.current = index;
    if (reducedMotion || prior === index) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    const animation = Animated.timing(entrance, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [entrance, index, reducedMotion]);

  const onSelect = (choice: ChoiceId) => {
    setAnswers((a) => ({ ...a, [question.id]: choice }));
  };

  const onBack = () => {
    if (index === 0 || inFlight.current) return;
    setDirection(-1);
    setIndex(index - 1);
  };

  const onContinue = async () => {
    if (!selected || inFlight.current) return;
    if (!isLast) {
      setDirection(1);
      setIndex(index + 1);
      return;
    }
    if (!user) {
      Alert.alert("Not signed in", "Please sign in first.");
      return;
    }

    inFlight.current = true;
    setSubmitting(true);
    try {
      const choices = QUESTIONS.map((q) => answers[q.id]);
      if (choices.some((choice) => !choice)) {
        Alert.alert("Incomplete profile", "Please answer every question.");
        return;
      }
      const scores = { stress: 0, anxiety: 0, depression: 0, sleep: 0 };
      for (const choice of choices) {
        scores[DIMENSION_MAP[choice]]++;
      }
      const topDimension = (Object.entries(scores).sort(
        (a, b) => b[1] - a[1]
      )[0][0]) as WellnessDimension;

      // Keep the same ID if the server committed but its response was lost.
      const ordered = choices.join("");
      const submissionId = await pendingJourney(user.id, ordered);
      if (!mounted.current) return;
      const profile = PROFILES[topDimension];
      const { error } = await supabase.rpc("save_journey", {
        p_user_id: user.id,
        p_submission_id: submissionId,
        p_choices: ordered,
        p_title: profile.name,
        p_body: profile.description,
        p_strengths: profile.strengths,
        p_growth: profile.growth,
      });
      if (error) throw error;
      if (!mounted.current) return;

      setJourneyPreview(user.id, scores);
      router.push("/(tabs)/insight");

      await clearPendingJourney(user.id).catch(() => {
        if (mounted.current) Alert.alert("Profile saved", "Could not clear the saved retry on this device.");
      });
      if (!mounted.current) return;
      setIndex(0);
      setAnswers({});
    } catch {
      if (mounted.current) {
        Alert.alert("Could not confirm your profile", "Please try again with the same answers.");
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous question"
            onPress={onBack}
            hitSlop={10}
            disabled={index === 0 || submitting}
          >
            <Ionicons
              name="arrow-back"
              size={24}
              color={index === 0 ? Colors.text.muted : Colors.text.primary}
            />
          </Pressable>
          <Text style={styles.headerTitle}>
            Scenario {index + 1} of {total}
          </Text>
          <View style={{ width: 24 }} />
        </View>

        <View style={styles.progressBlock}>
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Question progress"
            accessibilityValue={{ min: 0, now: index + 1, max: total }}
            style={styles.progressTrack}
          >
            <Animated.View style={[styles.progressFill, fill]} />
          </View>
        </View>

        <ScrollView
          key={question.id}
          style={styles.scroll}
          contentContainerStyle={styles.content}
        >
          <Animated.View
            style={{
              opacity: entrance,
              transform: [{
                translateX: entrance.interpolate({ inputRange: [0, 1], outputRange: [direction * 12, 0] }),
              }],
            }}
          >
            <Text accessibilityRole="header" style={styles.scenario}>{question.scenario}</Text>

            <View style={styles.choices}>
              {question.choices.map((c) => {
                const isSel = selected === c.id;
                return (
                  <Pressable
                    key={c.id}
                    accessibilityRole="radio"
                    accessibilityLabel={c.title}
                    accessibilityState={{ checked: isSel, disabled: submitting }}
                    style={[styles.choice, isSel && styles.choiceSelected]}
                    disabled={submitting}
                    onPress={() => onSelect(c.id as ChoiceId)}
                  >
                    <MaterialIcons
                      name={isSel ? "radio-button-checked" : "radio-button-unchecked"}
                      size={22}
                      color={isSel ? Colors.accent.light : Colors.text.muted}
                    />
                    <Text
                      style={[
                        styles.choiceText,
                        isSel && styles.choiceTextSelected,
                      ]}
                    >
                      {c.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Animated.View>
        </ScrollView>

        <View style={styles.ctaWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isLast ? "Reveal My Profile" : "Continue"}
            accessibilityState={{ disabled: !selected || submitting, busy: submitting }}
            style={[styles.cta, !selected && styles.ctaDisabled]}
            disabled={!selected || submitting}
            onPress={onContinue}
          >
            {submitting ? (
              <ActivityIndicator color={Colors.accent.onPrimary} />
            ) : (
              <Text style={[styles.ctaText, !selected && styles.ctaTextDisabled]}>
                {isLast ? "Reveal My Profile" : "Continue"}
              </Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  header: {
    minHeight: 56,
    paddingHorizontal: 24,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerTitle: {
    color: Colors.text.primary,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },
  progressBlock: {
    paddingHorizontal: 24,
    paddingBottom: 8,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.bg.elevated,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: Colors.secondary,
  },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  scenario: {
    color: Colors.text.primary,
    fontSize: 24,
    lineHeight: 34,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 24,
  },
  choices: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.borderSoft,
  },
  choice: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.borderSoft,
    minHeight: 64,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  choiceSelected: {
    borderBottomColor: Colors.accent.primary,
  },
  choiceText: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 16,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
  choiceTextSelected: {
    color: Colors.accent.light,
    fontFamily: "DMSans_500Medium",
  },
  ctaWrap: {
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  cta: {
    minHeight: 52,
    backgroundColor: Colors.accent.light,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaDisabled: { backgroundColor: Colors.bg.elevated },
  ctaText: {
    color: Colors.accent.onPrimary,
    fontSize: 16,
    fontFamily: "DMSans_600SemiBold",
  },
  ctaTextDisabled: { color: Colors.text.muted },
});
