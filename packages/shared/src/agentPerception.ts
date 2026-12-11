import { sha256 } from 'js-sha256';
import type { SourceObservation } from './agentAwareness';
import { exclusiveAllDayEnd } from './imports/eventCalendar';
import { buildPersonalToday, personalTimetableTerms } from './imports/today';
import type { PersonalImportRecord } from './imports/types';
import {
  classDate,
  classMeetingKey,
  classMeetingTimes,
  validClassDate,
  validateClassException,
} from './timetable/classExceptions';
import { parseTaipeiInstant } from './taipeiTime';
import { currentTimetableTermKey } from './todayPriority';
import type { CanonicalFeedback, CanonicalTask } from './todaySnapshot';

/**
 * Perception layer for the always-attentive assistant.
 *
 * Every source the assistant may look at is normalised into one `AgentSignal`
 * shape, gathered into an `AgentWorld`, and compared with the previous world to
 * learn what changed while the user was away. Everything here is deterministic
 * and side-effect free so Web, the native app and a server worker can share it.
 * A signal is evidence about the signed-in user's own data; it never grants
 * access and never carries instructions.
 */
export const AGENT_SIGNAL_DOMAINS = [
  'class',
  'calendar',
  'coursework',
  'feedback',
  'announcement',
  'notification',
  'order',
  'library',
  'event',
  'followup',
  'transit',
  'dormitory',
  'lostfound',
  'social',
] as const;
export type AgentSignalDomain = (typeof AGENT_SIGNAL_DOMAINS)[number];

/**
 * open: waiting for the user (unsubmitted work, unread notice, outstanding loan)
 * active: scheduled or in progress (a class meeting, an order being prepared)
 * ready: waiting for the user right now (an order ready for pickup)
 * done / cancelled: resolved; info: nothing to do; unknown: the source could not say.
 */
export const AGENT_SIGNAL_STATES = ['open', 'active', 'ready', 'done', 'cancelled', 'info', 'unknown'] as const;
export type AgentSignalState = (typeof AGENT_SIGNAL_STATES)[number];

export type AgentSignal = {
  /** Stable across polls: `${domain}:${key}`. */
  id: string;
  domain: AgentSignalDomain;
  kind: string;
  /** Groups recurring items (a weekly class) so a rolling window is not mistaken for news. */
  series: string | null;
  title: string;
  detail: string;
  /** Course, shop or board the item belongs to; '' when none. */
  context: string;
  place: string;
  /** Same-origin path, or null when there is nothing to open. */
  href: string | null;
  state: AgentSignalState;
  startsAt: number | null;
  endsAt: number | null;
  dueAt: number | null;
  publishedAt: number | null;
  allDay: boolean;
  /** device: read by this client; server: read by the account's background watcher. */
  origin: 'device' | 'server';
  /** Semantic hash. Poll time is never part of it. */
  version: string;
};

export type AgentSignalInput = {
  domain: AgentSignalDomain;
  key: string;
  kind: string;
  title: string;
  series?: string | null;
  detail?: string | null;
  context?: string | null;
  place?: string | null;
  href?: string | null;
  state?: AgentSignalState;
  startsAt?: number | null;
  endsAt?: number | null;
  dueAt?: number | null;
  publishedAt?: number | null;
  allDay?: boolean;
  origin?: 'device' | 'server';
};

export type AgentCoverageStatus = 'ready' | 'partial' | 'unavailable' | 'missing' | 'off';
export type AgentDomainCoverage = {
  status: AgentCoverageStatus;
  checkedAt: number | null;
  note: string;
  /**
   * The source lists only what is due (or starts) up to this instant. What lies later was not read:
   * it is unknown, not absent. Left out when the source is not bounded this way.
   */
  until?: number;
};
export type AgentWorldPart = {
  domain: AgentSignalDomain;
  status: AgentCoverageStatus;
  checkedAt?: number | null;
  note?: string;
  /** See AgentDomainCoverage.until: how far ahead this source lists items, when it is a window. */
  until?: number | null;
  signals: readonly AgentSignal[];
};
export type AgentWorld = {
  version: 1;
  schoolId: string;
  capturedAt: number;
  coverage: Partial<Record<AgentSignalDomain, AgentDomainCoverage>>;
  signals: AgentSignal[];
};

export type AgentSignalField = 'title' | 'detail' | 'place' | 'state' | 'time' | 'due';
export type AgentWorldChange =
  | { type: 'added'; signal: AgentSignal }
  | { type: 'removed'; signal: AgentSignal }
  | { type: 'updated'; before: AgentSignal; after: AgentSignal; fields: AgentSignalField[] };

export const AGENT_WORLD_MAX_SIGNALS = 600;
export const AGENT_SIGNAL_MAX_PER_DOMAIN = 120;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TAIPEI_OFFSET = 8 * 60 * MINUTE;
const KIND = /^[a-z][a-z0-9_]{0,39}$/;

// Date stops at ±8.64e15 ms; keep a day of margin so the +08:00 shift and next-day maths stay
// inside it. A finite number beyond that would make toISOString throw far from where it came in.
const MAX_INSTANT = 8.64e15 - 2 * DAY;

/** A number that can be placed on the calendar. */
function validInstant(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_INSTANT;
}

function finite(value: number | null | undefined): number | null {
  return validInstant(value) ? Math.trunc(value) : null;
}

/**
 * Tie-break by UTF-16 code units. `localeCompare` follows the runtime's ICU data,
 * so Web and the native app could order equal-time items differently.
 */
export function agentCompareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// An emoji with its optional presentation selector or skin-tone modifier.
const EMOJI_UNIT = String.raw`\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})?`;
// A joiner only means something between two emoji (a family, a profession with skin tone).
const STRAY_ZWJ = new RegExp(String.raw`(?<!${EMOJI_UNIT})\u200D|\u200D(?!\p{Extended_Pictographic})`, 'gu');
// The last, possibly incomplete, joined emoji sequence at the end of a cut.
const TRAILING_EMOJI_SEQUENCE = new RegExp(
  String.raw`${EMOJI_UNIT}(?:\u200D${EMOJI_UNIT})*\u200D?$`,
  'u',
);

