import { agentCompareCodeUnits, agentPlainText, agentSignalHref } from './agentPerception';

/**
 * What the user has been doing inside the app, kept on this device only.
 *
 * Only a coarse area and a display label are recorded: never typed text, form
 * contents, search queries or the body of a page. It lets the assistant know
 * where the user is, pick up where they left off, and learn daily habits.
 */
export const AGENT_ACTIVITY_AREAS = [
  'home',
  'timetable',
  'calendar',
  'coursework',
  'grades',
  'announcements',
  'events',
  'food',
  'orders',
  'library',
  'transit',
  'map',
  'dormitory',
  'lostfound',
  'clubs',
  'social',
  'messages',
  'credits',
  'career',
  'card',
  'leave',
  'appeals',
  'schoolinfo',
  'life',
  'search',
  'assistant',
  'settings',
  'account',
  'other',
] as const;
export type AgentActivityArea = (typeof AGENT_ACTIVITY_AREAS)[number];

export type AgentActivityEvent = {
  at: number;
  area: AgentActivityArea;
  /** Short display label such as a course name; '' when the page has none. */
  label: string;
  /** Same-origin path to return to, without query values that identify other people. */
  href: string | null;
};

export const AGENT_ACTIVITY_MAX = 300;
export const AGENT_ACTIVITY_RETENTION_MS = 21 * 24 * 60 * 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TAIPEI_OFFSET = 8 * 60 * MINUTE;

const AREA_LABEL: Record<AgentActivityArea, string> = {
  home: '今日',
  timetable: '課表',
  calendar: '行事曆',
  coursework: '課程與作業',
  grades: '成績',
  announcements: '公告',
  events: '活動',
  food: '美食',
  orders: '訂單',
  library: '圖書館',
  transit: '公車',
  map: '校園地圖',
  dormitory: '宿舍',
  lostfound: '失物招領',
  clubs: '社團',
  social: '社群',
  messages: '訊息',
  credits: '學分規劃',
  career: '職涯',
  card: '學生證',
  leave: '請假',
  appeals: '選課申訴',
  schoolinfo: '學校資訊',
  life: '生活服務',
  search: '搜尋',
  assistant: '助理',
  settings: '設定',
  account: '帳號',
  other: '其他頁面',
};

export function agentActivityAreaLabel(area: AgentActivityArea): string {
  return AREA_LABEL[area];
}

// Staff and operator tools (/admin, /lms-admin, /staff, /teacher, /merchant,
// /leave/review), demos and health checks deliberately fall through to 'other':
// they are not the student's own campus life, and a habit learned there would
// send the assistant suggesting a workbench the user only opens for work.
const ROUTES: ReadonlyArray<readonly [RegExp, AgentActivityArea]> = [
  [/^\/(?:today|today-v2|hub)?$/u, 'home'],
  [/^\/timetable(?:\/|$)/u, 'timetable'],
  [/^\/(?:calendar)(?:\/|$)/u, 'calendar'],
  [/^\/(?:course|classroom|school-courses|school-lms|tronclass|import)(?:\/|$)/u, 'coursework'],
  [/^\/grades(?:\/|$)/u, 'grades'],
  [/^\/announcements(?:\/|$)/u, 'announcements'],
  [/^\/events(?:\/|$)/u, 'events'],
  [/^\/(?:food|cafeteria|shops)(?:\/|$)/u, 'food'],
  [/^\/orders(?:\/|$)/u, 'orders'],
  [/^\/library(?:\/|$)/u, 'library'],
  [/^\/bus(?:\/|$)/u, 'transit'],
  [/^\/map(?:\/|$)/u, 'map'],
  [/^\/dormitory(?:\/|$)/u, 'dormitory'],
  [/^\/lost-found(?:\/|$)/u, 'lostfound'],
  [/^\/(?:clubs|groups)(?:\/|$)/u, 'clubs'],
  [/^\/(?:community|social|friends|explore)(?:\/|$)/u, 'social'],
  [/^\/(?:dms|messages)(?:\/|$)/u, 'messages'],
  [/^\/credit-planner(?:\/|$)/u, 'credits'],
  [/^\/career(?:\/|$)/u, 'career'],
  [/^\/student-card(?:\/|$)/u, 'card'],
  [/^\/leave(?:\/(?!review(?:\/|$))|$)/u, 'leave'],
  [/^\/appeals(?:\/|$)/u, 'appeals'],
  [/^\/school-info(?:\/|$)/u, 'schoolinfo'],
  [/^\/life(?:\/|$)/u, 'life'],
  [/^\/search(?:\/|$)/u, 'search'],
  [/^\/ai-assistant(?:\/|$)/u, 'assistant'],
  [/^\/settings(?:\/|$)/u, 'settings'],
  [/^\/(?:me|profile|auth|login|join|connect|sso|sso-callback|account-deletion|privacy|terms|support|school\/account)(?:\/|$)/u, 'account'],
];

