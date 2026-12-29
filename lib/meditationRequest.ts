// Keep playback requests in memory so a link or a restored route cannot start audio.
const REQUEST_LIFETIME_MS = 4_000;
let pending: { userId: string; trackId: number; requestedAt: number } | undefined;

export function requestMeditation(userId: string, trackId: number): void {
  pending = { userId, trackId, requestedAt: Date.now() };
}

export function takeMeditationRequest(userId: string): number | undefined {
  const request = pending;
  pending = undefined;
  if (!request || request.userId !== userId) return undefined;
  const elapsed = Date.now() - request.requestedAt;
  return elapsed >= 0 && elapsed < REQUEST_LIFETIME_MS ? request.trackId : undefined;
}
