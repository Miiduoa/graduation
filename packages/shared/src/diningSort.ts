/**
 * Lunch ordering for cafeteria lists: shops that are open now first, then by
 * distance when the catalog provides one, then by name. Opening hours arrive
 * as free text ("平日 11:00–14:00", "11:00–20:00"); text that cannot be read
 * is "unknown" — never guessed open or closed — and sorts between the two.
 * Open/closed is judged in Taipei time, never the viewer's own timezone.
 */

export type DiningOpenState = 'open' | 'unknown' | 'closed';

export type DiningSortFields = {
  name: string;
  openingHours?: string | null;
  /** Metres from the student when the catalog knows it; absent stays absent. */
  distanceMeters?: number | null;
};

const RANGE = /(\d{1,2})[:：](\d{2})\s*[-–—~～至到]\s*(\d{1,2})[:：](\d{2})/g;
const DAY_CHARS: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

/** Taipei weekday (1 = Monday … 7 = Sunday) and minutes past midnight. */
export function taipeiWeekdayMinutes(now: Date): { weekday: number; minutes: number } {
  const taipei = new Date(now.getTime() + 8 * 3_600_000);
  const day = taipei.getUTCDay();
  return {
    weekday: day === 0 ? 7 : day,
    minutes: taipei.getUTCHours() * 60 + taipei.getUTCMinutes(),
  };
}

function daysMentioned(text: string): Set<number> | null {
  const days = new Set<number>();
  if (/平日|週間|週一至週?五|星期一至星期?五/.test(text)) [1, 2, 3, 4, 5].forEach((d) => days.add(d));
  if (/假日|週末|星期六[、,，]?星期?[日天]/.test(text)) [6, 7].forEach((d) => days.add(d));
  if (/每日|每天|全週|整週/.test(text)) [1, 2, 3, 4, 5, 6, 7].forEach((d) => days.add(d));
  for (const match of text.matchAll(/(?:週|星期)([一二三四五六日天])/g)) {
    const day = DAY_CHARS[match[1]];
    if (day) days.add(day);
  }
  return days.size ? days : null;
}

/**
 * Open state from the shop's own hours text at `now` (Taipei time). A weekday
 * qualifier that excludes today means closed; no readable range means unknown.
 */
export function diningOpenState(
  openingHours: string | null | undefined,
  now: Date = new Date(),
): DiningOpenState {
  const text = String(openingHours ?? '').normalize('NFKC').trim();
  if (!text) return 'unknown';
  const ranges = [...text.matchAll(RANGE)].flatMap((match) => {
    const [h1, m1, h2, m2] = match.slice(1).map(Number);
    if (h1 > 23 || h2 > 24 || m1 > 59 || m2 > 59 || (h2 === 24 && m2 !== 0)) return [];
    const from = h1 * 60 + m1;
    const to = h2 * 60 + m2;
    return from === to ? [] : [{ from, to }];
  });
  if (!ranges.length) return 'unknown';
  const { weekday, minutes } = taipeiWeekdayMinutes(now);
  const days = daysMentioned(text);
  if (days && !days.has(weekday)) return 'closed';
  const open = ranges.some(({ from, to }) =>
    from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to,
  );
  return open ? 'open' : 'closed';
}

const OPEN_RANK: Record<DiningOpenState, number> = { open: 0, unknown: 1, closed: 2 };

function distanceOf(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : Number.POSITIVE_INFINITY;
}

/** Open now first, then nearest known distance, then shop name. */
export function compareDiningForLunch(
  a: DiningSortFields,
  b: DiningSortFields,
  now: Date = new Date(),
): number {
  const openOrder =
    OPEN_RANK[diningOpenState(a.openingHours, now)] -
    OPEN_RANK[diningOpenState(b.openingHours, now)];
  if (openOrder !== 0) return openOrder;
  const distanceOrder = distanceOf(a.distanceMeters) - distanceOf(b.distanceMeters);
  if (Number.isFinite(distanceOrder) && distanceOrder !== 0) return distanceOrder;
  if (distanceOf(a.distanceMeters) !== distanceOf(b.distanceMeters))
    return distanceOf(a.distanceMeters) < distanceOf(b.distanceMeters) ? -1 : 1;
  return a.name.localeCompare(b.name, 'zh-TW');
}

export function sortDiningForLunch<T extends DiningSortFields>(
  shops: readonly T[],
  now: Date = new Date(),
): T[] {
  return [...shops].sort((a, b) => compareDiningForLunch(a, b, now));
}
