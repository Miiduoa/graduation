import { sha256 } from 'js-sha256';
import {
  AGENT_AWARENESS_SOURCES,
  parseAgentAwarenessPreferences,
  parseAgentSourceSnapshot,
  parseSourceObservation,
  type AgentAttentionCandidate,
  type AgentAttentionItem,
  type AgentAttentionKind,
  type AgentAwarenessPreferences,
  type AgentSourceSnapshot,
  type SourceObservation,
} from './agentAwareness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const AGENT_ATTENTION_RECHECK_MS = 5 * MINUTE;
export const AGENT_ATTENTION_MAX_SOURCE_AGE_MS = 15 * MINUTE;
export const AGENT_ATTENTION_MAX_CANDIDATES = 50;
export const AGENT_ATTENTION_DUE_THRESHOLDS_MINUTES = [15, 60, 1440] as const;
export type AgentSourceFreshness = 'current' | 'stale' | 'unavailable' | 'not_connected' | 'disabled';
export type AgentAttentionDeliveryDecision =
  | { action: 'deliver'; reason: string }
  | { action: 'defer'; deliverAt: string; reason: string }
  | { action: 'expire' | 'revoke'; reason: string };
export type AgentAttentionContext = {
  now: number;
  preferences: AgentAwarenessPreferences;
  sources: AgentSourceSnapshot[];
  observations: SourceObservation[];
};
export type AgentAttentionPlanInput = AgentAttentionContext & {
  schoolId: string;
  previousObservations?: SourceObservation[];
  existing?: AgentAttentionItem[];
};
export type AgentAttentionPlan = {
  candidates: AgentAttentionCandidate[];
  revokedIds: string[];
  expiredIds: string[];
};
const iso = (value: number) => new Date(value).toISOString();
const time = (value: string | null) => value === null ? null : Date.parse(value);
const active = (row: SourceObservation) => row.state === 'pending' || row.state === 'in_progress';

/** A poll only changes observedAt/validUntil, never the semantic source version. */
export function agentObservationVersion(
  row: Omit<SourceObservation, 'version' | 'observedAt' | 'validUntil'>,
): string {
  return sha256(JSON.stringify([row.id, row.source, row.schoolId, row.kind, [...row.roles].sort(),
    row.title, row.detail, row.href, row.state, row.startsAt, row.endsAt, row.dueAt, row.publishedAt, row.allDay === true]));
}
function semantic(row: SourceObservation): string { return agentObservationVersion(row); }

export function agentSourceFreshness(source: AgentSourceSnapshot, now: number): AgentSourceFreshness {
  if (source.status !== 'ready') return source.status;
  const checked = time(source.checkedAt), until = time(source.validUntil);
  return Number.isFinite(now) && checked !== null && until !== null && checked <= now + 30_000 &&
    checked > now - AGENT_ATTENTION_MAX_SOURCE_AGE_MS && until > now ? 'current' : 'stale';
}
function freshObservation(row: SourceObservation, source: AgentSourceSnapshot | undefined, now: number): boolean {
  const observed = Date.parse(row.observedAt), until = Date.parse(row.validUntil);
  return !!source && agentSourceFreshness(source, now) === 'current' && Number.isFinite(observed) &&
    observed <= now + 30_000 && observed > now - AGENT_ATTENTION_MAX_SOURCE_AGE_MS && until > now;
}
/** Used by summaries as well as the worker; an old completed observation is not current evidence. */
export function currentAgentObservations(context: AgentAttentionContext): SourceObservation[] {
  if (!context.preferences.enabled) return [];
  const sources = new Map(context.sources.map(source => [source.source, source]));
  return context.observations.filter(row => context.preferences.sources[row.source] &&
    row.state !== 'unknown' && freshObservation(row, sources.get(row.source), context.now));
}