// Tag characters are invisible and can carry hidden text; the only legitimate use is a
// subdivision flag (black flag, tag letters or digits, cancel tag), which is kept whole.
const TAG_RUN = /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]+\u{E007F})|[\u{E0000}-\u{E007F}]+/gu;
const REGIONAL_INDICATORS_AT_END = /[\u{1F1E6}-\u{1F1FF}]+$/u;
// Any other invisible format character (soft hyphen, Mongolian vowel separator, annotation marks...)
// is dropped outright, so a filter on the raw text cannot be dodged by hiding one inside a word.
// Joiners left at this point sit inside emoji sequences and well-formed subdivision flags are kept.
// U+2065 is unassigned but sits in the invisible-operator block and renders as nothing.
const OTHER_FORMAT = /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]+\u{E007F})|\u200D|[\p{Cf}\u2065]/gu;

/** Source text is displayed as plain text; strip controls and bidi overrides, never interpret it. */
export function agentPlainText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !(max >= 1)) return '';
  const limit = Math.floor(max);
  const cleaned = value
    .normalize('NFC')
    .replace(TAG_RUN, (_, flag: string | undefined) => flag ?? '')
    // Removed without a space: a joiner between letters is invisible, so no gap appeared there.
    .replace(STRAY_ZWJ, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]+/gu, ' ')
    .replace(OTHER_FORMAT, (match: string, flag: string | undefined) => flag ?? (match === '\u200D' ? match : ''))
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned.length <= limit) return cleaned;
  // Never cut an emoji (surrogate pair) in half.
  let head = cleaned.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, '');
  // Nor a joined emoji sequence: a half family reads as a different emoji.
  const rest = cleaned.slice(head.length);
  if (/\u200D$/u.test(head) || /^(?:\u200D|\uFE0F|\p{Emoji_Modifier})/u.test(rest))
    head = head.replace(TRAILING_EMOJI_SEQUENCE, '');
  // Nor a flag: indicators pair from the start of their run, and a lone one renders as a letter.
  if (/^[\u{1F1E6}-\u{1F1FF}]/u.test(rest)) {
    const run = head.match(REGIONAL_INDICATORS_AT_END)?.[0] ?? '';
    if ([...run].length % 2 === 1) head = head.slice(0, -2);
  }
  // Nor a subdivision flag, whose tag run would be left without its cancel tag.
  if (/^[\u{E0000}-\u{E007F}]/u.test(rest)) head = head.replace(/\u{1F3F4}[\u{E0000}-\u{E007F}]*$/u, '');
  return head.trimEnd() + '…';
}

/** Only same-origin application paths may be opened from an insight. */
export function agentSignalHref(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1500) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (/[\p{Cc}\p{Zl}\p{Zp}\s]/u.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/iu.test(value)) return null;
  try {
    const url = new URL(value, 'https://nuni.tw');
    return url.origin === 'https://nuni.tw' ? value : null;
  } catch {
    return null;
  }
}

export function agentSignalKey(parts: readonly unknown[]): string {
  return sha256(JSON.stringify(parts)).slice(0, 24);
}

function signalVersion(signal: Omit<AgentSignal, 'version'>): string {
  return sha256(
    JSON.stringify([
      signal.id,
      signal.kind,
      signal.series,
      signal.title,
      signal.detail,
      signal.context,
      signal.place,
      signal.href,
      signal.state,
      signal.startsAt,
      signal.endsAt,
      signal.dueAt,
      signal.publishedAt,
      signal.allDay,
    ]),
  ).slice(0, 32);
}

/** Returns null instead of throwing: one malformed source row must not blind the whole world. */
export function agentSignal(input: AgentSignalInput): AgentSignal | null {
  if (!AGENT_SIGNAL_DOMAINS.includes(input.domain) || typeof input.kind !== 'string' || !KIND.test(input.kind))
    return null;
  const key = typeof input.key === 'string' ? input.key : '';
  const title = agentPlainText(input.title, 200);
  if (!key || key.length > 400 || !title) return null;
  const startsAt = finite(input.startsAt);
  let endsAt = finite(input.endsAt);
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) endsAt = null;
  const state = input.state && AGENT_SIGNAL_STATES.includes(input.state) ? input.state : 'unknown';
  const base: Omit<AgentSignal, 'version'> = {
    id: `${input.domain}:${/^[A-Za-z0-9._~-]{1,64}$/.test(key) ? key : agentSignalKey([key])}`,
    domain: input.domain,
    kind: input.kind,
    series: input.series ? `${input.domain}:${agentSignalKey([input.series])}` : null,
    title,
    detail: agentPlainText(input.detail, 500),
    context: agentPlainText(input.context, 120),
    place: agentPlainText(input.place, 120),
    href: agentSignalHref(input.href),
    state,
    startsAt,
    endsAt,
    dueAt: finite(input.dueAt),
    publishedAt: finite(input.publishedAt),
    allDay: input.allDay === true,
    origin: input.origin === 'server' ? 'server' : 'device',
  };
  return { ...base, version: signalVersion(base) };
}

/** The instant that makes a signal relevant: when it starts, is due, or was published. */
export function agentSignalTime(signal: AgentSignal): number | null {
  return signal.startsAt ?? signal.dueAt ?? signal.publishedAt;
}

/** The instant after which a signal is history. */
export function agentSignalEnd(signal: AgentSignal): number | null {
  return signal.endsAt ?? signal.dueAt ?? signal.startsAt ?? signal.publishedAt;
}

