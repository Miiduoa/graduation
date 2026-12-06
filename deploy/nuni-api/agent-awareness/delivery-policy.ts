/** Delivery-time attention policy for the packaged nuni-api host. No provider setup. */
export const AGENT_AWARENESS_SOURCES = ['coursework', 'calendar', 'announcements', 'tronclass'] as const;
export type AgentAwarenessSource = (typeof AGENT_AWARENESS_SOURCES)[number];
export type AgentAwarenessPreferences = {
  enabled: boolean;
  sources: Record<AgentAwarenessSource, boolean>;
  frequency: 'immediate' | 'hourly' | 'daily';
  quietHours: { enabled: boolean; start: string; end: string; timeZone: string };
};
export type AgentSourceSnapshot = {
  source: AgentAwarenessSource;
  status: 'ready' | 'unavailable' | 'not_connected' | 'disabled';
  coverage: 'complete' | 'partial' | 'none';
  checkedAt: string | null;
  validUntil: string | null;
  itemCount: number;
  message: string | null;
};
export type SourceObservation = {
  id: string;
  source: AgentAwarenessSource;
  schoolId: string;
  kind: string;
  roles: readonly string[];
  title: string;
  detail: string;
  href: string;
  version: string;
  observedAt: string;
  validUntil: string;
  state: string;
  startsAt: string | null;
  endsAt: string | null;
  dueAt: string | null;
  publishedAt: string | null;
  allDay?: true;
};
export type AgentAttentionItem = {
  id?: string;
  dedupeKey?: string;
  kind: string;
  source: AgentAwarenessSource;
  observationIds: string[];
  sourceVersions: Record<string, string>;
  title?: string;
  body?: string;
  href?: string;
  createdAt?: string;
  deliverAt: string;
  validUntil: string;
  state: string;
};
export type AgentAttentionDeliveryDecision =
  | { action: 'deliver'; reason: string }
  | { action: 'defer'; deliverAt: string; reason: string }
  | { action: 'expire' | 'revoke'; reason: string };

export const AGENT_ATTENTION_RECHECK_MS = 5 * 60_000;
export const AGENT_ATTENTION_MAX_SOURCE_AGE_MS = 15 * 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const iso = (value: number) => new Date(value).toISOString();
const time = (value: string | null) => value === null ? null : Date.parse(value);
const active = (row: SourceObservation) => row.state === 'pending' || row.state === 'in_progress';

export function defaultAgentAwarenessPreferences(): AgentAwarenessPreferences {
  return {
    enabled: false,
    sources: { coursework: true, calendar: true, announcements: false, tronclass: false },
    frequency: 'immediate',
    quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: 'Asia/Taipei' },
  };
}

export function agentSourceFreshness(source: AgentSourceSnapshot, now: number): string {
  if (source.status !== 'ready') return source.status;
  const checked = time(source.checkedAt), until = time(source.validUntil);
  return Number.isFinite(now) && checked !== null && until !== null && checked <= now + 30_000
    && checked > now - AGENT_ATTENTION_MAX_SOURCE_AGE_MS && until > now ? 'current' : 'stale';
}

function freshObservation(row: SourceObservation, source: AgentSourceSnapshot | undefined, now: number): boolean {
  const observed = Date.parse(row.observedAt), until = Date.parse(row.validUntil);
  return !!source && agentSourceFreshness(source, now) === 'current' && Number.isFinite(observed)
    && observed <= now + 30_000 && observed > now - AGENT_ATTENTION_MAX_SOURCE_AGE_MS && until > now;
}

type LocalClock = { day: string; hour: number; minute: number };
function clockFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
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

export function nextAgentQuietOpenAt(now: number, preferences: AgentAwarenessPreferences): number {
  if (!Number.isFinite(now)) throw new Error('Invalid attention clock');
  const formatter = clockFormatter(preferences.quietHours.timeZone);
  if (!quietAt(now, preferences, formatter)) return now;
  const first = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  for (let at = first; at <= first + 3 * DAY; at += MINUTE) {
    if (!quietAt(at, preferences, formatter)) return at;
  }
  throw new Error('No open attention window');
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

export function evaluateAgentAttentionDelivery(
  item: AgentAttentionItem,
  context: { now: number; preferences: AgentAwarenessPreferences; sources: AgentSourceSnapshot[]; observations: SourceObservation[] },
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
