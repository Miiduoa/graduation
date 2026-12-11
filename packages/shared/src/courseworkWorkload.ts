import { parseAssistantCalendarEvent, type AssistantCalendarEvent } from './assistantExecution';
import { parseAssistantCourseworkIdentity, type AssistantCourseworkIdentity } from './assistantCourseworkFollowup';
import { isPersonalImportDate } from './imports/validation';

export const COURSEWORK_WORKLOAD_MAX_TASKS = 6;
export const COURSEWORK_WORKLOAD_MAX_COURSES = 4;
export const COURSEWORK_WORKLOAD_MAX_SESSIONS = 12;
export const COURSEWORK_WORKLOAD_MAX_EXISTING_PLANS = 24;

/** Read-only provenance; the server re-authenticates the original owner and source. */
export type CourseworkWorkloadExistingPlan = {
  issuedContext: string;
  conversationId: string;
  token: string;
  args: AssistantCalendarEvent;
};

export type CourseworkWorkloadTarget = AssistantCourseworkIdentity & {
  estimatedMinutes: number;
};
export type CourseworkWorkloadRequest = {
  tasks: CourseworkWorkloadTarget[];
  dailyBudgetMinutes: number;
  sessionMinutes: number;
  fromTime: string;
  toTime: string;
  existingPlans?: CourseworkWorkloadExistingPlan[];
};
export type CourseworkWorkloadReason =
  | 'capacity' | 'deadline' | 'deadline_missing' | 'deadline_invalid'
  | 'submitted' | 'closed' | 'source_unavailable' | 'selection_unavailable'
  | 'api_budget' | 'session_limit' | 'schedule_unavailable'
  | 'existing_plan_changed' | 'existing_source_changed' | 'existing_plan_unavailable';
export type CourseworkWorkloadTask = CourseworkWorkloadTarget & {
  title: string | null;
  courseTitle: string | null;
  dueAt: string | null;
  /** Existing verified future time covering this request, capped at estimatedMinutes. */
  reservedMinutes?: number;
  plannedMinutes: number;
  unplannedMinutes: number;
  reasons: CourseworkWorkloadReason[];
};
export type CourseworkWorkloadSession = AssistantCourseworkIdentity & {
  startAt: string;
  endAt: string;
  minutes: number;
  cardIndex: number | null;
};
/** Coverage describes only the user's explicit selection, never all school work. */
export type CourseworkWorkloadResult = Omit<CourseworkWorkloadRequest, 'tasks' | 'existingPlans'> & {
  version: 1;
  schoolId: string;
  fromDate: string;
  toDate: string;
  sourceCoverage: 'complete' | 'partial';
  tasks: CourseworkWorkloadTask[];
  sessions: CourseworkWorkloadSession[];
  reservedMinutes?: number;
  plannedMinutes: number;
  unplannedMinutes: number;
};