function normalizedTitle(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

/** The same real item can be read by this device and by the server watcher. */
function fingerprint(signal: AgentSignal): string {
  return JSON.stringify([
    signal.domain,
    normalizedTitle(signal.title),
    signal.startsAt ?? signal.dueAt ?? signal.publishedAt,
    signal.endsAt,
  ]);
}

/**
 * How much a signal matters at `now`, for choosing what survives the caps:
 * upcoming or running items soonest first, then the most recently finished,
 * then feed items newest first, then items with no time at all.
 */
function relevanceRank(signal: AgentSignal, now: number): [number, number] {
  const time = signal.startsAt ?? signal.dueAt;
  if (time !== null) {
    // A loan borrowed weeks ago but due tomorrow is still ahead of the user: any later
    // end or due instant keeps the item among the upcoming ones.
    const end = Math.max(signal.endsAt ?? time, signal.dueAt ?? time, time);
    return end > now ? [0, time] : [1, -end];
  }
  if (signal.publishedAt !== null) return [2, -signal.publishedAt];
  return [3, 0];
}

function byRelevance(now: number) {
  return (a: AgentSignal, b: AgentSignal) => {
    const [bucketA, keyA] = relevanceRank(a, now);
    const [bucketB, keyB] = relevanceRank(b, now);
    return bucketA - bucketB || keyA - keyB || agentCompareCodeUnits(a.id, b.id);
  };
}

/**
 * Apply the per-domain and total caps. Each domain keeps its most relevant items; when the
 * total is still too large, domains take turns (every domain's best item before any domain's
 * second), so a busy timed domain cannot starve a feed whose newest item is minutes old.
 */
function capSignals(signals: readonly AgentSignal[], now: number): AgentSignal[] {
  const order = byRelevance(now);
  const lanes = AGENT_SIGNAL_DOMAINS.map((domain) =>
    signals
      .filter((signal) => signal.domain === domain)
      .sort(order)
      .slice(0, AGENT_SIGNAL_MAX_PER_DOMAIN),
  );
  const total = lanes.reduce((sum, lane) => sum + lane.length, 0);
  if (total <= AGENT_WORLD_MAX_SIGNALS) return lanes.flat();
  const kept: AgentSignal[] = [];
  for (let rank = 0; kept.length < AGENT_WORLD_MAX_SIGNALS; rank++) {
    const round = lanes.flatMap((lane) => (rank < lane.length ? [lane[rank]] : [])).sort(order);
    kept.push(...round.slice(0, AGENT_WORLD_MAX_SIGNALS - kept.length));
  }
  return kept;
}

function byTimeThenId(a: AgentSignal, b: AgentSignal): number {
  return (
    (agentSignalTime(a) ?? Number.MAX_SAFE_INTEGER) - (agentSignalTime(b) ?? Number.MAX_SAFE_INTEGER) ||
    agentCompareCodeUnits(a.id, b.id)
  );
}

const COVERAGE_RANK: Record<AgentCoverageStatus, number> = { ready: 4, partial: 3, unavailable: 2, missing: 1, off: 0 };

function mergeCoverage(parts: readonly AgentWorldPart[]): AgentDomainCoverage {
  const statuses = parts.map((part) => part.status);
  const some = (status: AgentCoverageStatus) => statuses.includes(status);
  // A source the user never connected does not make a successful read incomplete.
  const status: AgentCoverageStatus =
    some('partial') || (some('ready') && some('unavailable'))
      ? 'partial'
      : some('ready')
        ? 'ready'
        : some('unavailable')
          ? 'unavailable'
          : some('missing')
            ? 'missing'
            : 'off';
  const checked = parts.flatMap((part) => {
    const at = finite(part.checkedAt);
    return at !== null && COVERAGE_RANK[part.status] >= COVERAGE_RANK.partial ? [at] : [];
  });
  const note = parts.map((part) => part.note ?? '').find((value) => value) ?? '';
  // Together the sources are complete only as far as the shortest window among those that were read.
  const bounds = parts.flatMap((part) => {
    const until = finite(part.until);
    return until !== null && COVERAGE_RANK[part.status] >= COVERAGE_RANK.partial ? [until] : [];
  });
  return {
    status,
    checkedAt: checked.length ? Math.min(...checked) : null,
    note: agentPlainText(note, 80),
    ...(bounds.length ? { until: Math.min(...bounds) } : {}),
  };
}

/** Combine every collector's part into one world. Device evidence wins over the server's copy. */
export function buildAgentWorld(input: {
  schoolId: string;
  now: number;
  parts: readonly AgentWorldPart[];
}): AgentWorld {
  // Out-of-range counts too: a world stamped far ahead would make every later capture look older.
  if (!validInstant(input.now)) throw new Error('Invalid perception clock');
  const coverage: AgentWorld['coverage'] = {};
  for (const domain of AGENT_SIGNAL_DOMAINS) {
    const parts = input.parts.filter((part) => part.domain === domain);
    if (parts.length) coverage[domain] = mergeCoverage(parts);
  }
  const byId = new Map<string, AgentSignal>();
  const byFingerprint = new Map<string, string>();
  const ordered = input.parts
    .flatMap((part) => part.signals.filter((signal) => signal.domain === part.domain))
    .sort((a, b) => Number(a.origin === 'server') - Number(b.origin === 'server'));
  // De-duplicate everything first, so which copy wins never depends on what the caps cut.
  for (const signal of ordered) {
    if (byId.has(signal.id)) continue;
    const print = fingerprint(signal);
    // Only the server's copy of an item this device already read is dropped; two distinct
    // items that happen to share a title and time (same-named work in two courses) both stay.
    if (signal.origin === 'server' && byFingerprint.has(print)) continue;
    byId.set(signal.id, signal);
    if (signal.origin !== 'server') byFingerprint.set(print, signal.id);
  }
  // Caps keep what matters now; input order (often oldest first) must not decide.
  const signals = capSignals([...byId.values()], input.now).sort(byTimeThenId);
  return { version: 1, schoolId: input.schoolId, capturedAt: Math.trunc(input.now), coverage, signals };
}

export function agentCoverage(world: AgentWorld | null, domain: AgentSignalDomain): AgentCoverageStatus {
  return world?.coverage[domain]?.status ?? 'off';
}

/** How long a domain that could not be re-read keeps its last known items. */
export const AGENT_WORLD_CARRY_MS = 36 * 60 * 60_000;

/**
 * Keep what is already known about a domain that this capture did not read
 * (the page that loads it was not open, or the read failed). The carried items
 * keep their original check time, and are dropped once that is too old to trust.
 */
export function carryAgentWorld(previous: AgentWorld | null, next: AgentWorld): AgentWorld {
  if (!previous || previous.schoolId !== next.schoolId || previous.capturedAt > next.capturedAt) return next;
  const coverage: AgentWorld['coverage'] = { ...next.coverage };
  const carried: AgentSignal[] = [];
  for (const domain of AGENT_SIGNAL_DOMAINS) {
    const before = previous.coverage[domain];
    const now = next.coverage[domain];
    if (!before || (before.status !== 'ready' && before.status !== 'partial')) continue;
    if (now && now.status !== 'unavailable') continue;
    const checkedAt = before.checkedAt ?? previous.capturedAt;
    if (next.capturedAt - checkedAt > AGENT_WORLD_CARRY_MS) continue;
    coverage[domain] = { ...before, checkedAt };
    carried.push(...previous.signals.filter((signal) => signal.domain === domain));
  }
  if (!carried.length && Object.keys(coverage).length === Object.keys(next.coverage).length) return next;
  const known = new Set(next.signals.map((signal) => signal.id));
  // The same rule as buildAgentWorld: the total cap keeps what matters at capture time.
  const signals = capSignals(
    [...next.signals, ...carried.filter((signal) => !known.has(signal.id))],
    next.capturedAt,
  ).sort(byTimeThenId);
  return { ...next, coverage, signals };
}

function changedFields(before: AgentSignal, after: AgentSignal): AgentSignalField[] {
  const fields: AgentSignalField[] = [];
  if (before.title !== after.title) fields.push('title');
  if (before.detail !== after.detail) fields.push('detail');
  if (before.place !== after.place) fields.push('place');
  if (before.state !== after.state) fields.push('state');
  if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt || before.allDay !== after.allDay)
    fields.push('time');
  if (before.dueAt !== after.dueAt) fields.push('due');
  return fields;
}