/** '/today/' and '/today' are the same page; only the root keeps its slash. */
function trimTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/u, '') || '/' : pathname;
}

/** Grades pages live under /classroom too; the more specific area wins. */
export function agentActivityAreaForPath(pathname: string): AgentActivityArea {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return 'other';
  const path = trimTrailingSlash(pathname);
  if (/^\/classroom\/grades(?:\/|$)/u.test(path)) return 'grades';
  return ROUTES.find(([pattern]) => pattern.test(path))?.[1] ?? 'other';
}

/**
 * Privacy rule for the stored path (it outlives the visit and may be shown back).
 *
 * - Areas about conversations or other people (messages, social, clubs/groups):
 *   only the first path segment is kept ('/dms/u_12345' -> '/dms'), and any label
 *   is dropped, because the rest names a person, a private thread or a group the
 *   user belongs to.
 * - Areas whose ids point at the user's own course or at public content
 *   (coursework, grades, announcements, events, food): the path is kept, because
 *   returning to that exact course or announcement is the point of remembering it.
 *   They still drop an e-mail-like segment: no course or announcement id has one.
 * - A link that carries a secret to someone else's data (a shared timetable,
 *   '/timetable/s/<token>') is stored as its area root with no label: the token
 *   is a bearer credential and the label would name its owner.
 * - Staff and unknown pages ('other') keep only their first segment: they are
 *   never offered back, and deeper segments there are usually other students'
 *   records ('/admin/students/42').
 * - Every other area: the path is cut before the first segment that looks like an
 *   opaque identifier (uuid, long hex or mixed letter-digit token, a long
 *   mixed-case token, e-mail-like, or a number of 6+ digits). Later segments are
 *   dropped too, since they only make sense under the id
 *   ('/orders/<id>/receipt' -> '/orders').
 * Dot segments are resolved first, so '/food/../dms/x' is treated as '/dms/x'.
 */
const PEOPLE_AREAS: ReadonlySet<AgentActivityArea> = new Set(['messages', 'social', 'clubs']);
const ID_KEEPING_AREAS: ReadonlySet<AgentActivityArea> = new Set(['coursework', 'grades', 'announcements', 'events', 'food']);
const SHARED_SECRET_ROUTES: ReadonlyArray<readonly [RegExp, string]> = [[/^\/timetable\/s(?:\/|$)/u, '/timetable']];

function sharedSecretRoot(path: string): string | null {
  return SHARED_SECRET_ROUTES.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}

/** null when the segment cannot be decoded (a malformed escape is no route word either). */
function decodedSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function contactSegment(segment: string): boolean {
  const text = decodedSegment(segment);
  return text === null || text.includes('@');
}

function opaqueSegment(segment: string): boolean {
  if (contactSegment(segment)) return true;
  const text = decodedSegment(segment) as string;
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/iu.test(text)) return true;
  // Plain numbers and student-number shapes ('s1101234', 'B12-345678'): a short
  // letter prefix does not make a 6+ digit run any less identifying.
  if (/^[A-Za-z]{0,3}[-_]?\d{6,}$/u.test(text)) return true;
  if (/^[0-9a-f]{16,}$/iu.test(text)) return true;
  // Long tokens mixing letters and digits (Firestore ids, base62/base64url) are
  // ids; long all-letter words with hyphens ('material-bookmarks') are routes.
  const compact = text.replace(/[-_]/gu, '');
  if (!/^[A-Za-z0-9]+$/u.test(compact)) return false;
  if (compact.length >= 12 && /\d/u.test(compact) && /[A-Za-z]/u.test(compact)) return true;
  // Random base62/base64url tokens sometimes contain no digit at all (about 1 in
  // 40 for a 22-character one); route words are lowercase, so a long run that
  // mixes cases is a token.
  return compact.length >= 16 && /[a-z]/u.test(compact) && /[A-Z]/u.test(compact);
}

