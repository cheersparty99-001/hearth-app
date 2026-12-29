import React, { useCallback, useEffect, useRef } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Colors } from "../constants/colors";
import { useAuth } from "../context/AuthContext";

export default function SplashScreen() {
  const router = useRouter();
  const { session, loading } = useAuth();
  const navigating = useRef(false);

  useFocusEffect(useCallback(() => {
    navigating.current = false;
  }, []));

  useEffect(() => {
    if (!loading && session && !navigating.current) {
      navigating.current = true;
      router.replace("/(tabs)/home");
    }
  }, [loading, session, router]);

  const handleBegin = (signIn = false) => {
    if (navigating.current) return;
    navigating.current = true;
    if (session) router.replace("/(tabs)/home");
    else if (signIn) router.push({ pathname: "/onboarding", params: { mode: "signin" } });
    else router.push("/onboarding");
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Image
        source={require("../assets/images/splash-bg.png")}
        style={styles.background}
        resizeMode="cover"
      />
      <LinearGradient
        colors={[Colors.bg.lowest, "transparent", Colors.bg.primary]}
        locations={[0, 0.46, 0.88]}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text accessibilityRole="header" style={styles.title}>Hearth</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" style={styles.cta} onPress={() => handleBegin()}>
              <Text style={styles.ctaText}>{session ? "Continue" : "Get started"}</Text>
            </Pressable>
            {!session && (
              <Pressable
                accessibilityRole="button"
                style={styles.signIn}
                onPress={() => handleBegin(true)}
              >
                <Text style={styles.signInText}>Sign in</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  background: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
  safe: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 48,
    paddingBottom: 16,
    justifyContent: "space-between",
    gap: 32,
  },
  title: {
    color: Colors.tertiaryFixed,
    fontSize: 48,
    lineHeight: 60,
    fontFamily: "Literata_700Bold",
  },
  actions: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    gap: 8,
  },
  cta: {
    minHeight: 52,
    backgroundColor: Colors.accent.light,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    padding: 12,
  },
  ctaText: {
    color: Colors.accent.onPrimary,
    fontSize: 16,
    fontFamily: "DMSans_600SemiBold",
  },
  signIn: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  signInText: {
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
  },
});
