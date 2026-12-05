import { NuniError } from './nuni';
import { isPlatformAssistantAccountId } from './platformAssistantPermissions';

/** Account-owned observations. A selected UI profile never grants source access. */
export const AGENT_AWARENESS_SOURCES = ['coursework', 'calendar', 'announcements', 'tronclass'] as const;
export type AgentAwarenessSource = (typeof AGENT_AWARENESS_SOURCES)[number];
export type AgentSourceCategory = AgentAwarenessSource;
export const AGENT_OBSERVATION_ROLES = ['student', 'teacher', 'merchant', 'club', 'staff', 'operator', 'personal'] as const;
export type AgentObservationRole = (typeof AGENT_OBSERVATION_ROLES)[number];
export type AgentAwarenessPreferences = {
  enabled: boolean;
  sources: Record<AgentAwarenessSource, boolean>;
  frequency: 'immediate' | 'hourly' | 'daily';
  quietHours: { enabled: boolean; start: string; end: string; timeZone: string };
};
export type AgentMemoryKind = 'preference' | 'goal' | 'note';
export type AgentMemoryInput = { id: string; kind: AgentMemoryKind; text: string; expiresAt: string | null };
export type AgentMemory = AgentMemoryInput & { createdAt: string; updatedAt: string };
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
  kind: 'assignment' | 'quiz' | 'event' | 'announcement' | 'review_queue';
  /** Supplied by the authorized source reader, never by the selected UI profile. */
  roles: AgentObservationRole[];
  title: string;
  detail: string;
  href: string;
  /** Source semantic version. Poll time must not be included. */
  version: string;
  observedAt: string;
  validUntil: string;
  state: 'pending' | 'in_progress' | 'completed' | 'closed' | 'cancelled' | 'unknown';
  startsAt: string | null;
  endsAt: string | null;
  dueAt: string | null;
  publishedAt: string | null;
  /** Date ranges retain exclusive ends; they do not occupy an inferred meeting time. */
  allDay?: true;
};
export type AgentAttentionKind = 'source_changed' | 'due_soon' | 'event_start' | 'announcement' | 'conflict';
export type AgentAttentionState = 'queued' | 'delivered' | 'read' | 'dismissed' | 'expired' | 'revoked';
export type AgentAttentionItem = {
  id: string;
  dedupeKey: string;
  kind: AgentAttentionKind;
  source: AgentAwarenessSource;
  observationIds: string[];
  sourceVersions: Record<string, string>;
  title: string;
  body: string;
  href: string;
  createdAt: string;
  deliverAt: string;
  validUntil: string;
  /** Delivered means the in-app entry exists; it is not proof of push receipt. */
  state: AgentAttentionState;
};
export type AgentAttentionCandidate = Omit<AgentAttentionItem, 'id' | 'state'>;
export type AgentAwarenessScope = { accountId: string; schoolId: string };
export type AgentAwarenessSnapshot = AgentAwarenessScope & {
  version: 1;
  revision: number;
  serverTime: string;
  preferences: AgentAwarenessPreferences;
  memories: AgentMemory[];
  sources: AgentSourceSnapshot[];
  observations: SourceObservation[];
  notifications: AgentAttentionItem[];
  runtime: { status: 'ready' | 'paused' | 'unavailable'; lastCheckedAt: string | null; nextCheckAt: string | null };
};
export type AgentAwarenessCommand =
  | { type: 'preferences.update'; preferences: AgentAwarenessPreferences }
  | { type: 'memory.upsert'; memory: AgentMemoryInput }
  | { type: 'memory.delete'; id: string }
  | { type: 'memory.clear' }
  | { type: 'notification.read'; id: string }
  | { type: 'notification.dismiss'; id: string };
export type AgentAwarenessMutation = { schoolId: string; expectedRevision: number; command: AgentAwarenessCommand };

export const AGENT_AWARENESS_MAX_REVISION = 2_147_483_647;
export const AGENT_AWARENESS_MAX_MEMORIES = 100;
export const AGENT_AWARENESS_MAX_OBSERVATIONS = 1000;
export const AGENT_AWARENESS_MAX_NOTIFICATIONS = 200;

/** Sources still need their own connection and access checks when enabled. */
export function defaultAgentAwarenessPreferences(): AgentAwarenessPreferences {
  return { enabled: false, sources: { coursework: true, calendar: true, announcements: false, tronclass: false },
    frequency: 'immediate', quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: 'Asia/Taipei' } };
}

