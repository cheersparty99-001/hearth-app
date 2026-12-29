import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Animated,
  Easing,
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  ActivityIndicator,
  Alert,
} from "react-native";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";
import { createMeditationPlayback, initialPlayback, type Track } from "../../lib/meditationPlayback";
import { progressFrame } from "../../lib/meditationProgress";
import { useReducedMotion } from "../../lib/motion";

const TRACKS: Track[] = [
  { id: 1, title: "You Can Rest Now", day: "Day 1", source: require("../../assets/audio/Day 1 今晚你可以休息了.m4a") },
  { id: 2, title: "Safe in This Moment", day: "Day 2", source: require("../../assets/audio/Day 2 我是安全的.m4a") },
  { id: 3, title: "Let Your Feelings Be", day: "Day 3", source: require("../../assets/audio/Day 3 允许情绪存在.m4a") },
  { id: 4, title: "Gently Release the Day", day: "Day 4", source: require("../../assets/audio/Day 4 放下今天.m4a") },
  { id: 5, title: "Hold Yourself Gently", day: "Day 5", source: require("../../assets/audio/Day 5 给自己一个拥抱.m4a") },
  { id: 6, title: "You Are Worthy of Love", day: "Day 6", source: require("../../assets/audio/Day 6 我值得被爱.m4a") },
  { id: 7, title: "Your Safe Harbour", day: "Day 7", source: require("../../assets/audio/Day 7 我的安全岛.m4a") },
  { id: 8, title: "Gently Seen", day: "Day 8", source: require("../../assets/audio/Day 8 看见委屈.m4a") },
  { id: 9, title: "Letting the Anger Soften", day: "Day 9", source: require("../../assets/audio/Day 9 释放愤怒.m4a") },
  { id: 10, title: "Softly Setting Down Blame", day: "Day 10", source: require("../../assets/audio/Day 10 放下责备.m4a") },
  { id: 11, title: "You Are Enough", day: "Day 11", source: require("../../assets/audio/Day 11 我不需要完美.m4a") },
  { id: 12, title: "Softly Understood", day: "Day 12", source: require("../../assets/audio/Day 12 被理解的感觉.m4a") },
  { id: 13, title: "A Letter to Little You", day: "Day 13", source: require("../../assets/audio/Day 13 给小时候的自己.m4a") },
  { id: 14, title: "Hope Is Finding Its Way Back", day: "Day 14", source: require("../../assets/audio/Day 14 希望正在回来.m4a") },
  { id: 15, title: "Meeting Yourself with Kindness", day: "Day 15", source: require("../../assets/audio/Day 15 理解而不是责怪.m4a") },
  { id: 16, title: "You Are Safe with Yourself", day: "Day 16", source: require("../../assets/audio/Day 16 我可以保护自己.m4a") },
  { id: 17, title: "Drawing Closer, Slowly", day: "Day 17", source: require("../../assets/audio/Day 17 慢慢靠近.m4a") },
  { id: 18, title: "You Deserve Tenderness", day: "Day 18", source: require("../../assets/audio/Day 18 我值得被珍惜.m4a") },
  { id: 19, title: "Love Is Still Here", day: "Day 19", source: require("../../assets/audio/Day 19 爱依然存在.m4a") },
  { id: 20, title: "The One You're Becoming", day: "Day 20", source: require("../../assets/audio/Day 20 未来的我.m4a") },
  { id: 21, title: "Love and Freedom", day: "Day 21", source: require("../../assets/audio/Day 21 爱与自由.m4a") },
];

// Circular art dimensions
const ART = 224;
const STROKE = 4;

// Each fixed half of the ring reveals a rotating semicircle. The same native
// value drives the dot, avoiding per-frame SVG stroke updates on the JS thread.
function ProgressRing({ progress }: { progress: Animated.Value }) {
  const rotations = useMemo(() => [
    progress.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: ["0deg", "180deg", "180deg"],
    }),
    progress.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: ["0deg", "0deg", "180deg"],
    }),
  ], [progress]);
  const dotRotation = useMemo(
    () => progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }),
    [progress]
  );

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={styles.ring} />
      {rotations.map((rotate, index) => (
        <View key={index} style={[styles.half, index === 0 && styles.rightHalf]}>
          <Animated.View style={[styles.rotor, index === 0 && styles.shiftLeft, { transform: [{ rotate }] }]}>
            <View style={[styles.half, index === 1 && styles.rightHalf]}>
              <View style={[styles.ring, styles.arc, index === 1 && styles.shiftLeft]} />
            </View>
          </Animated.View>
        </View>
      ))}
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate: dotRotation }] }]}>
        <View style={styles.positionDot} />
      </Animated.View>
    </View>
  );
}