/**
 * A same-origin path without query or hash, dot segments resolved the way the
 * browser would ('%2e' included) and the trailing slash trimmed; null if unsafe.
 */
function cleanPath(pathname: unknown): string | null {
  if (typeof pathname !== 'string') return null;
  const safe = agentSignalHref(pathname.split(/[?#]/u)[0]);
  if (!safe) return null;
  const resolved = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/iu.test(safe) ? new URL(safe, 'https://nuni.tw').pathname : safe;
  return trimTrailingSlash(resolved);
}

function cutAt(segments: readonly string[], cut: number): string {
  if (cut === -1) return segments.length ? `/${segments.join('/')}` : '/';
  return cut === 0 ? '/' : `/${segments.slice(0, cut).join('/')}`;
}

/**
 * The path worth storing for a visit, following the privacy rule above, or null
 * when the path is not a safe same-origin path. Exported so stored history read
 * back from an older version can be cleaned the same way.
 */
export function agentActivityHref(pathname: unknown, area?: AgentActivityArea): string | null {
  const path = cleanPath(pathname);
  if (!path) return null;
  const segments = path.split('/').filter(Boolean);
  const routeArea = agentActivityAreaForPath(path);
  if (PEOPLE_AREAS.has(routeArea) || (area && PEOPLE_AREAS.has(area))) return segments.length ? `/${segments[0]}` : '/';
  const secretRoot = sharedSecretRoot(path);
  if (secretRoot) return secretRoot;
  if (routeArea === 'other' || area === 'other') return cutAt(segments.slice(0, 1), segments.slice(0, 1).findIndex(opaqueSegment));
  if (ID_KEEPING_AREAS.has(area ?? routeArea)) {
    const cut = segments.findIndex(contactSegment);
    return cut === -1 ? path : cutAt(segments, cut);
  }
  const cut = segments.findIndex(opaqueSegment);
  return cut === -1 ? path : cutAt(segments, cut);
}

/** Areas that say nothing about what the user is working on. */
const QUIET_AREAS: ReadonlySet<AgentActivityArea> = new Set(['assistant', 'settings', 'account', 'search', 'other']);

export function agentActivityEvent(input: {
  at: number;
  pathname: string;
  label?: string | null;
  area?: AgentActivityArea;
}): AgentActivityEvent | null {
  if (!Number.isFinite(input.at) || typeof input.pathname !== 'string') return null;
  const raw = cleanPath(input.pathname);
  if (!raw) return null;
  // The area comes from the full path (e.g. /classroom/grades) before ids are cut.
  const area = input.area ?? agentActivityAreaForPath(raw);
  const href = agentActivityHref(raw, area);
  if (!href) return null;
  const personal = PEOPLE_AREAS.has(area) || PEOPLE_AREAS.has(agentActivityAreaForPath(raw)) || sharedSecretRoot(raw) !== null;
  return { at: Math.trunc(input.at), area, label: personal ? '' : agentPlainText(input.label, 60), href };
}

/** Storage may hand back anything; a visit needs at least a finite time. */
function storedVisit(item: unknown): item is AgentActivityEvent {
  return typeof item === 'object' && item !== null && Number.isFinite((item as AgentActivityEvent).at);
}

/**
 * Append a visit. Returning to the same page within two minutes is one visit,
 * and that visit's time moves forward to the latest return so a user who is
 * still on the page still reads as being there.
 * A visit that arrives late (older than the newest stored one) is put in its
 * place instead of discarding the newer history; retention counts back from the
 * newest visit. Returns the same array when nothing changes.
 */
export function recordAgentActivity(
  events: readonly AgentActivityEvent[],
  event: AgentActivityEvent,
): AgentActivityEvent[] {
  if (!event || !Number.isFinite(event.at)) return events.filter(storedVisit);
  const newest = events.reduce((max, item) => (storedVisit(item) && item.at > max ? item.at : max), event.at);
  const kept = events
    .filter((item) => storedVisit(item) && newest - item.at < AGENT_ACTIVITY_RETENTION_MS)
    .sort((a, b) => a.at - b.at);
  if (newest - event.at >= AGENT_ACTIVITY_RETENTION_MS) return kept.slice(-AGENT_ACTIVITY_MAX);
  const unchanged = () =>
    kept.length === events.length && kept.every((item, i) => item === events[i])
      ? (events as AgentActivityEvent[])
      : kept.slice(-AGENT_ACTIVITY_MAX);
  let index = kept.length;
  while (index > 0 && kept[index - 1].at > event.at) index--;
  const last = kept[index - 1];
  const next = kept[index];
  // A late copy of a visit whose time already moved past it belongs to that
  // visit; it may only fill in a missing label, never pull the time back.
  if (next && next.href === event.href && next.at - event.at < 2 * MINUTE) {
    // The newer visit's own label wins over an older one.
    if (next.label || !event.label) return unchanged();
    return [...kept.slice(0, index), { ...next, label: event.label }, ...kept.slice(index + 1)].slice(-AGENT_ACTIVITY_MAX);
  }
  if (last && last.href === event.href && event.at - last.at < 2 * MINUTE) {
    // `last` is the newest visit at or before event.at, so this never moves a
    // visit backwards, and it stays before kept[index] (which is later than event.at).
    const label = event.label || last.label;
    if (label === last.label && event.at === last.at) return unchanged();
    return [...kept.slice(0, index - 1), { ...last, at: event.at, label }, ...kept.slice(index)].slice(-AGENT_ACTIVITY_MAX);
  }
  return [...kept.slice(0, index), event, ...kept.slice(index)].slice(-AGENT_ACTIVITY_MAX);
}

function minuteOfDay(at: number): number {
  const date = new Date(at + TAIPEI_OFFSET);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}
function dayKey(at: number): string {
  return new Date(at + TAIPEI_OFFSET).toISOString().slice(0, 10);
}
/**
 * Routines count a 00:00-04:59 visit as part of the previous evening's night, so
 * a Friday-night session that runs past midnight stays a weekday habit and a
 * Sunday-night one stays a weekend habit. Shifting by five hours only changes the
 * date for those early hours.
 */
const NIGHT_SHIFT = 5 * 60 * MINUTE;
function routineWeekend(at: number): boolean {
  return weekend(at - NIGHT_SHIFT);
}
function weekend(at: number): boolean {
  const day = new Date(at + TAIPEI_OFFSET).getUTCDay();
  return day === 0 || day === 6;
}

export type AgentActivitySummary = {
  /**
   * Where the user is right now: the latest visit within 30 minutes, unless that
   * visit is in a quiet area (settings, assistant, account, search, other); then
   * null, and the page before it shows up in `recent` instead.
   */
  current: AgentActivityEvent | null;
  /** The most recent meaningful pages before the current one, newest first. */
  recent: AgentActivityEvent[];
  /** Areas ordered by distinct days visited during the last 14 days. */
  frequent: { area: AgentActivityArea; days: number; visits: number }[];
};

export function summarizeAgentActivity(events: readonly AgentActivityEvent[], now: number): AgentActivitySummary {
  const ordered = events.filter((event) => storedVisit(event) && event.at <= now).sort((a, b) => a.at - b.at);
  const latest = ordered.at(-1) ?? null;
  // A quiet page is not where the user is "working": the summary is usually read
  // from the assistant itself, and "you are on: assistant" says nothing, while
  // claiming they are still on the previous page would be wrong.
  const current = latest && now - latest.at < 30 * MINUTE && !QUIET_AREAS.has(latest.area) ? latest : null;
  const seen = new Set<string>();
  const recent: AgentActivityEvent[] = [];
  for (const event of [...ordered].reverse()) {
    if (event === current || QUIET_AREAS.has(event.area) || event.area === 'home') continue;
    const key = event.href ?? event.area;
    if (seen.has(key) || (current && key === (current.href ?? current.area))) continue;
    seen.add(key);
    recent.push(event);
    if (recent.length >= 5) break;
  }
  const byArea = new Map<AgentActivityArea, { days: Set<string>; visits: number }>();
  for (const event of ordered) {
    if (now - event.at > 14 * DAY || QUIET_AREAS.has(event.area) || event.area === 'home') continue;
    const row = byArea.get(event.area) ?? { days: new Set<string>(), visits: 0 };
    row.days.add(dayKey(event.at));
    row.visits++;
    byArea.set(event.area, row);
  }
  const frequent = [...byArea.entries()]
    .map(([area, row]) => ({ area, days: row.days.size, visits: row.visits }))
    .sort((a, b) => b.days - a.days || b.visits - a.visits || agentCompareCodeUnits(a.area, b.area));
  return { current, recent, frequent };
}

export type AgentRoutine = {
  area: AgentActivityArea;
  /** Distinct earlier days with a visit around this time of day. */
  days: number;
  /** Typical minute of the day (Taipei) for the visit. */
  minute: number;
  href: string;
};

const ROUTINE_AREAS: ReadonlySet<AgentActivityArea> = new Set([
  'food',
  'transit',
  'library',
  'timetable',
  'coursework',
  'announcements',
  'dormitory',
  'events',
]);
const ROUTINE_HREF: Partial<Record<AgentActivityArea, string>> = {
  food: '/food',
  transit: '/bus',
  library: '/library',
  timetable: '/timetable',
  coursework: '/classroom',
  announcements: '/announcements',
  dormitory: '/dormitory',
  events: '/events',
};

/**
 * Habits worth offering right now: an area the user opened around this time of
 * day on at least three earlier days in the last two weeks (weekdays and
 * weekends are counted apart, late-night visits belonging to the evening before),
 * and has not opened yet in this time window today.
 */
export function agentRoutinesDueNow(events: readonly AgentActivityEvent[], now: number, windowMinutes = 45): AgentRoutine[] {
  if (!Number.isFinite(now)) return [];
  const minute = minuteOfDay(now);
  // Signed distance from now's minute of day, wrapped into [-720, 720).
  const offset = (at: number) => ((((minuteOfDay(at) - minute) % 1440) + 1440 + 720) % 1440) - 720;
  const near = (at: number) => Math.abs(offset(at)) <= windowMinutes;
  const byArea = new Map<AgentActivityArea, { days: Set<number>; minutes: number[]; today: boolean }>();
  for (const event of events) {
    if (!storedVisit(event) || !ROUTINE_AREAS.has(event.area) || event.at > now || now - event.at > 14 * DAY) continue;
    if (!near(event.at)) continue;
    const row = byArea.get(event.area) ?? { days: new Set<number>(), minutes: [], today: false };
    // Which earlier occurrence of this window the visit falls in: 0 is the current
    // one, 1 the same time yesterday, and so on. Counting occurrences rather than
    // calendar dates keeps 04:58 and the next day's 05:02 apart, and keeps
    // yesterday 05:20 from looking like "already opened" at 04:50, wherever the
    // night boundary falls.
    const back = Math.round((now - event.at + offset(event.at) * MINUTE) / DAY);
    // Opened in this window already (also just before midnight, when the window wraps).
    if (back === 0) row.today = true;
    // Judge weekday/weekend by that occurrence of now, so visits on either side of
    // a boundary inside the window land on the same side.
    else if (routineWeekend(now - back * DAY) !== routineWeekend(now)) continue;
    else if (!row.days.has(back)) {
      row.days.add(back);
      row.minutes.push(offset(event.at));
    }
    byArea.set(event.area, row);
  }
  return [...byArea.entries()]
    .filter(([, row]) => !row.today && row.days.size >= 3)
    .map(([area, row]) => ({
      area,
      days: row.days.size,
      // Median of the offsets from now, so visits either side of midnight average correctly.
      minute: (minute + [...row.minutes].sort((a, b) => a - b)[Math.floor(row.minutes.length / 2)] + 1440) % 1440,
      href: ROUTINE_HREF[area] ?? '/',
    }))
    .sort((a, b) => b.days - a.days || agentCompareCodeUnits(a.area, b.area));
}
