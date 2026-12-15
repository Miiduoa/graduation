export type SheetSample = { t: number; y: number };

/** Matches --duration-sheet-out. */
export const SHEET_EXIT_MS = 220;
/** The most a sheet can be pulled up past its resting place. */
export const SHEET_RUBBER_LIMIT = 48;

/** Follows the finger 1:1 downward; resists upward with a curve that approaches the limit. */
export function sheetOffset(delta: number): number {
  if (delta >= 0) return delta;
  const pull = -delta;
  return -(SHEET_RUBBER_LIMIT * pull) / (pull + SHEET_RUBBER_LIMIT);
}

/**
 * Pixels per millisecond over the last 100ms before release; positive is downward.
 * Pass the release time so a pause before letting go counts as standing still.
 */
export function releaseVelocity(samples: readonly SheetSample[], releaseTime?: number): number {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const end = releaseTime ?? last.t;
  if (end - last.t > 100) return 0;
  const first = samples.find((sample) => end - sample.t <= 100);
  if (!first) return 0;
  const elapsed = end - first.t;
  return elapsed > 0 ? (last.y - first.y) / elapsed : 0;
}

/** A flick down closes from a short drag; a slow drag closes past 40% of the height. */
export function shouldDismissSheet(offset: number, velocity: number, height: number): boolean {
  if (velocity < -0.3) return false;
  if (velocity >= 0.5 && offset > 16) return true;
  return offset > Math.max(height, 1) * 0.4;
}
