// NOTE: This is a good-faith starting template, NOT legal advice. Have a
// professional review it, and set the real contact email + effective date
// before submitting to the App Store / Google Play.
import React from "react";
import { View, Text, StyleSheet, ScrollView, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../constants/colors";

const EFFECTIVE_DATE = "July 2026";
const CONTACT_EMAIL = "support@hearth.app"; // TODO: replace with your real address

function Section({ title, children }: { title: string; children: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.h2}>{title}</Text>
      <Text style={styles.body}>{children}</Text>
    </View>
  );
}

export default function Privacy() {
  const router = useRouter();
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.header}>
          <Pressable accessibilityLabel="Back" onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="arrow-back" size={24} color={Colors.accent.light} />
          </Pressable>
          <Text style={styles.headerTitle}>Privacy Policy</Text>
          <View style={{ width: 24 }} />
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.effective}>Effective {EFFECTIVE_DATE}</Text>

          <Section title="Who we are">
            {"Hearth is a personal reflection and wellbeing app. This policy explains what we collect and how we handle it."}
          </Section>

          <Section title="What we collect">
            {"• Your email address and optional display name.\n• Your Wellness Profiler answers and generated profile.\n• Your conversations with Ember and the memory summaries generated from them.\nWe do not collect location, contacts, or advertising identifiers."}
          </Section>

          <Section title="How your data is stored">
            {"Your data is stored in our database (Supabase) and protected by row-level security so that only you can access your own records. We do not sell your data."}
          </Section>

          <Section title="AI processing">
            {"Hearth calculates your wellness profile on your device. Before you send your first message, Hearth asks for permission to share with Anthropic. If you allow it, our server sends your message, recent conversation and any available display name, wellness profile and memory summary to Anthropic for replies. When memory is on, Anthropic also processes recent conversations to update Ember’s memory."}
          </Section>

          <Section title="Reporting a reply">
            {"If you report an Ember reply, we save the reply reference, your account ID, the reason and the time of the report. The Hearth team can review that reply to improve safety. A report does not include the rest of your conversation. Deleting your account also deletes your reports."}
          </Section>

          <Section title="Daily check-ins">
            {"When memory and sharing are on, Ember can use yesterday’s chat to ask how you’re doing when you open the chat. Hearth prepares this question on your device. It stays out of your chat history. If you choose Not today, this device saves the date of your choice. You can turn check-ins off in Profile under Daily check-ins. This setting is saved on this device."}
          </Section>

          <Section title="Not a medical service">
            {"Hearth supports self-reflection and is not therapy, diagnosis, or medical advice. If you are in crisis, contact your local emergency services."}
          </Section>

          <Section title="Your choices">
            {`In Profile, choose Ember memory to review, edit, clear or turn off your saved summary. Changing memory starts a fresh conversation context across your devices. You can still read past chats, but Ember leaves those messages and your earlier wellness profile out of future replies. With memory off, Ember can still use recent messages from the new conversation. Turning it back on starts fresh again.\n\nYou can edit your name in the app and sign out at any time. To stop future sharing on this device, open Profile, choose Ember sharing and tap Stop sharing. You can still read past messages. To resume chatting, you’ll need to grant permission again. To permanently delete your account and stored data, choose Delete Account in Profile. To request access to your data, email ${CONTACT_EMAIL}.`}
          </Section>

          <Section title="Age requirement">
            {"Hearth is for adults aged 18 or older. We ask you to confirm your age without collecting your date of birth or an identity document. Your confirmation is stored on this device."}
          </Section>

          <Section title="Changes">
            {"We may update this policy. Material changes will be reflected here with a new effective date."}
          </Section>

          <Section title="Contact">
            {`Questions? Email ${CONTACT_EMAIL}.`}
          </Section>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  header: {
    height: 56,
    paddingHorizontal: 24,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerTitle: {
    color: Colors.text.primary,
    fontSize: 18,
    fontFamily: "Literata_600SemiBold",
  },
  content: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 48 },
  effective: {
    color: Colors.text.muted,
    fontSize: 13,
    fontFamily: "DMSans_400Regular",
    marginBottom: 20,
  },
  section: { marginBottom: 24 },
  h2: {
    color: Colors.accent.light,
    fontSize: 17,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 8,
  },
  body: {
    color: Colors.text.secondary,
    fontSize: 15,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
});
