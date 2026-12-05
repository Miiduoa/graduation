/** Playback state shared by the current player and future media adapters. */
export function playbackSessionKey(url?: string, materialId?: string, courseName?: string): string {
  return JSON.stringify([url ?? '', materialId ?? null, courseName ?? null]);
}

/** Native callbacks can omit timing or supply invalid values while loading. */
export function playbackSeconds(milliseconds: number | undefined): number | undefined {
  if (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds) || milliseconds < 0) {
    return undefined;
  }
  return milliseconds / 1000;
}

/** Prefer valid native timing, then known duration, then the material estimate. */
export function resolvePlaybackDuration(
  nativeMilliseconds: number | undefined,
  current: number,
  expectedSeconds: number,
): number {
  const nativeDuration = playbackSeconds(nativeMilliseconds);
  if (nativeDuration !== undefined && nativeDuration > 0) return nativeDuration;
  if (Number.isFinite(current) && current > 0) return current;
  return playbackSeconds(expectedSeconds * 1000) ?? 0;
}

export function playbackProgressPercent(position: number, duration: number): number {
  if (!Number.isFinite(position) || position < 0 || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.min(100, (position / duration) * 100);
}