const REASONS: readonly CourseworkWorkloadReason[] = [
  'capacity', 'deadline', 'deadline_missing', 'deadline_invalid', 'submitted', 'closed',
  'source_unavailable', 'selection_unavailable', 'api_budget', 'session_limit', 'schedule_unavailable',
  'existing_plan_changed', 'existing_source_changed', 'existing_plan_unavailable',
];
const SOURCE_FAILURES: readonly CourseworkWorkloadReason[] = [
  'source_unavailable', 'selection_unavailable', 'api_budget', 'schedule_unavailable',
  'existing_plan_unavailable',
];
const REQUEST_FIELDS = ['tasks', 'dailyBudgetMinutes', 'sessionMinutes', 'fromTime', 'toTime'];
const NUNI_IDENTITY_FIELDS = ['workspaceId', 'taskId', 'kind'];
const TRONCLASS_IDENTITY_FIELDS = ['source', 'courseId', 'homeworkId', 'revision', 'kind'];
function identityFields(raw: unknown): readonly string[] {
  // Inspect a data descriptor before validation; never execute a caller's getter.
  return raw && typeof raw === 'object' && Object.getOwnPropertyDescriptor(raw, 'source')?.value === 'tronclass'
    ? TRONCLASS_IDENTITY_FIELDS : NUNI_IDENTITY_FIELDS;
}
function invalid(): never { throw new Error('無法核對這次課業安排，請重新選擇作業與可用時間。'); }
function record(raw: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (fields.some(field => !Object.hasOwn(descriptors, field))) return invalid();
  const output: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || (!fields.includes(key) && !optional.includes(key))) return invalid();
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !('value' in descriptor) || descriptor.value === undefined) return invalid();
    output[key] = descriptor.value;
  }
  return output;
}
function list(raw: unknown, maximum: number): unknown[] {
  if (!Array.isArray(raw) || raw.length > maximum || Object.getPrototypeOf(raw) !== Array.prototype ||
      Reflect.ownKeys(raw).length !== raw.length + 1) return invalid();
  return Array.from({ length: raw.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(raw, index);
    if (!descriptor || !('value' in descriptor)) return invalid();
    return descriptor.value;
  });
}
function integer(raw: unknown, min: number, max: number): number {
  return Number.isSafeInteger(raw) && Number(raw) >= min && Number(raw) <= max ? Number(raw) : invalid();
}
function identifier(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(raw) ? raw : invalid();
}
function clock(raw: unknown): string {
  return typeof raw === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : invalid();
}
function instant(raw: unknown): string {
  if (typeof raw !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(raw) ||
      !isPersonalImportDate(raw.slice(0, 10)) || !Number.isFinite(Date.parse(raw))) return invalid();
  return raw;
}
function sourceText(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !raw.trim() || raw !== raw.trim() || raw.length > 1000 ||
      /[\p{Cc}]/u.test(raw.replace(/[\t\n\r]/g, ''))) return invalid();
  return raw;
}
function target(raw: unknown): CourseworkWorkloadTarget {
  const fields = identityFields(raw);
  const value = record(raw, [...fields, 'estimatedMinutes']);
  return { ...parseIdentity(Object.fromEntries(fields.map(field => [field, value[field]]))),
    estimatedMinutes: integer(value.estimatedMinutes, 1, 480) };
}
function parseIdentity(raw: unknown): AssistantCourseworkIdentity {
  try { return parseAssistantCourseworkIdentity(raw); }
  catch { return invalid(); }
}
/** Project source identity without copying display data, effort or signed provenance. */
export function courseworkWorkloadIdentity(value: AssistantCourseworkIdentity): AssistantCourseworkIdentity {
  return value.source === 'tronclass'
    ? { source: 'tronclass', courseId: value.courseId, homeworkId: value.homeworkId,
      revision: value.revision, kind: 'assignment' }
    : { workspaceId: value.workspaceId, taskId: value.taskId, kind: value.kind };
}
export function courseworkWorkloadKey(value: AssistantCourseworkIdentity): string {
  return value.source === 'tronclass'
    ? JSON.stringify(['tronclass', value.revision, value.courseId, 'assignment', value.homeworkId])
    : JSON.stringify([value.workspaceId, value.kind, value.taskId]);
}
export function courseworkWorkloadCourseKey(value: AssistantCourseworkIdentity): string {
  return value.source === 'tronclass'
    ? JSON.stringify(['tronclass', value.revision, value.courseId])
    : JSON.stringify(['nuni', value.workspaceId]);
}
export function courseworkWorkloadSessionTitle(task: Pick<CourseworkWorkloadTask, 'kind' | 'title'>): string {
  if (!task.title) return invalid();
  return `${task.kind === 'quiz' ? '複習測驗' : '準備作業'}：${task.title}`.slice(0, 120).trim();
}
export function parseCourseworkWorkloadRequest(raw: unknown): CourseworkWorkloadRequest {
  const value = record(raw, REQUEST_FIELDS, ['existingPlans']);
  const tasks = list(value.tasks, COURSEWORK_WORKLOAD_MAX_TASKS).map(target);
  if (!tasks.length || new Set(tasks.map(courseworkWorkloadKey)).size !== tasks.length ||
      new Set(tasks.map(courseworkWorkloadCourseKey)).size > COURSEWORK_WORKLOAD_MAX_COURSES ||
      new Set(tasks.flatMap(task => task.source === 'tronclass' ? [task.revision] : [])).size > 1) return invalid();
  const fromTime = clock(value.fromTime), toTime = clock(value.toTime);
  if (fromTime >= toTime) return invalid();
  const existingPlans = value.existingPlans === undefined ? [] : list(value.existingPlans, COURSEWORK_WORKLOAD_MAX_EXISTING_PLANS).map(rawPlan => {
    const plan = record(rawPlan, ['issuedContext', 'conversationId', 'token', 'args']);
    if (typeof plan.issuedContext !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(plan.issuedContext) ||
        typeof plan.token !== 'string' || plan.token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(plan.token)) return invalid();
    return { issuedContext: plan.issuedContext, conversationId: identifier(plan.conversationId),
      token: plan.token, args: parseAssistantCalendarEvent(plan.args) };
  });
  return { tasks, fromTime, toTime, dailyBudgetMinutes: integer(value.dailyBudgetMinutes, 1, 480),
    sessionMinutes: integer(value.sessionMinutes, 5, 120), existingPlans };
}

