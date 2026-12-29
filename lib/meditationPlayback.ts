import type { AudioPlayer, AudioSource, setAudioModeAsync } from "expo-audio";

export interface Track {
  id: number;
  title: string;
  day: string;
  source: AudioSource;
}

export const initialPlayback = {
  activeTrack: null as Track | null,
  isPlaying: false,
  position: 0,
  duration: 0,
  loading: false,
  loadError: null as string | null,
  sleepMinutes: null as number | null,
};

export function createMeditationPlayback(
  tracks: Track[],
  configure: typeof setAudioModeAsync,
  createPlayer: (source: AudioSource, options: { updateInterval: number }) => AudioPlayer,
  onChange: (state: typeof initialPlayback) => void,
) {
  let state = initialPlayback;
  let player: AudioPlayer | null = null;
  let controlsActive = false;
  let subscription: { remove(): void } | null = null;
  let generation = 0;
  let pendingNext: ReturnType<typeof setTimeout> | undefined;
  let sleepTimer: ReturnType<typeof setTimeout> | undefined;
  let deadline: number | undefined;

  function update(changes: Partial<typeof initialPlayback>) {
    state = { ...state, ...changes };
    onChange(state);
  }

  function play(sound: AudioPlayer, track: Track) {
    if (!controlsActive) {
      sound.setActiveForLockScreen(true, {
        title: track.title,
        artist: "Hearth",
        albumTitle: track.day,
      }, { showSeekForward: true, showSeekBackward: true });
      controlsActive = true;
    }
    sound.play();
  }

  function release() {
    generation++;
    clearTimeout(pendingNext);
    pendingNext = undefined;
    const previous = player;
    player = null;
    subscription?.remove();
    subscription = null;
    if (previous) {
      try {
        if (controlsActive) previous.clearLockScreenControls();
      } finally {
        controlsActive = false;
        previous.release();
      }
    }
  }

  function fail(loadError: string) {
    release();
    update({ loadError, isPlaying: false, loading: false });
  }

  function expireSleepTimer() {
    if (deadline === undefined || Date.now() < deadline) return false;
    clearTimeout(sleepTimer);
    deadline = undefined;
    const finished = pendingNext !== undefined;
    if (finished || state.loading || !player?.isLoaded) {
      release();
    } else {
      player.clearLockScreenControls();
      controlsActive = false;
      player.pause();
    }
    update({ sleepMinutes: null, isPlaying: false, loading: false, position: finished ? 0 : state.position });
    return true;
  }

  function setSleepTimer(minutes: number | null) {
    clearTimeout(sleepTimer);
    deadline = undefined;
    if (minutes) {
      const delay = minutes * 60_000;
      deadline = Date.now() + delay;
      sleepTimer = setTimeout(expireSleepTimer, delay);
    }
    update({ sleepMinutes: minutes });
  }

  async function load(track: Track) {
    release();
    const request = generation;
    update({
      activeTrack: track,
      position: 0,
      duration: 0,
      isPlaying: false,
      loading: true,
      loadError: null,
    });
    try {
      await configure({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: "doNotMix",
      });
      if (request !== generation || expireSleepTimer()) return;

      const sound = createPlayer(track.source, { updateInterval: 500 });
      player = sound;
      subscription = sound.addListener("playbackStatusUpdate", (status) => {
        if (player !== sound || pendingNext !== undefined) return;
        if (status.error) {
          fail(status.error);
          return;
        }
        if (status.didJustFinish) {
          // Release outside the native event, which can detach the finished item.
          pendingNext = setTimeout(() => {
            if (player !== sound || expireSleepTimer()) return;
            const next = tracks[tracks.findIndex(item => item.id === track.id) + 1];
            if (next) {
              void load(next);
            } else {
              release();
              update({ position: 0, isPlaying: false, loading: false });
            }
          }, 0);
          return;
        }
        if (expireSleepTimer() || !status.isLoaded) return;
        update({
          loading: false,
          position: Number.isFinite(status.currentTime) ? status.currentTime * 1000 : 0,
          duration: Number.isFinite(status.duration) ? status.duration * 1000 : 0,
          isPlaying: status.playing,
        });
      });
      play(sound, track);
    } catch {
      if (request === generation) fail("Please try again.");
    }
  }

  function toggle() {
    if (state.loading || !state.activeTrack || expireSleepTimer()) return;
    if (pendingNext !== undefined) {
      release();
      update({ position: 0, isPlaying: false });
    } else if (!player || !player.isLoaded) {
      void load(state.activeTrack);
    } else if (player.playing) {
      player.pause();
    } else {
      try {
        play(player, state.activeTrack);
      } catch {
        fail("Please try again.");
      }
    }
  }

  async function seekTo(target: number) {
    const sound = player;
    if (!sound || state.loading || state.duration <= 0) return;
    try {
      await sound.seekTo(target / 1000);
      if (player === sound) update({ position: target });
    } catch {
      if (player === sound) throw new Error("Could not seek");
    }
  }

  function dispose() {
    clearTimeout(sleepTimer);
    deadline = undefined;
    release();
  }

  return { load, toggle, seekTo, setSleepTimer, dispose };
}