function formatTime(millis: number): string {
  const totalSeconds = Math.floor(millis / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

// Only the progress readout subscribes to position ticks. The controls can still
// read the latest sample immediately when a seek follows a playback event.
function createPositionClock() {
  let position = 0;
  let listener: (() => void) | undefined;
  return {
    read: () => position,
    subscribe(onChange: () => void) {
      listener = onChange;
      return () => { listener = undefined; };
    },
    update(next: number) {
      if (position === next) return;
      position = next;
      listener?.();
    },
  };
}

function PlaybackProgress({
  clock, progress, duration, isPlaying, visible, seekTo, seekBy,
}: {
  clock: ReturnType<typeof createPositionClock>;
  progress: Animated.Value;
  duration: number;
  isPlaying: boolean;
  visible: boolean;
  seekTo: (target: number) => void;
  seekBy: (deltaMs: number) => void;
}) {
  const position = useSyncExternalStore(clock.subscribe, clock.read, clock.read);
  const [barWidth, setBarWidth] = useState(0);
  const reducedMotion = useReducedMotion();
  const frame = progressFrame(position, duration, isPlaying, reducedMotion);
  useLayoutEffect(() => {
    // A new sample, pause or seek always supersedes the previous projection.
    progress.setValue(frame.ratio);
    if (!frame.milliseconds) return;
    const animation = Animated.timing(progress, {
      toValue: frame.target,
      duration: frame.milliseconds,
      easing: Easing.linear,
      isInteraction: false,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [frame.ratio, frame.target, frame.milliseconds, progress]);

  if (!visible) return null;
  return (
    <>
      <Pressable
        style={styles.progressBar}
        accessibilityRole="adjustable"
        accessibilityLabel="Playback position"
        accessibilityValue={{ text: `${formatTime(position)} of ${formatTime(duration)}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") seekBy(10000);
          if (nativeEvent.actionName === "decrement") seekBy(-10000);
        }}
        onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
        onPress={(e) => {
          if (barWidth <= 0) return;
          const ratio = Math.max(0, Math.min(1, e.nativeEvent.locationX / barWidth));
          seekTo(ratio * duration);
        }}
      >
        <View style={styles.progressTrack} pointerEvents="none">
          <Animated.View style={[styles.progressFill, { transform: [{ scaleX: progress }] }]} />
        </View>
      </Pressable>
      <View style={styles.timeRow}>
        <Text style={styles.timeText}>{formatTime(position)}</Text>
        <Text style={styles.timeText}>{formatTime(duration)}</Text>
      </View>
    </>
  );
}

export default function Meditation() {
  const [state, setState] = useState(initialPlayback);
  const { activeTrack, isPlaying, duration, loading, loadError, sleepMinutes } = state;
  const [clock] = useState(createPositionClock);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  const [transition] = useState(() => new Animated.Value(0));
  const [progress] = useState(() => new Animated.Value(0));
  const playerOffset = useMemo(
    () => transition.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }),
    [transition]
  );
  const reducedMotion = useReducedMotion();
  const [playback] = useState(() =>
    createMeditationPlayback(TRACKS, setAudioModeAsync, createAudioPlayer, next => {
      clock.update(next.position);
      setState(previous => (
        previous.activeTrack === next.activeTrack &&
        previous.isPlaying === next.isPlaying &&
        previous.duration === next.duration &&
        previous.loading === next.loading &&
        previous.loadError === next.loadError &&
        previous.sleepMinutes === next.sleepMinutes
          ? previous
          : next
      ));
    })
  );
  useEffect(() => playback.dispose, [playback]);
  const { load: loadAndPlay, toggle: togglePlay, setSleepTimer } = playback;

  const openPlayer = useCallback(() => {
    setPlayerVisible(true);
    setPlayerOpen(true);
  }, []);

  const onSelectTrack = useCallback((track: Track) => {
    if (activeTrack?.id !== track.id || loadError) loadAndPlay(track);
    openPlayer();
  }, [activeTrack?.id, loadAndPlay, loadError, openPlayer]);

  useLayoutEffect(() => {
    if (reducedMotion) {
      transition.setValue(playerOpen ? 1 : 0);
      setPlayerVisible(playerOpen);
      return;
    }
    if (!playerVisible) return;
    const animation = Animated.timing(transition, {
      toValue: playerOpen ? 1 : 0,
      duration: playerOpen ? 220 : 170,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !playerOpen) setPlayerVisible(false);
    });
    return () => animation.stop();
  }, [playerOpen, playerVisible, reducedMotion, transition]);

  const trackRows = useMemo(() => TRACKS.map((track) => {
    const isActive = activeTrack?.id === track.id;
    return (
      <Pressable
        key={track.id}
        accessibilityRole="button"
        accessibilityLabel={`${track.day}, ${track.title}`}
        accessibilityState={{ selected: isActive }}
        style={styles.trackRow}
        onPress={() => onSelectTrack(track)}
      >
        <Text style={styles.day}>{track.day}</Text>
        <Text style={[styles.trackTitle, isActive && styles.activeTitle]}>
          {track.title}
        </Text>
        <Ionicons
          name={isActive && isPlaying ? "pause" : "play"}
          size={20}
          color={isActive ? Colors.accent.light : Colors.secondary}
        />
      </Pressable>
    );
  }), [activeTrack?.id, isPlaying, onSelectTrack]);

  const seekTo = async (target: number) => {
    try {
      await playback.seekTo(target);
    } catch {
      Alert.alert("Could not seek", "Please try again.");
    }
  };

  // Skip forward/back within the current track by a number of milliseconds.
  const seekBy = (deltaMs: number) => {
    return seekTo(Math.max(0, Math.min(duration, clock.read() + deltaMs)));
  };

  const prevTrack = () => {
    if (!activeTrack) return;
    const idx = TRACKS.findIndex((t) => t.id === activeTrack.id);
    const prev = TRACKS[idx - 1];
    if (prev) loadAndPlay(prev);
  };

  const nextTrack = () => {
    if (!activeTrack) return;
    const idx = TRACKS.findIndex((t) => t.id === activeTrack.id);
    const next = TRACKS[idx + 1];
    if (next) loadAndPlay(next);
  };

  const closePlayer = () => {
    // Return to the list but keep audio playing — the mini-player takes over.
    setPlayerOpen(false);
  };

  const onTimer = () => {
    Alert.alert(
      "Sleep timer",
      sleepMinutes
        ? `Playback will pause in about ${sleepMinutes} min.`
        : "Pause playback after:",
      [
        { text: "5 minutes", onPress: () => setSleepTimer(5) },
        { text: "10 minutes", onPress: () => setSleepTimer(10) },
        { text: "30 minutes", onPress: () => setSleepTimer(30) },
        ...(sleepMinutes
          ? [
              {
                text: "Turn off",
                style: "destructive" as const,
                onPress: () => setSleepTimer(null),
              },
            ]
          : []),
        { text: "Cancel", style: "cancel" as const },
      ]
    );
  };

  const currentIndex = activeTrack
    ? TRACKS.findIndex((t) => t.id === activeTrack.id)
    : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < TRACKS.length - 1;
  const readout = (
    <PlaybackProgress
      clock={clock}
      progress={progress}
      duration={duration}
      isPlaying={isPlaying}
      visible={playerVisible}
      seekTo={seekTo}
      seekBy={seekBy}
    />
  );

  // ---- Track list ----
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View
        style={styles.safe}
        pointerEvents={playerOpen ? "none" : "auto"}
        accessibilityElementsHidden={playerOpen}
        importantForAccessibility={playerOpen ? "no-hide-descendants" : "auto"}
      >
        <SafeAreaView style={styles.safe} edges={["top"]}>
          <View style={styles.headerWrap}>
            <View style={styles.textBlock}>
              <Text accessibilityRole="header" style={styles.title}>Forest Meditation</Text>
              <Text style={styles.subtitle}>{TRACKS.length} guided sessions</Text>
            </View>
            <Image
              source={require("../../assets/images/meditation-dusk.png")}
              style={styles.headerImage}
            />
          </View>

          <ScrollView
            style={styles.safe}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {trackRows}
          </ScrollView>
        </SafeAreaView>

        {activeTrack && (
          <View style={styles.miniPlayer}>
            <View style={styles.miniProgressTrack}>
              <Animated.View
                style={[styles.miniProgressFill, { transform: [{ scaleX: progress }] }]}
              />
            </View>
            <View style={styles.miniRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${activeTrack.title}`}
                style={styles.miniInfo}
                onPress={openPlayer}
              >
                <Image
                  source={require("../../assets/images/meditation-dusk.png")}
                  style={styles.miniThumb}
                />
                <View style={styles.textBlock}>
                  <Text style={styles.miniTitle} numberOfLines={1}>
                    {activeTrack.title}
                  </Text>
                  <Text style={styles.miniDay}>{activeTrack.day}</Text>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isPlaying ? "Pause" : "Play"}
                style={styles.control}
                onPress={togglePlay}
              >
                <Ionicons
                  name={isPlaying ? "pause" : "play"}
                  size={28}
                  color={Colors.accent.light}
                />
              </Pressable>
            </View>
          </View>
        )}
      </View>
      {activeTrack && playerVisible && (
        <Animated.View
          pointerEvents={playerOpen ? "auto" : "none"}
          accessibilityElementsHidden={!playerOpen}
          importantForAccessibility={playerOpen ? "auto" : "no-hide-descendants"}
          style={[styles.playerOverlay, {
            opacity: transition,
            transform: [{ translateY: playerOffset }],
          }]}
        >
          <SafeAreaView style={styles.safe} edges={["top"]}>
            <View style={styles.playerTopBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to meditation list"
                style={styles.control}
                onPress={closePlayer}
              >
                <Ionicons name="arrow-back" size={24} color={Colors.text.primary} />
              </Pressable>
              <Text style={styles.topBarLabel}>
                {activeTrack.day} of {TRACKS.length}
              </Text>
              <View style={styles.control} />
            </View>

            <ScrollView
              contentContainerStyle={styles.playerContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Circular album art with progress ring */}
              <View style={styles.artWrap}>
                <Image
                  source={require("../../assets/images/meditation-dusk.png")}
                  style={styles.artImage}
                />
                <ProgressRing progress={progress} />
                {loading && (
                  <View style={styles.artLoading}>
                    <ActivityIndicator size="large" color={Colors.accent.light} />
                  </View>
                )}
              </View>

              <Text accessibilityRole="header" style={styles.playerBigTitle}>
                {activeTrack.title}
              </Text>

              {loadError ? (
                <Text style={styles.errorText}>
                  Could not load audio: {loadError}
                </Text>
              ) : null}

              {readout}

              {/* Controls */}
              <View style={styles.controls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back 10 seconds"
                  style={styles.control}
                  onPress={() => seekBy(-10000)}
                >
                  <MaterialIcons name="replay-10" size={30} color={Colors.text.primary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous track"
                  onPress={prevTrack}
                  disabled={!hasPrev}
                  style={[styles.control, !hasPrev && styles.ctrlDisabled]}
                >
                  <Ionicons name="play-skip-back" size={28} color={Colors.text.primary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isPlaying ? "Pause" : "Play"}
                  accessibilityState={{ busy: loading }}
                  style={styles.playCircle}
                  onPress={togglePlay}
                >
                  {loading ? (
                    <ActivityIndicator color={Colors.accent.onPrimary} />
                  ) : (
                    <Ionicons
                      name={isPlaying ? "pause" : "play"}
                      size={32}
                      color={Colors.accent.onPrimary}
                      style={isPlaying ? undefined : { marginLeft: 3 }}
                    />
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next track"
                  onPress={nextTrack}
                  disabled={!hasNext}
                  style={[styles.control, !hasNext && styles.ctrlDisabled]}
                >
                  <Ionicons name="play-skip-forward" size={28} color={Colors.text.primary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Forward 10 seconds"
                  style={styles.control}
                  onPress={() => seekBy(10000)}
                >
                  <MaterialIcons name="forward-10" size={30} color={Colors.text.primary} />
                </Pressable>
              </View>

              {/* Offline availability and sleep timer */}
              <View style={styles.actionRow}>
                <View style={styles.actionItem} accessible accessibilityRole="text" accessibilityLabel="Available offline">
                  <Ionicons name="checkmark-circle-outline" size={24} color={Colors.text.secondary} />
                  <Text style={styles.actionLabel}>Available offline</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={sleepMinutes ? `Sleep timer, ${sleepMinutes} minutes` : "Sleep timer"}
                  style={styles.actionItem}
                  onPress={onTimer}
                >
                  <Ionicons
                    name="timer-outline"
                    size={24}
                    color={sleepMinutes ? Colors.accent.light : Colors.text.primary}
                  />
                  <Text
                    style={[
                      styles.actionLabel,
                      sleepMinutes ? { color: Colors.accent.light } : null,
                    ]}
                  >
                    {sleepMinutes ? `${sleepMinutes} min` : "Timer"}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </SafeAreaView>
        </Animated.View>
      )}
      {activeTrack && !playerVisible && readout}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
  playerOverlay: { ...StyleSheet.absoluteFill, backgroundColor: Colors.bg.primary },
  safe: { flex: 1 },
  headerWrap: {
    paddingHorizontal: 24,
    paddingVertical: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  textBlock: { flex: 1 },
  headerImage: { width: 56, height: 56, borderRadius: 12 },
  title: {
    color: Colors.text.primary,
    fontSize: 26,
    fontFamily: "Literata_700Bold",
  },
  subtitle: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
  },
  content: { paddingHorizontal: 24, paddingBottom: 16 },
  trackRow: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.borderSoft,
    paddingVertical: 12,
  },
  day: {
    minWidth: 48,
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  trackTitle: {
    flex: 1,
    color: Colors.text.primary,
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
  },
  activeTitle: { color: Colors.accent.light },
  playerTopBar: {
    paddingHorizontal: 16,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topBarLabel: {
    color: Colors.text.secondary,
    fontSize: 15,
    fontFamily: "DMSans_500Medium",
  },
  playerContent: {
    paddingHorizontal: 24,
    paddingVertical: 16,
    alignItems: "center",
  },
  artWrap: { width: ART, height: ART, marginBottom: 20 },
  ring: {
    position: "absolute",
    width: ART,
    height: ART,
    borderWidth: STROKE,
    borderRadius: ART / 2,
    borderColor: Colors.secondaryContainer,
  },
  arc: { borderColor: Colors.accent.light },
  half: { position: "absolute", width: ART / 2, height: ART, overflow: "hidden" },
  rightHalf: { left: ART / 2 },
  rotor: { position: "absolute", width: ART, height: ART },
  shiftLeft: { left: -ART / 2 },
  positionDot: {
    position: "absolute",
    top: STROKE / 2 - 7,
    left: ART / 2 - 7,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: Colors.accent.light,
    borderColor: Colors.tertiaryFixed,
    borderWidth: 3,
  },
  artImage: {
    position: "absolute",
    top: 18,
    left: 18,
    width: ART - 36,
    height: ART - 36,
    borderRadius: (ART - 36) / 2,
  },
  artLoading: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  playerBigTitle: {
    color: Colors.text.primary,
    fontSize: 24,
    fontFamily: "Literata_700Bold",
    textAlign: "center",
    marginBottom: 8,
  },
  progressBar: {
    width: "100%",
    height: 44,
    justifyContent: "center",
  },
  progressTrack: {
    height: 4,
    backgroundColor: Colors.secondaryContainer,
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    transformOrigin: "left center",
    backgroundColor: Colors.accent.light,
  },
  timeRow: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  timeText: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  controls: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  control: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlDisabled: { opacity: 0.3 },
  playCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.accent.light,
    alignItems: "center",
    justifyContent: "center",
  },
  actionRow: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-around",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.borderSoft,
    paddingTop: 16,
  },
  actionItem: {
    minHeight: 48,
    minWidth: 44,
    flexShrink: 1,
    alignItems: "center",
    gap: 4,
  },
  actionLabel: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
    textAlign: "center",
  },
  errorText: {
    color: Colors.accent.light,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
    textAlign: "center",
    marginBottom: 12,
  },

  miniPlayer: { backgroundColor: Colors.bg.card },
  miniProgressTrack: {
    height: 2,
    width: "100%",
    backgroundColor: Colors.secondaryContainer,
  },
  miniProgressFill: {
    height: "100%",
    transformOrigin: "left center",
    backgroundColor: Colors.accent.light,
  },
  miniRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  miniThumb: { width: 44, height: 44, borderRadius: 8 },
  miniInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  miniTitle: {
    color: Colors.text.primary,
    fontSize: 15,
    fontFamily: "Literata_600SemiBold",
    marginBottom: 1,
  },
  miniDay: {
    color: Colors.text.secondary,
    fontSize: 12,
    fontFamily: "DMSans_400Regular",
  },
});