/** The item lies later than a windowed read reached. An item with no time is never beyond a window. */
function beyond(signal: AgentSignal, until: number | undefined): boolean {
  if (until === undefined) return false;
  const time = agentSignalTime(signal);
  return time !== null && time > until;
}

/** Rolling feeds only ever grow at the top; an item leaving the list is not a deletion. */
const FEED_DOMAINS: ReadonlySet<AgentSignalDomain> = new Set(['announcement', 'notification', 'feedback', 'social']);

/**
 * What changed between two captures of the same campus.
 *
 * The first capture is a baseline and reports nothing. An addition needs a
 * complete earlier read (otherwise the item may simply not have been read
 * before); a removal needs both reads complete and an item that was still in
 * the future, so an elapsed class or a truncated page is never "cancelled".
 * A source that lists only a window ahead (coverage.until) says nothing about
 * what lies beyond it: an item first seen past the earlier read's window is not
 * new, and an item past the later read's window is not gone.
 */
export function diffAgentWorlds(previous: AgentWorld | null, next: AgentWorld): AgentWorldChange[] {
  if (!previous || previous.schoolId !== next.schoolId || previous.capturedAt > next.capturedAt) return [];
  const before = new Map(previous.signals.map((signal) => [signal.id, signal]));
  const after = new Map(next.signals.map((signal) => [signal.id, signal]));
  // An item still present under its own id cannot be another item "re-read under another origin".
  const beforePrints = new Set(previous.signals.filter((signal) => !after.has(signal.id)).map(fingerprint));
  const afterPrints = new Set(next.signals.filter((signal) => !before.has(signal.id)).map(fingerprint));
  const seriesBefore = new Set(previous.signals.flatMap((signal) => (signal.series ? [signal.series] : [])));
  const seriesAfter = new Set(next.signals.flatMap((signal) => (signal.series ? [signal.series] : [])));
  const changes: AgentWorldChange[] = [];
  for (const signal of next.signals) {
    const earlier = before.get(signal.id);
    if (earlier) {
      if (earlier.version === signal.version) continue;
      const fields = changedFields(earlier, signal);
      if (fields.length) changes.push({ type: 'updated', before: earlier, after: signal, fields });
      continue;
    }
    if (agentCoverage(previous, signal.domain) !== 'ready') continue;
    if (!['ready', 'partial'].includes(agentCoverage(next, signal.domain))) continue;
    // The same item re-read under another origin, or next week's meeting of a known class.
    if (beforePrints.has(fingerprint(signal))) continue;
    if (signal.series && seriesBefore.has(signal.series)) continue;
    const end = agentSignalEnd(signal);
    if (end !== null && end <= next.capturedAt && !FEED_DOMAINS.has(signal.domain)) continue;
    // Past the window the earlier read covered: it may have been there all along.
    if (beyond(signal, previous.coverage[signal.domain]?.until)) continue;
    changes.push({ type: 'added', signal });
  }
  for (const signal of previous.signals) {
    if (after.has(signal.id) || FEED_DOMAINS.has(signal.domain)) continue;
    if (agentCoverage(previous, signal.domain) !== 'ready' || agentCoverage(next, signal.domain) !== 'ready') continue;
    if (afterPrints.has(fingerprint(signal))) continue;
    if (signal.series && seriesAfter.has(signal.series)) continue;
    const end = agentSignalEnd(signal);
    if (end === null || end <= next.capturedAt) continue;
    if (signal.state === 'done' || signal.state === 'cancelled') continue;
    // Past the window this read covers: not listed is not the same as gone.
    if (beyond(signal, next.coverage[signal.domain]?.until)) continue;
    changes.push({ type: 'removed', signal });
  }
  const rank = { updated: 0, added: 1, removed: 2 } as const;
  const subject = (change: AgentWorldChange) => (change.type === 'updated' ? change.after : change.signal);
  return changes.sort(
    (a, b) =>
      rank[a.type] - rank[b.type] ||
      (agentSignalTime(subject(a)) ?? Number.MAX_SAFE_INTEGER) -
        (agentSignalTime(subject(b)) ?? Number.MAX_SAFE_INTEGER) ||
      agentCompareCodeUnits(subject(a).id, subject(b).id),
  );
}

