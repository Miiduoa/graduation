import { parseTaipeiInstant, taipeiDayKey } from '@campus/shared/src/taipeiTime';

const DAY = 86_400_000;

/** Half-open interval from Monday midnight in Taipei, shared by materials and coursework. */
export function courseWeek(now: number | null) {
  const day = now === null ? null : taipeiDayKey(now);
  const midnight = day && parseTaipeiInstant(day);
  if (typeof midnight !== 'number') return () => false;
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay() || 7;
  const start = midnight - (weekday - 1) * DAY;
  return (value: string | null) => {
    const time = value ? parseTaipeiInstant(value) : null;
    return time !== null && time >= start && time < start + 7 * DAY;
  };
}