function invalid(): never { throw new NuniError(422, 'INVALID_INPUT'); }
function object(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  const names = Reflect.ownKeys(value);
  if (names.some(key => typeof key !== 'string' || ![...required, ...optional].includes(key)) ||
      required.some(key => !names.includes(key))) return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of names) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field || !('value' in field)) return invalid();
    result[key as string] = field.value;
  }
  return result;
}
function list<T>(value: unknown, max: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max ||
      Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  return Array.from({ length: value.length }, (_, index) => {
    const field = Object.getOwnPropertyDescriptor(value, index);
    if (!field || !('value' in field)) return invalid();
    return parse(field.value);
  });
}
function text(value: unknown, max: number, empty = false, multiline = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) ||
      (multiline ? /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value.replace(/[\t\n\r]/gu, ''))
        : /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))) return invalid();
  return value;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._~-]{0,299}$/u.test(value)) return invalid();
  return value;
}
function school(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/u.test(value) || value === 'personal') return invalid();
  return value;
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) return invalid();
  return value as T;
}
function bool(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
function integer(value: unknown, max: number): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max ? Number(value) : invalid();
}
function unique<T>(items: T[], key: (item: T) => string): T[] {
  if (new Set(items.map(key)).size !== items.length) return invalid();
  return items;
}

/** Require an explicit offset and reject Date.parse's rollover of impossible dates. */
export function parseAgentAwarenessInstant(value: unknown): string {
  if (typeof value !== 'string') return invalid();
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/u.exec(value);
  if (!match) return invalid();
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  const parts = [y, mo, d, h, mi, s].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return invalid();
  let offset = 0;
  if (zone !== 'Z') {
    const oh = Number(zone.slice(1, 3)), om = Number(zone.slice(4, 6));
    if (oh > 23 || om > 59) return invalid();
    offset = (oh * 60 + om) * (zone[0] === '+' ? 1 : -1);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return invalid();
  const local = new Date(ms + offset * 60_000);
  if (local.getUTCFullYear() !== year || local.getUTCMonth() + 1 !== month || local.getUTCDate() !== day ||
      local.getUTCHours() !== hour || local.getUTCMinutes() !== minute || local.getUTCSeconds() !== second ||
      local.getUTCMilliseconds() !== Number((fraction ?? '').padEnd(3, '0'))) return invalid();
  return new Date(ms).toISOString();
}
function nullableTime(value: unknown): string | null { return value === null ? null : parseAgentAwarenessInstant(value); }
function nullableText(value: unknown): string | null { return value === null ? null : text(value, 500); }
function href(value: unknown, source: AgentAwarenessSource, schoolId?: string): string {
  const path = text(value, 1500);
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return invalid();
  let url: URL;
  try { url = new URL(path, 'https://nuni.tw'); } catch { return invalid(); }
  const allowed: Record<AgentAwarenessSource, readonly string[]> = {
    coursework: ['/classroom', '/teacher'], calendar: ['/calendar', '/timetable'],
    announcements: ['/announcements'], tronclass: ['/tronclass', '/school-lms', '/classroom'],
  };
  if (url.origin !== 'https://nuni.tw' || !allowed[source].some(base => url.pathname === base || url.pathname.startsWith(base + '/')) ||
      /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/iu.test(path) ||
      ['schoolId', 'school', 'campus'].some(key => url.searchParams.getAll(key).length > 1 ||
        (schoolId && url.searchParams.has(key) && url.searchParams.get(key) !== schoolId))) return invalid();
  return path;
}

export function parseAgentAwarenessPreferences(value: unknown): AgentAwarenessPreferences {
  const row = object(value, ['enabled', 'sources', 'frequency', 'quietHours']);
  const sources = object(row.sources, AGENT_AWARENESS_SOURCES);
  const quiet = object(row.quietHours, ['enabled', 'start', 'end', 'timeZone']);
  const timeZone = text(quiet.timeZone, 100);
  try { new Intl.DateTimeFormat('en', { timeZone }).format(0); } catch { return invalid(); }
  const start = text(quiet.start, 5), end = text(quiet.end, 5);
  if (![start, end].every(time => /^([01]\d|2[0-3]):[0-5]\d$/u.test(time)) ||
      (quiet.enabled === true && start === end)) return invalid();
  return { enabled: bool(row.enabled), sources: {
    coursework: bool(sources.coursework), calendar: bool(sources.calendar),
    announcements: bool(sources.announcements), tronclass: bool(sources.tronclass),
  }, frequency: choice(row.frequency, ['immediate', 'hourly', 'daily']),
  quietHours: { enabled: bool(quiet.enabled), start, end, timeZone } };
}

export function parseAgentMemoryInput(value: unknown): AgentMemoryInput {
  const row = object(value, ['id', 'kind', 'text', 'expiresAt']);
  return { id: id(row.id), kind: choice(row.kind, ['preference', 'goal', 'note']),
    text: text(row.text, 2000, false, true), expiresAt: nullableTime(row.expiresAt) };
}
export function parseAgentMemory(value: unknown): AgentMemory {
  const row = object(value, ['id', 'kind', 'text', 'expiresAt', 'createdAt', 'updatedAt']);
  const result = { ...parseAgentMemoryInput({ id: row.id, kind: row.kind, text: row.text, expiresAt: row.expiresAt }),
    createdAt: parseAgentAwarenessInstant(row.createdAt), updatedAt: parseAgentAwarenessInstant(row.updatedAt) };
  if (result.updatedAt < result.createdAt) return invalid();
  return result;
}
export function parseAgentSourceSnapshot(value: unknown): AgentSourceSnapshot {
  const row = object(value, ['source', 'status', 'coverage', 'checkedAt', 'validUntil', 'itemCount', 'message']);
  const result: AgentSourceSnapshot = { source: choice(row.source, AGENT_AWARENESS_SOURCES),
    status: choice(row.status, ['ready', 'unavailable', 'not_connected', 'disabled']),
    coverage: choice(row.coverage, ['complete', 'partial', 'none']), checkedAt: nullableTime(row.checkedAt),
    validUntil: nullableTime(row.validUntil), itemCount: integer(row.itemCount, AGENT_AWARENESS_MAX_OBSERVATIONS),
    message: nullableText(row.message) };
  if (result.status === 'ready') {
    if (result.coverage === 'none' || !result.checkedAt || !result.validUntil || result.validUntil <= result.checkedAt) return invalid();
  } else if (result.coverage !== 'none' || result.itemCount !== 0 || result.validUntil !== null) return invalid();
  return result;
}
export function parseSourceObservation(value: unknown, expectedSchoolId?: string): SourceObservation {
  const row = object(value, ['id', 'source', 'schoolId', 'kind', 'roles', 'title', 'detail', 'href', 'version',
    'observedAt', 'validUntil', 'state', 'startsAt', 'endsAt', 'dueAt', 'publishedAt'], ['allDay']);
  const source = choice(row.source, AGENT_AWARENESS_SOURCES), schoolId = school(row.schoolId);
  if (expectedSchoolId !== undefined && schoolId !== expectedSchoolId) return invalid();
  const roles = unique(list(row.roles, AGENT_OBSERVATION_ROLES.length,
    item => choice(item, AGENT_OBSERVATION_ROLES)), role => role);
  if (!roles.length) return invalid();
  const result: SourceObservation = { id: id(row.id), source, schoolId,
    kind: choice(row.kind, ['assignment', 'quiz', 'event', 'announcement', 'review_queue']), roles,
    title: text(row.title, 200), detail: text(row.detail, 1000, true, true), href: href(row.href, source, schoolId),
    version: text(row.version, 300), observedAt: parseAgentAwarenessInstant(row.observedAt),
    validUntil: parseAgentAwarenessInstant(row.validUntil),
    state: choice(row.state, ['pending', 'in_progress', 'completed', 'closed', 'cancelled', 'unknown']),
    startsAt: nullableTime(row.startsAt), endsAt: nullableTime(row.endsAt), dueAt: nullableTime(row.dueAt),
    publishedAt: nullableTime(row.publishedAt), ...(row.allDay === true ? { allDay: true as const } : {}) };
  if (result.validUntil <= result.observedAt || (result.startsAt && result.endsAt && result.endsAt <= result.startsAt) ||
      ('allDay' in row && (row.allDay !== true || result.kind !== 'event')) ||
      (result.kind === 'event' && (!result.startsAt || !result.endsAt)) ||
      (source === 'calendar' && result.kind !== 'event') ||
      (source === 'announcements' && result.kind !== 'announcement') ||
      (source === 'coursework' && !['assignment', 'quiz', 'review_queue'].includes(result.kind)) ||
      (source === 'tronclass' && !['assignment', 'quiz', 'event', 'announcement'].includes(result.kind))) return invalid();
  return result;
}
export const parseAgentSourceObservation = parseSourceObservation;

export function parseAgentAttentionItem(value: unknown): AgentAttentionItem {
  const row = object(value, ['id', 'dedupeKey', 'kind', 'source', 'observationIds', 'sourceVersions', 'title', 'body',
    'href', 'createdAt', 'deliverAt', 'validUntil', 'state']);
  const source = choice(row.source, AGENT_AWARENESS_SOURCES);
  const observationIds = unique(list(row.observationIds, 2, id), item => item);
  if (!observationIds.length) return invalid();
  const versions = object(row.sourceVersions, observationIds);
  const sourceVersions: Record<string, string> = Object.create(null);
  for (const key of observationIds) sourceVersions[key] = text(versions[key], 300);
  const result: AgentAttentionItem = { id: id(row.id), source, observationIds, sourceVersions,
    dedupeKey: text(row.dedupeKey, 2400), kind: choice(row.kind, ['source_changed', 'due_soon', 'event_start', 'announcement', 'conflict']),
    title: text(row.title, 240), body: text(row.body, 1200, false, true), href: href(row.href, source),
    createdAt: parseAgentAwarenessInstant(row.createdAt), deliverAt: parseAgentAwarenessInstant(row.deliverAt),
    validUntil: parseAgentAwarenessInstant(row.validUntil),
    state: choice(row.state, ['queued', 'delivered', 'read', 'dismissed', 'expired', 'revoked']) };
  if (result.validUntil <= result.createdAt || result.deliverAt < result.createdAt ||
      (result.kind === 'conflict' ? observationIds.length !== 2 : observationIds.length !== 1)) return invalid();
  return result;
}

export function parseAgentAwarenessCommand(value: unknown): AgentAwarenessCommand {
  const header = object(value, ['type'], ['preferences', 'memory', 'id']);
  switch (header.type) {
    case 'preferences.update': {
      const row = object(value, ['type', 'preferences']);
      return { type: header.type, preferences: parseAgentAwarenessPreferences(row.preferences) };
    }
    case 'memory.upsert': {
      const row = object(value, ['type', 'memory']);
      return { type: header.type, memory: parseAgentMemoryInput(row.memory) };
    }
    case 'memory.delete':
    case 'notification.read':
    case 'notification.dismiss': {
      const row = object(value, ['type', 'id']);
      return { type: header.type, id: id(row.id) };
    }
    case 'memory.clear': object(value, ['type']); return { type: header.type };
    default: return invalid();
  }
}
export function parseAgentAwarenessMutation(value: unknown): AgentAwarenessMutation {
  const row = object(value, ['schoolId', 'expectedRevision', 'command']);
  return { schoolId: school(row.schoolId), expectedRevision: integer(row.expectedRevision, AGENT_AWARENESS_MAX_REVISION - 1),
    command: parseAgentAwarenessCommand(row.command) };
}

export function parseAgentAwarenessSnapshot(value: unknown, expectedScope?: AgentAwarenessScope): AgentAwarenessSnapshot {
  try {
    const row = object(value, ['version', 'accountId', 'schoolId', 'revision', 'serverTime', 'preferences',
      'memories', 'sources', 'observations', 'notifications', 'runtime']);
    if (row.version !== 1 || !isPlatformAssistantAccountId(row.accountId)) return invalid();
    const schoolId = school(row.schoolId), accountId = row.accountId;
    if (expectedScope && (expectedScope.accountId !== accountId || expectedScope.schoolId !== schoolId)) return invalid();
    const runtime = object(row.runtime, ['status', 'lastCheckedAt', 'nextCheckAt']);
    const sources = unique(list(row.sources, AGENT_AWARENESS_SOURCES.length, parseAgentSourceSnapshot), item => item.source);
    if (sources.length !== AGENT_AWARENESS_SOURCES.length) return invalid();
    const result: AgentAwarenessSnapshot = { version: 1, accountId, schoolId,
      revision: integer(row.revision, AGENT_AWARENESS_MAX_REVISION), serverTime: parseAgentAwarenessInstant(row.serverTime),
      preferences: parseAgentAwarenessPreferences(row.preferences),
      memories: unique(list(row.memories, AGENT_AWARENESS_MAX_MEMORIES, parseAgentMemory), item => item.id), sources,
      observations: unique(list(row.observations, AGENT_AWARENESS_MAX_OBSERVATIONS,
        item => parseSourceObservation(item, schoolId)), item => item.id),
      notifications: unique(list(row.notifications, AGENT_AWARENESS_MAX_NOTIFICATIONS, parseAgentAttentionItem), item => item.id),
      runtime: { status: choice(runtime.status, ['ready', 'paused', 'unavailable']),
        lastCheckedAt: nullableTime(runtime.lastCheckedAt), nextCheckAt: nullableTime(runtime.nextCheckAt) } };
    const future = Date.parse(result.serverTime) + 30_000;
    if (result.observations.some(item => Date.parse(item.observedAt) > future) ||
        sources.some(item => item.checkedAt && Date.parse(item.checkedAt) > future) ||
        result.memories.some(item => Date.parse(item.updatedAt) > future) ||
        result.notifications.some(item => Date.parse(item.createdAt) > future) ||
        (result.runtime.lastCheckedAt && Date.parse(result.runtime.lastCheckedAt) > future)) return invalid();
    for (const item of result.notifications) href(item.href, item.source, schoolId);
    return result;
  } catch { throw new NuniError(502, 'INVALID_RESPONSE'); }
}