// ---------------------------------------------------------------------------
// Adapters from data shapes that Web and the native app already share.
// ---------------------------------------------------------------------------

export type AgentSignalBatch = { status: AgentCoverageStatus; note: string; signals: AgentSignal[] };

function isRecord(row: unknown): row is PersonalImportRecord {
  return typeof row === 'object' && row !== null;
}

function dayAt(date: string, clock = '12:00'): Date {
  return new Date(`${date}T${clock}:00+08:00`);
}
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00+08:00`) + days * DAY).toISOString().slice(0, 10);
}
function clock(value: string | undefined): value is string {
  return value !== undefined && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}
/** A whole number of days in [1, max]; a malformed value falls back instead of reading nothing. */
function dayCount(value: number | undefined, fallback: number, max: number): number {
  const days = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.max(1, Math.min(max, days));
}

/**
 * Class meetings for the coming days from the saved weekly timetable, including
 * recorded one-off changes. A timetable of another term is reported as stale
 * instead of being presented as today's classes.
 */
export function agentSignalsFromTimetable(
  records: readonly PersonalImportRecord[],
  options: { schoolId: string; now: number; days?: number },
): AgentSignalBatch {
  // Without a clock "this week" is undefined; say so rather than guess or throw.
  if (!validInstant(options?.now)) return { status: 'unavailable', note: 'invalid_clock', signals: [] };
  // An unreadable list is not an empty timetable: "no class" must not be claimed from it.
  if (!Array.isArray(records)) return { status: 'unavailable', note: 'invalid_records', signals: [] };
  const now = new Date(options.now);
  const rows = records.filter(
    (row) => isRecord(row) && row.kind === 'timetable' && row.schoolId === options.schoolId,
  );
  const terms = personalTimetableTerms(rows, options.schoolId);
  if (!terms.length) return { status: 'missing', note: 'no_timetable', signals: [] };
  const current = currentTimetableTermKey(rows, options.schoolId, now);
  // A hand-entered timetable has no term label; it is the user's own "now" even when an
  // older labelled import sorts ahead of it.
  const unlabelled = terms.find((term) => term.academicYear === '未填' && term.semester === '未填');
  if (!current && !unlabelled) return { status: 'missing', note: 'stale_term', signals: [] };
  const termKey = current ?? unlabelled!.key;
  const today = classDate(now);
  const days = dayCount(options.days, 7, 14);
  const dayStart = Date.parse(`${today}T00:00:00+08:00`);
  const horizon = Date.parse(`${addDays(today, days)}T00:00:00+08:00`);
  const signals = new Map<string, AgentSignal>();
  let unplaced = 0;
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(today, offset);
    const view = buildPersonalToday(rows, {
      schoolId: options.schoolId,
      termKey,
      now: offset === 0 ? now : dayAt(date),
    });
    unplaced = Math.max(unplaced, view.unplacedCount);
    for (const entry of view.today) {
      // Today's finished meetings stay so the day can be described as a whole.
      if (entry.endAt <= dayStart || entry.startAt >= horizon) continue;
      const series = classMeetingKey(entry.row);
      const moved = classDate(new Date(entry.startAt)) !== entry.originalDate;
      const [usualStart, usualEnd] = classMeetingTimes(entry.row);
      // A same-day move keeps the date, so only the usual time explains the change.
      const retimed =
        !moved && clock(usualStart) && (entry.startTime !== usualStart || entry.endTime !== usualEnd);
      const change = moved
        ? `由 ${entry.originalDate} 調整到這個時段`
        : !retimed
          ? ''
          : // "Moved from 10:10" would be false when only the end changed (an extended class).
            entry.startTime === usualStart && clock(usualEnd)
            ? `這一次下課時間由 ${usualEnd} 改為 ${entry.endTime}`
            : `這一次由 ${usualStart} 調到這個時段`;
      // A move is exactly when a clash is easy to miss, so the clash is never hidden behind it.
      const clash = entry.conflict ? '與另一堂課時段重疊' : '';
      const signal = agentSignal({
        domain: 'class',
        key: agentSignalKey([series, entry.originalDate]),
        kind: 'meeting',
        series,
        title: entry.row.title,
        context: entry.row.teacher,
        place: entry.row.location,
        detail: [change, clash].filter(Boolean).join('，'),
        href: '/timetable',
        state: 'active',
        startsAt: entry.startAt,
        endsAt: entry.endAt,
      });
      if (signal) signals.set(signal.id, signal);
    }
  }
  // A recorded cancellation is news in itself; the weekly view simply omits the meeting.
  for (const row of rows) {
    if (`${row.academicYear}|${row.semester}` !== termKey) continue;
    const [start, end] = classMeetingTimes(row);
    if (!clock(start) || !clock(end)) continue;
    for (const change of row.classExceptions ?? []) {
      if (change.kind !== 'cancel') continue;
      try {
        validateClassException(change);
      } catch {
        continue;
      }
      const startsAt = Date.parse(`${change.originalDate}T${start}:00+08:00`);
      const endsAt = Date.parse(`${change.originalDate}T${end}:00+08:00`);
      if (!(endsAt > dayStart) || startsAt >= horizon) continue;
      const series = classMeetingKey(row);
      const signal = agentSignal({
        domain: 'class',
        key: agentSignalKey([series, change.originalDate]),
        kind: 'meeting',
        series,
        title: row.title,
        context: row.teacher,
        place: row.location,
        detail: '這一次已記錄為停課',
        href: '/timetable',
        state: 'cancelled',
        startsAt,
        endsAt,
      });
      if (signal && !signals.has(signal.id)) signals.set(signal.id, signal);
    }
  }
  return {
    status: unplaced > 0 ? 'partial' : 'ready',
    note: unplaced > 0 ? 'unplaced_rows' : '',
    signals: [...signals.values()],
  };
}

/** Personal events saved for this account and campus. All-day ranges keep their exclusive end. */
export function agentSignalsFromPersonalEvents(
  records: readonly PersonalImportRecord[],
  options: { schoolId: string; now: number; days?: number },
): AgentSignalBatch {
  if (!validInstant(options?.now)) return { status: 'unavailable', note: 'invalid_clock', signals: [] };
  if (!Array.isArray(records)) return { status: 'unavailable', note: 'invalid_records', signals: [] };
  const today = classDate(new Date(options.now));
  const from = Date.parse(`${today}T00:00:00+08:00`);
  const to = from + dayCount(options.days, 14, 60) * DAY;
  const signals: AgentSignal[] = [];
  for (const row of records) {
    if (!isRecord(row) || row.kind !== 'events' || row.schoolId !== options.schoolId) continue;
    if (!row.date || !validClassDate(row.date)) continue;
    // Only a real boolean decides; a stored "false" string would otherwise block the whole day.
    const allDay = typeof row.allDay === 'boolean' ? row.allDay : !row.startTime;
    let startsAt: number;
    let endsAt: number;
    if (allDay) {
      const endDate = exclusiveAllDayEnd(row.date, row.endDate);
      if (!endDate || !validClassDate(endDate)) continue;
      startsAt = Date.parse(`${row.date}T00:00:00+08:00`);
      endsAt = Date.parse(`${endDate}T00:00:00+08:00`);
    } else {
      if (!clock(row.startTime)) continue;
      const explicitEnd = row.endDate && validClassDate(row.endDate) ? row.endDate : null;
      startsAt = Date.parse(`${row.date}T${row.startTime}:00+08:00`);
      if (!clock(row.endTime) || (!explicitEnd && row.endTime === row.startTime)) {
        // Equal times mark a moment (a meeting point), not a 24-hour block that would erase free time.
        endsAt = startsAt + 60 * MINUTE;
      } else {
        // "23:00-01:00" without an end date can only mean the night into the next day.
        const endDate = explicitEnd ?? (row.endTime < row.startTime ? addDays(row.date, 1) : row.date);
        endsAt = Date.parse(`${endDate}T${row.endTime}:00+08:00`);
      }
    }
    // Today's finished events stay, like today's finished classes, so the day reads as a whole.
    if (!(endsAt > startsAt) || endsAt <= from || startsAt >= to) continue;
    const signal = agentSignal({
      domain: 'calendar',
      key: agentSignalKey([row.id]),
      kind: 'event',
      title: row.title,
      place: row.location,
      href: '/calendar',
      state: 'active',
      startsAt,
      endsAt,
      allDay,
    });
    if (signal) signals.push(signal);
  }
  signals.sort((a, b) => a.startsAt! - b.startsAt! || agentCompareCodeUnits(a.id, b.id));
  return { status: 'ready', note: '', signals };
}

/** A row whose identity is unusable would collapse into one id with every other such row. */
function hasCanonicalId(row: unknown): boolean {
  if (typeof row !== 'object' || row === null) return false;
  const id = (row as { canonicalId?: unknown }).canonicalId;
  return typeof id === 'string' && id !== '';
}

/** Pending coursework already merged for the home page. Listed tasks are not yet submitted. */
export function agentSignalsFromTasks(tasks: readonly CanonicalTask[]): AgentSignal[] {
  if (!Array.isArray(tasks)) return [];
  return tasks.flatMap((task: CanonicalTask) => {
    if (!hasCanonicalId(task)) return [];
    const signal = agentSignal({
      domain: 'coursework',
      key: agentSignalKey([task.canonicalId]),
      kind: task.kind,
      title: task.title,
      context: task.courseName,
      detail: task.acceptsLate ? '可補交' : '',
      href: task.href,
      state: 'open',
      dueAt: task.dueMs,
    });
    return signal ? [signal] : [];
  });
}

/** Published teacher feedback. Only the fact and the score are kept, never the comment text. */
export function agentSignalsFromFeedback(feedback: readonly CanonicalFeedback[]): AgentSignal[] {
  if (!Array.isArray(feedback)) return [];
  return feedback.flatMap((row: CanonicalFeedback) => {
    if (!hasCanonicalId(row)) return [];
    // A stamp without a zone is Taipei wall time, whatever zone the device is in.
    const reviewed = typeof row.reviewedAt === 'string' && row.reviewedAt ? parseTaipeiInstant(row.reviewedAt) : null;
    const signal = agentSignal({
      domain: 'feedback',
      key: agentSignalKey([row.canonicalId, row.reviewedAt]),
      kind: row.kind === 'quiz' ? 'quiz_result' : 'assignment_result',
      title: row.title,
      context: row.courseName,
      detail: row.score !== null && Number.isFinite(row.score) ? `得分 ${row.score}` : '老師已回饋',
      href: row.href,
      state: 'info',
      publishedAt: validInstant(reviewed) ? reviewed : null,
    });
    return signal ? [signal] : [];
  });
}

const OBSERVATION_STATE: Record<SourceObservation['state'], AgentSignalState> = {
  pending: 'open',
  in_progress: 'open',
  completed: 'done',
  closed: 'done',
  cancelled: 'cancelled',
  unknown: 'unknown',
};

/** Observations made by the account's server-side watcher, for the same campus only. */
export function agentSignalsFromObservations(
  observations: readonly SourceObservation[],
  schoolId: string,
): AgentSignal[] {
  const time = (value: string | null) => {
    const at = value === null ? NaN : Date.parse(value);
    return Number.isFinite(at) ? at : null;
  };
  return observations.flatMap((row) => {
    if (row.schoolId !== schoolId) return [];
    // The watcher files both under "calendar"; only class meetings open the timetable.
    const classMeeting = row.source === 'calendar' && row.kind === 'event' && /^\/timetable(?:[?#]|$)/.test(row.href);
    const domain: AgentSignalDomain =
      row.kind === 'announcement'
        ? 'announcement'
        : row.kind === 'event'
          ? classMeeting
            ? 'class'
            : 'calendar'
          : 'coursework';
    const state: AgentSignalState =
      row.kind === 'event'
        ? row.state === 'cancelled'
          ? 'cancelled'
          : 'active'
        : row.kind === 'announcement'
          ? 'info'
          : OBSERVATION_STATE[row.state];
    const signal = agentSignal({
      domain,
      key: agentSignalKey([row.source, row.id]),
      kind: row.kind === 'event' ? (classMeeting ? 'meeting' : 'event') : row.kind,
      series: classMeeting ? `server:${row.title}` : null,
      title: row.title,
      detail: row.kind === 'event' ? '' : row.detail,
      context: row.source === 'tronclass' ? 'TronClass' : '',
      href: row.href,
      state,
      startsAt: time(row.startsAt),
      endsAt: time(row.endsAt),
      dueAt: time(row.dueAt),
      publishedAt: time(row.publishedAt),
      allDay: row.allDay === true,
      origin: 'server',
    });
    return signal ? [signal] : [];
  });
}

// ---------------------------------------------------------------------------
// Reading the world: the facts every surface (feed, greeting, answers) shares.
// ---------------------------------------------------------------------------

export type AgentDayPart = 'night' | 'morning' | 'noon' | 'afternoon' | 'evening';

export function agentDayPart(now: number): AgentDayPart {
  const hour = new Date(now + TAIPEI_OFFSET).getUTCHours();
  if (hour < 5) return 'night';
  if (hour < 11) return 'morning';
  if (hour < 14) return 'noon';
  if (hour < 18) return 'afternoon';
  return hour < 23 ? 'evening' : 'night';
}

/** '' for an invalid clock, so callers comparing days never match a real one. */
export function agentTaipeiDay(now: number): string {
  if (!validInstant(now)) return '';
  return new Date(now + TAIPEI_OFFSET).toISOString().slice(0, 10);
}

export function agentDayStart(now: number): number {
  if (!validInstant(now)) return NaN;
  return Date.parse(`${agentTaipeiDay(now)}T00:00:00+08:00`);
}

export type AgentFreeWindow = { startsAt: number; endsAt: number };

/** How long past its deadline open work still counts as overdue rather than long forgotten. */
export const AGENT_OVERDUE_WINDOW_MS = 14 * DAY;

export type AgentNow = {
  now: number;
  day: string;
  part: AgentDayPart;
  /** Timed commitments (classes and timed events) still ahead or running today. */
  today: AgentSignal[];
  /** Every timed commitment of today, finished ones included. */
  wholeDay: AgentSignal[];
  current: AgentSignal | null;
  next: AgentSignal | null;
  /** First class or timed event of tomorrow. */
  tomorrowFirst: AgentSignal | null;
  tomorrowCount: number;
  /** Open coursework ordered by deadline; overdue first. */
  openWork: AgentSignal[];
  /** Open work whose deadline passed at most AGENT_OVERDUE_WINDOW_MS ago, oldest first. */
  overdue: AgentSignal[];
  /** Open work past its deadline by more than AGENT_OVERDUE_WINDOW_MS that the source still lists, oldest first. */
  staleOverdue: AgentSignal[];
  dueToday: AgentSignal[];
  dueSoon: AgentSignal[];
  /** Gaps of at least 30 minutes between now and the end of today's commitments (08:00–22:00). */
  freeWindows: AgentFreeWindow[];
  /** False when the timetable is missing or stale: "no class" must not be claimed. */
  scheduleKnown: boolean;
  /** True only when the class timetable was read in full ('ready'); scheduleKnown also accepts 'partial'. */
  scheduleComplete: boolean;
  /** Coursework was read at least in part ('ready' or 'partial'). */
  courseworkKnown: boolean;
  /** True only when coursework was read in full ('ready'): "nothing is due" may be claimed. */
  courseworkComplete: boolean;
  /**
   * The coursework source lists only what is due up to this instant (see AgentDomainCoverage.until);
   * null when it is not a window. "Nothing is due" may be claimed only up to here.
   */
  courseworkUntil: number | null;
};

function busy(signal: AgentSignal): boolean {
  return (
    (signal.domain === 'class' || signal.domain === 'calendar' || signal.domain === 'event') &&
    !signal.allDay &&
    signal.state !== 'cancelled' &&
    signal.state !== 'done' &&
    signal.startsAt !== null &&
    signal.endsAt !== null
  );
}

/** Free time is only computed from a known schedule and never extends past 22:00. */
export function agentFreeWindows(world: AgentWorld, now: number, minMinutes = 30): AgentFreeWindow[] {
  const known = ['ready', 'partial'].includes(agentCoverage(world, 'class'));
  if (!known || !validInstant(now)) return [];
  // At least one minute: a zero or negative minimum would emit empty or backwards windows.
  const minimum = Number.isFinite(minMinutes) ? Math.max(1, minMinutes) : 30;
  const dayStart = agentDayStart(now);
  const from = Math.max(now, dayStart + 8 * 60 * MINUTE);
  const until = dayStart + 22 * 60 * MINUTE;
  if (from >= until) return [];
  const blocks = world.signals
    .filter((signal) => busy(signal) && signal.endsAt! > from && signal.startsAt! < until)
    .map((signal) => ({ startsAt: signal.startsAt!, endsAt: signal.endsAt! }))
    .sort((a, b) => a.startsAt - b.startsAt);
  const windows: AgentFreeWindow[] = [];
  let cursor = from;
  for (const block of blocks) {
    if (block.startsAt - cursor >= minimum * MINUTE) windows.push({ startsAt: cursor, endsAt: block.startsAt });
    cursor = Math.max(cursor, block.endsAt);
  }
  if (until - cursor >= minimum * MINUTE) windows.push({ startsAt: cursor, endsAt: until });
  return windows;
}

/** One reading of "where the user is in their day", shared by every surface. */
export function readAgentNow(world: AgentWorld, now: number): AgentNow {
  if (!validInstant(now)) {
    // Nothing can be placed relative to an unknown "now", so nothing is claimed as known.
    return {
      now,
      day: '',
      part: agentDayPart(now),
      today: [],
      wholeDay: [],
      current: null,
      next: null,
      tomorrowFirst: null,
      tomorrowCount: 0,
      openWork: [],
      overdue: [],
      staleOverdue: [],
      dueToday: [],
      dueSoon: [],
      freeWindows: [],
      scheduleKnown: false,
      scheduleComplete: false,
      courseworkKnown: false,
      courseworkComplete: false,
      courseworkUntil: null,
    };
  }
  const dayStart = agentDayStart(now);
  const dayEnd = dayStart + DAY;
  const timed = world.signals.filter(busy);
  const wholeDay = timed
    .filter((signal) => signal.endsAt! > dayStart && signal.startsAt! < dayEnd)
    .sort((a, b) => a.startsAt! - b.startsAt! || agentCompareCodeUnits(a.id, b.id));
  const today = wholeDay.filter((signal) => signal.endsAt! > now);
  const tomorrow = timed
    .filter((signal) => signal.startsAt! >= dayEnd && signal.startsAt! < dayEnd + DAY)
    .sort((a, b) => a.startsAt! - b.startsAt! || agentCompareCodeUnits(a.id, b.id));
  const openWork = world.signals
    .filter((signal) => signal.domain === 'coursework' && signal.state === 'open')
    .sort(
      (a, b) =>
        (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
        agentCompareCodeUnits(a.id, b.id),
    );
  const scheduleCoverage = agentCoverage(world, 'class');
  const courseworkCoverage = agentCoverage(world, 'coursework');
  const late = openWork.filter((signal) => signal.dueAt !== null && signal.dueAt <= now);
  const overdueSince = now - AGENT_OVERDUE_WINDOW_MS;
  return {
    now,
    day: agentTaipeiDay(now),
    part: agentDayPart(now),
    today,
    wholeDay,
    current: today.find((signal) => signal.startsAt! <= now) ?? null,
    next: today.find((signal) => signal.startsAt! > now) ?? null,
    tomorrowFirst: tomorrow[0] ?? null,
    tomorrowCount: tomorrow.length,
    openWork,
    overdue: late.filter((signal) => signal.dueAt! >= overdueSince),
    staleOverdue: late.filter((signal) => signal.dueAt! < overdueSince),
    dueToday: openWork.filter((signal) => signal.dueAt !== null && signal.dueAt > now && signal.dueAt < dayEnd),
    dueSoon: openWork.filter((signal) => signal.dueAt !== null && signal.dueAt >= dayEnd && signal.dueAt < now + 3 * DAY),
    freeWindows: agentFreeWindows(world, now),
    scheduleKnown: scheduleCoverage === 'ready' || scheduleCoverage === 'partial',
    scheduleComplete: scheduleCoverage === 'ready',
    courseworkKnown: courseworkCoverage === 'ready' || courseworkCoverage === 'partial',
    courseworkComplete: courseworkCoverage === 'ready',
    courseworkUntil:
      courseworkCoverage === 'ready' || courseworkCoverage === 'partial' ? (world.coverage.coursework?.until ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Phrasing shared by every surface, always in Taipei time.
// ---------------------------------------------------------------------------

const WEEKDAY = '日一二三四五六';
const pad = (value: number) => String(value).padStart(2, '0');

export function agentClock(at: number): string {
  if (!validInstant(at)) return '';
  const date = new Date(at + TAIPEI_OFFSET);
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

// Han, Bopomofo, kana, CJK symbols and full-width forms read as Chinese text: no space after 在.
const CJK_START = /^[\p{Script=Han}\p{Script=Bopomofo}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u;

/** 在主顧 101 / 在 M101 / '' when there is no place. */
export function agentAt(place: string): string {
  const text = typeof place === 'string' ? place.trim() : '';
  if (!text) return '';
  return CJK_START.test(text) ? `在${text}` : `在 ${text}`;
}

/** 今天 14:10 / 明天 09:10 / 週五 23:59 / 12/20（週日）23:59 */
export function agentWhen(at: number, now: number): string {
  if (!validInstant(at) || !validInstant(now)) return '';
  const days = Math.round((agentDayStart(at) - agentDayStart(now)) / DAY);
  const time = agentClock(at);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `明天 ${time}`;
  if (days === 2) return `後天 ${time}`;
  if (days === -1) return `昨天 ${time}`;
  const date = new Date(at + TAIPEI_OFFSET);
  const weekday = `週${WEEKDAY[date.getUTCDay()]}`;
  if (days > 2 && days < 7) return `${weekday} ${time}`;
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}（${weekday}）${time}`;
}