/** Parses display data and its card mapping; signed cards remain the sole write authority. */
export function parseCourseworkWorkloadResult(raw: unknown, expected: {
  schoolId: string;
  request: CourseworkWorkloadRequest;
  cards: readonly unknown[];
}): CourseworkWorkloadResult {
  const request = parseCourseworkWorkloadRequest(expected.request);
  if (expected.schoolId !== 'pu' && request.tasks.some(task => task.source === 'tronclass')) return invalid();
  const value = record(raw, ['version', 'schoolId', 'fromDate', 'toDate', 'sourceCoverage', ...REQUEST_FIELDS,
    'sessions', 'plannedMinutes', 'unplannedMinutes'], ['reservedMinutes']);
  if (value.version !== 1 || typeof expected.schoolId !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(expected.schoolId) || expected.schoolId === 'personal' ||
      value.schoolId !== expected.schoolId || (value.sourceCoverage !== 'complete' && value.sourceCoverage !== 'partial') ||
      typeof value.fromDate !== 'string' || !isPersonalImportDate(value.fromDate) ||
      typeof value.toDate !== 'string' || !isPersonalImportDate(value.toDate) ||
      Date.parse(value.toDate) - Date.parse(value.fromDate) !== 6 * 86400000) return invalid();
  for (const field of ['dailyBudgetMinutes', 'sessionMinutes', 'fromTime', 'toTime'] as const)
    if (value[field] !== request[field]) return invalid();
  const selected = new Map(request.tasks.map(item => [courseworkWorkloadKey(item), item]));
  const tasks = list(value.tasks, COURSEWORK_WORKLOAD_MAX_TASKS).map(rawTask => {
    const fields = [...identityFields(rawTask), 'estimatedMinutes'];
    const row = record(rawTask, [...fields, 'title', 'courseTitle', 'dueAt', 'plannedMinutes', 'unplannedMinutes', 'reasons'], ['reservedMinutes']);
    const item = target(Object.fromEntries(fields.map(field => [field, row[field]])));
    const original = selected.get(courseworkWorkloadKey(item));
    if (!original || original.estimatedMinutes !== item.estimatedMinutes) return invalid();
    const plannedMinutes = integer(row.plannedMinutes, 0, item.estimatedMinutes);
    const unplannedMinutes = integer(row.unplannedMinutes, 0, item.estimatedMinutes);
    const reservedMinutes = integer(row.reservedMinutes === undefined ? 0 : row.reservedMinutes, 0, item.estimatedMinutes);
    const reasons = list(row.reasons, REASONS.length) as CourseworkWorkloadReason[];
    if (reservedMinutes + plannedMinutes + unplannedMinutes !== item.estimatedMinutes ||
        reasons.some(reason => !REASONS.includes(reason)) || new Set(reasons).size !== reasons.length ||
        (unplannedMinutes > 0 && reasons.length === 0) || (unplannedMinutes === 0 && reasons.length > 0)) return invalid();
    const title = sourceText(row.title), courseTitle = sourceText(row.courseTitle);
    const dueAt = row.dueAt === null ? null : instant(row.dueAt);
    if ((plannedMinutes || reservedMinutes) && (!title || !courseTitle || !dueAt ||
        reasons.some(reason => !['capacity', 'deadline', 'session_limit'].includes(reason)))) return invalid();
    if (reservedMinutes && !request.existingPlans?.length) return invalid();
    return { ...item, title, courseTitle, dueAt, reservedMinutes, plannedMinutes, unplannedMinutes, reasons };
  });
  if (tasks.length !== request.tasks.length || new Set(tasks.map(courseworkWorkloadKey)).size !== tasks.length ||
      (value.sourceCoverage === 'complete' && tasks.some(task =>
        !task.title || !task.courseTitle || task.reasons.some(reason => SOURCE_FAILURES.includes(reason))))) return invalid();
  const taskMap = new Map(tasks.map(task => [courseworkWorkloadKey(task), task]));
  const cards = list(expected.cards, COURSEWORK_WORKLOAD_MAX_SESSIONS);
  const sessions = list(value.sessions, COURSEWORK_WORKLOAD_MAX_SESSIONS).map((rawSession, index) => {
    const fields = identityFields(rawSession);
    const row = record(rawSession, [...fields, 'startAt', 'endAt', 'minutes', 'cardIndex']);
    const identity = parseIdentity(Object.fromEntries(fields.map(field => [field, row[field]])));
    const task = taskMap.get(courseworkWorkloadKey(identity));
    if (!task || !task.dueAt || !task.title || !task.courseTitle) return invalid();
    const startAt = instant(row.startAt), endAt = instant(row.endAt);
    const start = Date.parse(startAt), end = Date.parse(endAt), minutes = integer(row.minutes, 1, request.sessionMinutes);
    const localStart = new Date(start + 28800000).toISOString(), localEnd = new Date(end + 28800000).toISOString();
    if (start % 60000 !== 0 || end % 60000 !== 0 || end - start !== minutes * 60000 ||
        end > Date.parse(task.dueAt) || localStart.slice(0, 10) !== localEnd.slice(0, 10) ||
        localStart.slice(0, 10) < String(value.fromDate) || localEnd.slice(0, 10) > String(value.toDate) ||
        localStart.slice(11, 16) < request.fromTime || localEnd.slice(11, 16) > request.toTime) return invalid();
    const cardIndex = row.cardIndex === null ? null : integer(row.cardIndex, 0, COURSEWORK_WORKLOAD_MAX_SESSIONS - 1);
    if (cards.length ? cardIndex !== index : cardIndex !== null) return invalid();
    if (cardIndex !== null) {
      const card = cards[cardIndex];
      if (!card || typeof card !== 'object' || Array.isArray(card)) return invalid();
      const entry = card as Record<string, unknown>;
      if (entry.tool !== 'propose_personal_event' || entry.schoolId !== expected.schoolId || entry.coursework !== true) return invalid();
      const event = parseAssistantCalendarEvent(entry.args);
      if (event.title !== courseworkWorkloadSessionTitle(task) || event.allDay || event.endDate || event.location ||
          event.date !== localStart.slice(0, 10) || event.startTime !== localStart.slice(11, 16) ||
          event.endTime !== localEnd.slice(11, 16)) return invalid();
    }
    return { ...identity, startAt, endAt, minutes, cardIndex };
  });
  if (cards.length && cards.length !== sessions.length) return invalid();
  const sorted = [...sessions].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const daily = new Map<string, number>();
  for (let index = 0; index < sorted.length; index++) {
    const session = sorted[index];
    if (index && Date.parse(sorted[index - 1].endAt) > Date.parse(session.startAt)) return invalid();
    const day = new Date(Date.parse(session.startAt) + 28800000).toISOString().slice(0, 10);
    daily.set(day, (daily.get(day) ?? 0) + session.minutes);
    if (daily.get(day)! > request.dailyBudgetMinutes) return invalid();
  }
  for (const task of tasks)
    if (sessions.filter(session => courseworkWorkloadKey(session) === courseworkWorkloadKey(task))
      .reduce((sum, session) => sum + session.minutes, 0) !== task.plannedMinutes) return invalid();
  const plannedMinutes = integer(value.plannedMinutes, 0, 8640), unplannedMinutes = integer(value.unplannedMinutes, 0, 8640);
  const reservedMinutes = integer(value.reservedMinutes === undefined ? 0 : value.reservedMinutes, 0, 8640);
  if (tasks.reduce((sum, task) => sum + task.plannedMinutes, 0) !== plannedMinutes ||
      tasks.reduce((sum, task) => sum + task.unplannedMinutes, 0) !== unplannedMinutes ||
      tasks.reduce((sum, task) => sum + task.reservedMinutes, 0) !== reservedMinutes) return invalid();
  return { dailyBudgetMinutes: request.dailyBudgetMinutes, sessionMinutes: request.sessionMinutes,
    fromTime: request.fromTime, toTime: request.toTime,
    version: 1, schoolId: expected.schoolId, fromDate: value.fromDate, toDate: value.toDate,
    sourceCoverage: value.sourceCoverage, tasks, sessions, reservedMinutes, plannedMinutes, unplannedMinutes };
}
