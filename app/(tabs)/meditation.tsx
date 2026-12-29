import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  ActivityIndicator,
  Alert,
} from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioSource } from "expo-audio";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";
import { Colors } from "../../constants/colors";

interface Track {
  id: number;
  title: string;
  day: string;
  source: AudioSource;
}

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
const RING_R = (ART - STROKE) / 2; // radius of the progress ring
const RING_C = 2 * Math.PI * RING_R;

function formatTime(millis: number): string {
  const totalSeconds = Math.floor(millis / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function Meditation() {
  const [activeTrack, setActiveTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [barWidth, setBarWidth] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);

  const soundRef = useRef<AudioPlayer | null>(null);
  const subscriptionRef = useRef<{ remove(): void } | null>(null);
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);

  const releasePlayer = () => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    soundRef.current?.release();
    soundRef.current = null;
  };

  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: "duckOthers",
    }).catch(() => setLoadError("Audio settings unavailable."));

    return () => {
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
      releasePlayer();
    };
  }, []);

  const loadAndPlay = (track: Track) => {
    releasePlayer();
    setActiveTrack(track);
    setPosition(0);
    setDuration(0);
    setIsPlaying(false);
    setLoadError(null);
    setLoading(true);
    try {
      const sound = createAudioPlayer(track.source, { updateInterval: 500 });
      soundRef.current = sound;
      subscriptionRef.current = sound.addListener("playbackStatusUpdate", (status) => {
        if (soundRef.current !== sound) return;
        if (status.error) {
          setLoadError(status.error);
          setLoading(false);
          setIsPlaying(false);
          return;
        }
        // The native player can detach the last item as it finishes.
        if (status.didJustFinish) {
          const next = TRACKS[TRACKS.findIndex((t) => t.id === track.id) + 1];
          if (next) {
            // Let the native status event finish before releasing its player.
            setTimeout(() => {
              if (soundRef.current === sound) loadAndPlay(next);
            }, 0);
          } else {
            setIsPlaying(false);
            setPosition(0);
            sound.seekTo(0).catch(() => {
              if (soundRef.current === sound) setLoadError("Could not restart playback.");
            });
          }
          return;
        }
        if (!status.isLoaded) return;
        setLoading(false);
        setPosition(Number.isFinite(status.currentTime) ? status.currentTime * 1000 : 0);
        setDuration(Number.isFinite(status.duration) ? status.duration * 1000 : 0);
        setIsPlaying(status.playing);
      });
      sound.play();
    } catch {
      releasePlayer();
      setLoading(false);
      setLoadError("Please try again.");
    }
  };

  const togglePlay = () => {
    const sound = soundRef.current;
    if (loading || !activeTrack) return;
    if (loadError || !sound) {
      loadAndPlay(activeTrack);
      return;
    }
    if (sound.playing) sound.pause();
    else if (!sound.isLoaded) loadAndPlay(activeTrack);
    else sound.play();
  };

  const onSelectTrack = (track: Track) => {
    if (activeTrack?.id === track.id && !loadError) {
      // Already loaded — just reopen the full-screen player, keep playing.
      setPlayerOpen(true);
    } else {
      loadAndPlay(track);
      setPlayerOpen(true);
    }
  };

  const seekTo = async (target: number) => {
    const sound = soundRef.current;
    if (!sound || loading || duration <= 0) return;
    try {
      await sound.seekTo(target / 1000);
      if (soundRef.current === sound) setPosition(target);
    } catch {
      // A failed seek does not invalidate the loaded track.
      if (soundRef.current === sound) Alert.alert("Could not seek", "Please try again.");
    }
  };

  const seek = (locationX: number) => {
    if (barWidth <= 0) return;
    const ratio = Math.max(0, Math.min(1, locationX / barWidth));
    return seekTo(ratio * duration);
  };

  // Skip forward/back within the current track by a number of milliseconds.
  const seekBy = (deltaMs: number) => {
    return seekTo(Math.max(0, Math.min(duration, position + deltaMs)));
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

  const onDownload = () => {
    Alert.alert(
      "Available offline",
      "This session ships with the app, so it already plays without a connection."
    );
  };

  const onPlaylist = () => {
    Alert.alert("Playlists", "Saving sessions to playlists is coming soon.");
  };

  const setSleepTimer = (minutes: number | null) => {
    if (sleepTimerRef.current) {
      clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    setSleepMinutes(minutes);
    if (minutes && minutes > 0) {
      sleepTimerRef.current = setTimeout(() => {
        soundRef.current?.pause();
        setIsPlaying(false);
        setSleepMinutes(null);
        sleepTimerRef.current = null;
      }, minutes * 60 * 1000);
    }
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

  const progressRatio = duration > 0 ? position / duration : 0;
  const currentIndex = activeTrack
    ? TRACKS.findIndex((t) => t.id === activeTrack.id)
    : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < TRACKS.length - 1;

  // Position of the amber dot on the progress ring (starts at top, -90deg).
  const dotAngle = (progressRatio * 360 - 90) * (Math.PI / 180);
  const dotX = ART / 2 + RING_R * Math.cos(dotAngle);
  const dotY = ART / 2 + RING_R * Math.sin(dotAngle);

  // ---- Full-screen player ----
  if (activeTrack && playerOpen) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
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
              <Svg width={ART} height={ART} style={StyleSheet.absoluteFill}>
                {/* Track (background) ring */}
                <Circle
                  cx={ART / 2}
                  cy={ART / 2}
                  r={RING_R}
                  stroke={Colors.secondaryContainer}
                  strokeWidth={STROKE}
                  fill="none"
                />
                {/* Progress arc */}
                <Circle
                  cx={ART / 2}
                  cy={ART / 2}
                  r={RING_R}
                  stroke={Colors.accent.light}
                  strokeWidth={STROKE}
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={RING_C}
                  strokeDashoffset={RING_C * (1 - progressRatio)}
                  transform={`rotate(-90 ${ART / 2} ${ART / 2})`}
                />
                {/* Position dot */}
                <Circle cx={dotX} cy={dotY} r={7} fill={Colors.tertiaryFixed} />
                <Circle cx={dotX} cy={dotY} r={4} fill={Colors.accent.light} />
              </Svg>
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
              onPress={(e) => seek(e.nativeEvent.locationX)}
            >
              <View style={styles.progressTrack} pointerEvents="none">
                <View style={[styles.progressFill, { width: `${progressRatio * 100}%` }]} />
              </View>
            </Pressable>
            <View style={styles.timeRow}>
              <Text style={styles.timeText}>{formatTime(position)}</Text>
              <Text style={styles.timeText}>{formatTime(duration)}</Text>
            </View>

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

            {/* Bottom actions */}
            <View style={styles.actionRow}>
              <Pressable accessibilityRole="button" style={styles.actionItem} onPress={onDownload}>
                <Ionicons name="download-outline" size={24} color={Colors.text.primary} />
                <Text style={styles.actionLabel}>Download</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.actionItem} onPress={onPlaylist}>
                <Ionicons name="list" size={24} color={Colors.text.primary} />
                <Text style={styles.actionLabel}>Playlist</Text>
              </Pressable>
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
      </View>
    );
  }

  // ---- Track list ----
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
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
          {TRACKS.map((track) => {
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
          })}
        </ScrollView>
      </SafeAreaView>

      {activeTrack && (
        <View style={styles.miniPlayer}>
          <View style={styles.miniProgressTrack}>
            <View
              style={[styles.miniProgressFill, { width: `${progressRatio * 100}%` }]}
            />
          </View>
          <View style={styles.miniRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${activeTrack.title}`}
              style={styles.miniInfo}
              onPress={() => setPlayerOpen(true)}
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
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg.primary },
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
  },
  progressFill: {
    height: "100%",
    backgroundColor: Colors.accent.light,
    borderRadius: 2,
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
    alignItems: "center",
    gap: 4,
  },
  actionLabel: {
    color: Colors.text.secondary,
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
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