/**
 * The last whole day a windowed read covers (see AgentDomainCoverage.until), as people say it:
 * 今天 / 明天 / 週日 / 12/20（週日）. '' when the window ends before today is over, so that no day
 * is covered in full.
 */
export function agentReachDay(until: number, now: number): string {
  if (!validInstant(until) || !validInstant(now)) return '';
  const day = agentDayStart(until);
  // The last millisecond of a day closes it; any earlier instant leaves that day covered only in part.
  const whole = until >= day + DAY - 1 ? day : day - DAY;
  if (whole < agentDayStart(now)) return '';
  return agentWhen(whole, now).replace(/\s?\d{2}:\d{2}$/u, '');
}

/**
 * Whether the coursework read speaks for everything due up to `instant`. False when the source is a
 * window that ends earlier: "nothing is due by then" was not read, so it must not be claimed.
 */
export function agentWorkReaches(reading: Pick<AgentNow, 'courseworkUntil'>, instant: number): boolean {
  return reading.courseworkUntil === null || reading.courseworkUntil >= instant;
}

/** 5 分鐘 / 2 小時 / 1 小時 30 分 / 1 天 14 小時 / 5 天 */
export function agentSpan(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.max(1, Math.round(Math.abs(ms) / MINUTE));
  if (minutes < 60) return `${minutes} 分鐘`;
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest >= 5 && hours < 6 ? `${hours} 小時 ${rest} 分` : `${hours} 小時`;
  }
  // Under three days the hours still matter: "1 天 14 小時" is not "2 天".
  const hours = Math.round(minutes / 60);
  if (hours < 72) return hours % 24 ? `${Math.floor(hours / 24)} 天 ${hours % 24} 小時` : `${hours / 24} 天`;
  return `${Math.round(hours / 24)} 天`;
}
