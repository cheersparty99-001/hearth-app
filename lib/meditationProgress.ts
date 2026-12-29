// Match the audio player's 500 ms status interval, without changing the playback clock.
const STATUS_INTERVAL = 500;

export function progressFrame(
  position: number,
  duration: number,
  playing: boolean,
  reducedMotion: boolean
) {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) {
    return { ratio: 0, target: 0, milliseconds: 0 };
  }
  const elapsed = Math.min(duration, Math.max(0, position));
  const milliseconds = playing && !reducedMotion
    ? Math.min(STATUS_INTERVAL, duration - elapsed)
    : 0;
  return { ratio: elapsed / duration, target: (elapsed + milliseconds) / duration, milliseconds };
}
