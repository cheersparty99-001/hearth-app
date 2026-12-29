import React from "react";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { Colors } from "../../constants/colors";
import { useAuth } from "../../context/AuthContext";
import { clearJourneyPreview } from "../../lib/journey";
import { useReducedMotion } from "../../lib/motion";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

const TabIcon = React.memo(function TabIcon({
  active,
  inactive,
  focused,
  color,
}: {
  active: IconName;
  inactive: IconName;
  focused: boolean;
  color: ColorValue;
}) {
  return (
    <Ionicons
      name={focused ? active : inactive}
      size={22}
      color={color as string}
    />
  );
});

export default function TabsLayout() {
  const reducedMotion = useReducedMotion();
  const { user } = useAuth();
  const userId = user?.id;
  React.useLayoutEffect(() => clearJourneyPreview, [userId]);
  if (!userId) return null;

  return (
    <Tabs
      key={userId}
      screenOptions={{
        headerShown: false,
        animation: reducedMotion ? "none" : "fade",
        tabBarStyle: {
          backgroundColor: Colors.bg.lowest,
          borderTopColor: Colors.borderSoft,
          borderTopWidth: 1,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontFamily: "DMSans_500Medium",
        },
        tabBarActiveTintColor: Colors.accent.light,
        tabBarInactiveTintColor: Colors.text.muted,
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: "Home",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="home"
              inactive="home-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="crossroads"
        options={{
          title: "Journey",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="book"
              inactive="book-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="insight"
        options={{
          title: "Insights",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="bulb"
              inactive="bulb-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: "Ember",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="flame"
              inactive="flame-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="meditation"
        options={{
          title: "Meditate",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="leaf"
              inactive="leaf-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon
              active="person"
              inactive="person-outline"
              focused={focused}
              color={color}
            />
          ),
        }}
      />
    </Tabs>
  );
}