type LocalClock = { day: string; hour: number; minute: number };
function clockFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
function localClock(now: number, formatter: Intl.DateTimeFormat): LocalClock {
  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) % 24, minute: Number(get('minute')) };
}
function minuteOfDay(clock: LocalClock): number { return clock.hour * 60 + clock.minute; }
function quietAt(now: number, preferences: AgentAwarenessPreferences, formatter: Intl.DateTimeFormat): boolean {
  const quiet = preferences.quietHours;
  if (!quiet.enabled) return false;
  const parse = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const start = parse(quiet.start), end = parse(quiet.end), current = minuteOfDay(localClock(now, formatter));
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** Search real instants, so DST gaps/repeated hours do not rely on the host timezone. */
export function nextAgentQuietOpenAt(now: number, rawPreferences: AgentAwarenessPreferences): number {
  if (!Number.isFinite(now)) throw new Error('Invalid attention clock');
  const preferences = parseAgentAwarenessPreferences(rawPreferences);
  const formatter = clockFormatter(preferences.quietHours.timeZone);
  if (!quietAt(now, preferences, formatter)) return now;
  const first = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  for (let at = first; at <= first + 3 * DAY; at += MINUTE) {
    if (!quietAt(at, preferences, formatter)) return at;
  }
  throw new Error('No open attention window');
}

/** This is agent timing only. Delivery must also honor the existing channel preferences. */
export function nextAgentAttentionDeliveryAt(now: number, rawPreferences: AgentAwarenessPreferences): number {
  const preferences = parseAgentAwarenessPreferences(rawPreferences);
  const formatter = clockFormatter(preferences.quietHours.timeZone);
  const current = localClock(now, formatter);
  let scheduled = now;
  if (preferences.frequency !== 'immediate') {
    // A periodic worker can arrive a few minutes after the hour; do not postpone that digest another day.
    const inWindow = preferences.frequency === 'hourly' ? current.minute < 15 : current.hour === 8 && current.minute < 15;
    if (!inWindow) {
      const first = Math.floor(now / MINUTE) * MINUTE + MINUTE;
      scheduled = NaN;
      for (let at = first; at <= first + 3 * DAY; at += MINUTE) {
        const local = localClock(at, formatter);
        if (local.minute === 0 && (preferences.frequency === 'hourly' || local.hour === 8)) { scheduled = at; break; }
      }
      if (!Number.isFinite(scheduled)) throw new Error('No attention delivery window');
    }
  }
  return nextAgentQuietOpenAt(scheduled, preferences);
}

function deferred(now: number, until: number, reason: string, requested = now + AGENT_ATTENTION_RECHECK_MS): AgentAttentionDeliveryDecision {
  const next = Math.max(now + 1, requested);
  return next >= until ? { action: 'expire', reason: 'validity_ended_before_delivery' }
    : { action: 'defer', deliverAt: iso(next), reason };
}
function overlaps(left: SourceObservation, right: SourceObservation): boolean {
  const a = time(left.startsAt), b = time(left.endsAt), c = time(right.startsAt), d = time(right.endsAt);
  return a !== null && b !== null && c !== null && d !== null && a < d && c < b;
}

/** Re-run against freshly read sources immediately before creating an in-app notice or sending it. */
export function evaluateAgentAttentionDelivery(
  item: AgentAttentionCandidate | AgentAttentionItem,
  context: AgentAttentionContext,
): AgentAttentionDeliveryDecision {
  const { now, preferences } = context;
  if (!Number.isFinite(now)) throw new Error('Invalid attention clock');
  if (!preferences.enabled || !preferences.sources[item.source]) return { action: 'revoke', reason: 'disabled' };
  const until = Date.parse(item.validUntil);
  if (!Number.isFinite(until) || until <= now) return { action: 'expire', reason: 'expired' };
  const sourceMap = new Map(context.sources.map(source => [source.source, source]));
  const observations = new Map(context.observations.map(row => [row.id, row]));
  const rows: SourceObservation[] = [];
  for (const id of item.observationIds) {
    const row = observations.get(id);
    const source = sourceMap.get(row?.source ?? item.source);
    if (!source || source.status === 'unavailable') return deferred(now, until, 'source_unavailable');
    if (!preferences.sources[source.source] || source.status === 'disabled' || source.status === 'not_connected')
      return { action: 'revoke', reason: 'source_revoked' };
    if (agentSourceFreshness(source, now) !== 'current') return deferred(now, until, 'source_stale');
    if (!row) {
      // A conflict can span sources. With the second row missing, its source is
      // unknown; the primary source's complete page cannot prove its deletion.
      const complete = item.observationIds.length === 1 ? source.coverage === 'complete'
        : AGENT_AWARENESS_SOURCES.filter(key => preferences.sources[key]).every(key => {
          const checked = sourceMap.get(key);
          return checked?.coverage === 'complete' && agentSourceFreshness(checked, now) === 'current';
        });
      return complete ? { action: 'revoke', reason: 'source_missing' } : deferred(now, until, 'coverage_partial');
    }
    if (!freshObservation(row, source, now) || row.state === 'unknown') return deferred(now, until, 'observation_unverified');
    if (row.version !== item.sourceVersions[id]) return { action: 'revoke', reason: 'source_changed' };
    if (!active(row)) return { action: 'revoke', reason: 'source_resolved' };
    rows.push(row);
  }
  if (item.kind === 'conflict' && (rows.length !== 2 || !overlaps(rows[0], rows[1])))
    return { action: 'revoke', reason: 'conflict_resolved' };
  if (item.kind === 'due_soon' && (rows.length !== 1 || !rows[0].dueAt || Date.parse(rows[0].dueAt) <= now))
    return { action: 'expire', reason: 'deadline_passed' };
  if (item.kind === 'event_start' && (rows.length !== 1 || !rows[0].startsAt || Date.parse(rows[0].startsAt) <= now))
    return { action: 'expire', reason: 'event_started' };
  const scheduled = Date.parse(item.deliverAt);
  if (!Number.isFinite(scheduled)) return { action: 'revoke', reason: 'invalid_schedule' };
  if (scheduled > now) return deferred(now, until, 'scheduled', scheduled);
  const open = nextAgentQuietOpenAt(now, preferences);
  if (open > now) return deferred(now, until, 'quiet_hours', open);
  return { action: 'deliver', reason: 'ready' };
}

function dedupeKey(schoolId: string, kind: AgentAttentionKind, identity: unknown): string {
  return `attention:v1:${sha256(JSON.stringify([schoolId, kind, identity]))}`;
}

/** Deterministic facts and timing only: no model, inferred user traits or source-text instructions. */
export function planAgentAttention(input: AgentAttentionPlanInput): AgentAttentionPlan {
  const { now } = input;
  if (!Number.isFinite(now)) throw new Error('Invalid attention clock');
  const preferences = parseAgentAwarenessPreferences(input.preferences);
  const sources = input.sources.map(parseAgentSourceSnapshot);
  const observations = input.observations.map(row => parseSourceObservation(row, input.schoolId));
  if (new Set(sources.map(source => source.source)).size !== sources.length ||
      new Set(observations.map(row => row.id)).size !== observations.length) throw new Error('Duplicate attention source');
  const context: AgentAttentionContext = { now, preferences, sources, observations };
  const result: AgentAttentionPlan = { candidates: [], revokedIds: [], expiredIds: [] };
  const existing = input.existing ?? [];
  for (const item of existing) {
    if (item.state !== 'queued' && item.state !== 'delivered') continue;
    const decision = evaluateAgentAttentionDelivery(item, context);
    if (decision.action === 'revoke') result.revokedIds.push(item.id);
    if (decision.action === 'expire') result.expiredIds.push(item.id);
  }
  if (!preferences.enabled) return result;
  // Keep historical keys, including dismissed/revoked entries: polling or re-enabling cannot replay them.
  const seen = new Set(existing.map(item => item.dedupeKey));
  const previous = new Map((input.previousObservations ?? []).map(row => [row.id, row]));
  const current = currentAgentObservations(context).filter(active);
  const deliveryAt = nextAgentAttentionDeliveryAt(now, preferences);
  const add = (kind: AgentAttentionKind, rows: SourceObservation[], identity: unknown,
    title: string, body: string, validUntil: number) => {
    if (validUntil <= now || deliveryAt >= validUntil) return;
    const key = dedupeKey(input.schoolId, kind, identity);
    if (seen.has(key)) return;
    seen.add(key);
    const sourceVersions: Record<string, string> = Object.create(null);
    for (const row of rows) sourceVersions[row.id] = row.version;
    result.candidates.push({ dedupeKey: key, kind, source: rows[0].source,
      observationIds: rows.map(row => row.id), sourceVersions, title: title.slice(0, 240), body: body.slice(0, 1200),
      href: rows[0].href, createdAt: iso(now), deliverAt: iso(deliveryAt), validUntil: iso(validUntil) });
  };
  for (const row of current) {
    const before = previous.get(row.id);
    if (before && before.source === row.source && before.schoolId === row.schoolId &&
        before.version !== row.version && semantic(before) !== semantic(row)) {
      const end = time(row.endsAt) ?? time(row.dueAt) ?? now + DAY;
      add('source_changed', [row], [row.source, row.id, row.version], `${row.title} 有更新`,
        '來源內容已更新，請開啟原始項目核對最新時間與內容。', Math.min(now + DAY, end));
    }
    if ((row.kind === 'assignment' || row.kind === 'quiz') && row.dueAt) {
      const due = Date.parse(row.dueAt), remaining = due - now;
      const threshold = AGENT_ATTENTION_DUE_THRESHOLDS_MINUTES.find(minutes => remaining > 0 && remaining <= minutes * MINUTE);
      if (threshold !== undefined) add('due_soon', [row], [row.source, row.id, row.dueAt, threshold],
        `${row.title} 即將截止`, '最新來源仍顯示這個項目待處理，請開啟查看截止時間。', due);
    }
    if (row.kind === 'event' && !row.allDay && row.startsAt) {
      const start = Date.parse(row.startsAt);
      if (start > now && start - now <= 30 * MINUTE) add('event_start', [row], [row.source, row.id, row.startsAt],
        `${row.title} 即將開始`, '這筆行程即將開始，請核對時間與地點。', start);
    }
    if (row.kind === 'announcement' && row.publishedAt) {
      const published = Date.parse(row.publishedAt);
      if (published <= now && published > now - DAY) add('announcement', [row], [row.source, row.id, row.version],
        row.title, row.detail || '有一則新的校園公告，請開啟原文查看。', published + DAY);
    }
    if (row.kind === 'review_queue' && !before) add('source_changed', [row], [row.source, row.id, row.version],
      `${row.title} 待核對`, row.detail || '目前有待處理的課務項目，請開啟原工作區查看。', now + DAY);
  }
  const events = current.filter(row => row.kind === 'event' && !row.allDay && row.startsAt && row.endsAt &&
    Date.parse(row.endsAt) > now && Date.parse(row.startsAt) < now + 7 * DAY)
    .sort((a, b) => a.startsAt!.localeCompare(b.startsAt!) || a.id.localeCompare(b.id));
  for (let left = 0; left < events.length; left++) {
    for (let right = left + 1; right < events.length; right++) {
      const a = events[left], b = events[right];
      if (Date.parse(b.startsAt!) >= Date.parse(a.endsAt!)) break;
      if (!overlaps(a, b)) continue;
      const pair = [a, b].sort((x, y) => x.id.localeCompare(y.id));
      add('conflict', pair, pair.map(row => [row.source, row.id, row.startsAt, row.endsAt]), '兩筆行程時間重疊',
        `「${a.title}」與「${b.title}」時間重疊，請核對是否需要調整。`,
        Math.min(Date.parse(a.endsAt!), Date.parse(b.endsAt!)));
    }
  }
  result.candidates.sort((a, b) => a.deliverAt.localeCompare(b.deliverAt) || a.validUntil.localeCompare(b.validUntil) ||
    a.dedupeKey.localeCompare(b.dedupeKey));
  result.candidates = result.candidates.slice(0, AGENT_ATTENTION_MAX_CANDIDATES);
  return result;
}

/** A disabled/missing source always has an explicit status; it is not an empty successful read. */
export function emptyAgentSourceSnapshots(): AgentSourceSnapshot[] {
  return AGENT_AWARENESS_SOURCES.map(source => ({ source, status: 'not_connected', coverage: 'none',
    checkedAt: null, validUntil: null, itemCount: 0, message: null }));
}
