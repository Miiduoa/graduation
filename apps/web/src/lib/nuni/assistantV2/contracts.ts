import { createHash } from 'node:crypto';
import { parseAssistantCalendarEvent } from '@campus/shared/src/assistantExecution';
import type { PlatformAssistantPermissions } from '@campus/shared/src/platformAssistantPermissions';
import type { AssistantCourseworkIdentity } from '@campus/shared/src/assistantCourseworkFollowup';
if (typeof window !== 'undefined') throw new Error('Server only');
export class V2Error extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
    readonly providerCode?: string,
  ) {
    super(code);
  }
}
export function isSessionInvalidation(error: unknown): boolean {
  const value = error as { status?: number; code?: string } | null;
  return value?.status === 401 || value?.code === 'SESSION_CHANGED';
}
export const fail = (code = 'INVALID_INPUT', status = 422): never => {
  throw new V2Error(status, code);
};
export type Obj = Record<string, unknown>;
export function object(raw: unknown, keys?: string[]): Obj {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const v = raw as Obj;
  if (keys && Object.keys(v).some((k) => !keys.includes(k))) return fail();
  return v;
}
export function text(raw: unknown, max = 120): string {
  if (
    typeof raw !== 'string' ||
    !raw.trim() ||
    raw.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)
  )
    return fail();
  return raw.trim();
}
export const id = (v: unknown) => {
  const s = text(v, 100);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return fail();
  return s;
};
export function date(v: unknown): string {
  const s = text(v, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    return fail();
  return s;
}
export function clock(v: unknown): string {
  const s = text(v, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) return fail();
  return s;
}
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical((v as Obj)[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(v);
}
export const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
export const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');
const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;
/** A conservative provider-token estimate. Budgets are counted by the provider in
 * tokens; counting UTF-8 bytes charged each Chinese character about three times. */
export function estimateTokens(v: unknown): number {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
  let wide = 0, other = 0;
  for (const c of s) {
    if (WIDE.test(c)) wide++;
    else other++;
  }
  return Math.ceil(wide * 1.1 + other / 3);
}
const envNumber = (name: string, fallback: number, min: number, max: number) => {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= min && raw <= max ? Math.floor(raw) : fallback;
};
export type ProviderKind = 'groq' | 'gemini' | 'fallback';
export type ProviderQuota = {
  minuteTokens: number;
  minuteRequests: number;
  dailyRequests: number;
  dailyTokens: number;
};
/** Per-provider local budgets. Groq keeps the process-wide limits (the minute budget holds several whole questions, so one cross-domain answer does not lock out the next question);
 * Gemini and Cloudflare Workers AI use conservative free-tier defaults. */
export function assistantProviderQuota(kind: ProviderKind): ProviderQuota {
  switch (kind) {
    case 'groq':
      return {
        minuteTokens: envNumber('CAMPUS_ASSISTANT_V2_MINUTE_TOKENS', 70000, 2000, 1000000),
        minuteRequests: envNumber('CAMPUS_ASSISTANT_V2_MINUTE_REQUESTS', 60, 1, 1000),
        dailyRequests: envNumber('CAMPUS_ASSISTANT_V2_DAILY_REQUESTS', 800, 1, 1000000),
        dailyTokens: envNumber('CAMPUS_ASSISTANT_V2_DAILY_TOKENS', 1600000, 10000, 100000000),
      };
    case 'gemini':
      return {
        minuteTokens: envNumber('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', 4000, 1000, 1000000),
        minuteRequests: envNumber('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_REQUESTS', 8, 1, 1000),
        dailyRequests: envNumber('CAMPUS_ASSISTANT_V2_GEMINI_DAILY_REQUESTS', 150, 1, 1000000),
        dailyTokens: envNumber('CAMPUS_ASSISTANT_V2_GEMINI_DAILY_TOKENS', 50000, 5000, 100000000),
      };
    case 'fallback':
      return {
        minuteTokens: envNumber('CAMPUS_ASSISTANT_V2_FALLBACK_MINUTE_TOKENS', 2000, 500, 1000000),
        minuteRequests: envNumber('CAMPUS_ASSISTANT_V2_FALLBACK_MINUTE_REQUESTS', 6, 1, 1000),
        dailyRequests: envNumber('CAMPUS_ASSISTANT_V2_FALLBACK_DAILY_REQUESTS', 80, 1, 1000000),
        dailyTokens: envNumber('CAMPUS_ASSISTANT_V2_FALLBACK_DAILY_TOKENS', 10000, 1000, 100000000),
      };
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}
/** Provider and budgets. An operator can tune every limit to the provider
 * plan without a code change. */
export function assistantModelConfig() {
  const effort = process.env.CAMPUS_ASSISTANT_V2_REASONING_EFFORT;
  const model = process.env.CAMPUS_ASSISTANT_V2_MODEL?.trim();
  return {
    model: model && /^[\w./:-]{1,80}$/.test(model) ? model : 'openai/gpt-oss-120b',
    reasoningEffort: effort === 'medium' || effort === 'high' ? effort : ('low' as const),
    requestTokens: envNumber('CAMPUS_ASSISTANT_V2_REQUEST_TOKENS', 14000, 2000, 120000),
    ...assistantProviderQuota('groq'),
    toolRoundTokens: envNumber('CAMPUS_ASSISTANT_V2_TOOL_ROUND_TOKENS', 512, 256, 4096),
  };
}
export function clip(s: string, max: number): string {
  let out = '';
  for (const c of s) {
    if (Buffer.byteLength(out + c) > max) break;
    out += c;
  }
  return out;
}
export const taipeiDate = (now: number) => new Date(now + 28800000).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) =>
  new Date(Date.parse(s) + n * 86400000).toISOString().slice(0, 10);
export type History = { role: 'user' | 'assistant'; content: string }[];
export function history(raw: unknown): History {
  if (!Array.isArray(raw) || raw.length > 12) return fail();
  const h = raw.map((item) => {
    const v = object(item, ['role', 'content']);
    if (!['user', 'assistant'].includes(String(v.role))) return fail();
    return { role: v.role as 'user' | 'assistant', content: text(v.content, 4000) };
  });
  // About 400 Chinese characters of recent conversation, so a follow-up keeps its context.
  let remaining = 1200;
  return h
    .reverse()
    .flatMap((v) => {
      const content = clip(v.content, remaining);
      remaining -= Buffer.byteLength(content);
      return content ? [{ ...v, content }] : [];
    })
    .reverse();
}
export type EventArgs = {
  title: string;
  date: string;
  endDate?: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
};
export function eventArgs(raw: unknown): EventArgs {
  const v = object(raw, ['title', 'date', 'endDate', 'allDay', 'startTime', 'endTime']);
  if (typeof v.allDay !== 'boolean') return fail();
  const out: EventArgs = { title: text(v.title), date: date(v.date), allDay: v.allDay };
  if (v.endDate !== undefined) {
    out.endDate = date(v.endDate);
    if (out.endDate < out.date || (out.allDay && out.endDate === out.date)) return fail();
  }
  if (!out.allDay) {
    out.startTime = clock(v.startTime);
    out.endTime = clock(v.endTime);
    if ((out.endDate || out.date) === out.date && out.startTime >= out.endTime) return fail();
  } else if (v.startTime !== undefined || v.endTime !== undefined) return fail();
  if (out.endDate && Date.parse(out.endDate) - Date.parse(out.date) > 31 * 86400000) return fail();
  // Every proposed event must also be representable by the shared verified
  // receipt; do not discover an invalid date or control character after writing.
  try { parseAssistantCalendarEvent(out); } catch { return fail(); }
  return out;
}
export type Binding = {
  account: string;
  session: string;
  conversationId: string;
  schoolId: string;
};
export type Card = {
  tool: 'propose_personal_event' | 'propose_open_page' | 'propose_food_order' | 'propose_assignment_submission';
  args: Obj;
  token: string;
  mutationId: string;
  schoolId: string;
  destination: string;
  /** Presentation hint only; the signed source guard is the execution authority. */
  sourceBound?: 'food-pickup' | 'grading-queue';
  /** Read-continuation hint only. Follow-up authenticates the signed study guard. */
  coursework?: boolean;
};
export type Step = { name: string; status: 'ok' | 'error' | 'cached'; summary: string };
export type Message = {
  role: string;
  content?: string | null;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  extra_content?: unknown;
  thought_signature?: string;
};
export type ToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  extra_content?: unknown;
  thought_signature?: string;
};
export type ModelInput = {
  messages: Message[];
  tools?: unknown[];
  tool_choice?: 'auto' | 'none';
  max_completion_tokens: number;
  signal: AbortSignal;
};
export type UsageSource = 'provider' | 'reservation';
/** Request-budget billing. Reservation usage keeps at least the hold; measured usage stays as reported. */
export function billedRequestTokens(
  reportedTotal: number,
  reserved: number,
  source: UsageSource | undefined = 'provider',
): number {
  const kind: UsageSource = source ?? 'provider';
  switch (kind) {
    case 'reservation':
      return Math.max(reserved, reportedTotal);
    case 'provider':
      return reportedTotal;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}
export type ModelResult = {
  message: Message;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  usageSource?: UsageSource;
  finishReason?: string;
};
export type Model = (input: ModelInput) => Promise<ModelResult>;
export type Ledger = {
  schoolId: string;
  revision: number;
  records: import('@campus/shared/src/imports/types').PersonalImportRecord[];
  updatedAt: string | null;
};
export type Course = { id: string; title: string };
export type Task = {
  id: string;
  courseId: string;
  kind?: 'assignment' | 'quiz';
  title: string;
  dueAt: string | null;
  submitted: boolean;
  state: string;
  /** Server-only provenance. This is never accepted from a displayed HomeTask. */
  courseworkSource?: TronClassCourseworkSource;
  courseworkGrantVersion?: string;
  courseworkContentHash?: string;
};
export type TronClassCourseworkSource = Extract<AssistantCourseworkIdentity, { source: 'tronclass' }>;
export type CourseworkStudyTarget = AssistantCourseworkIdentity & { date?: string };
export type CourseworkStudyGuard = AssistantCourseworkIdentity & {
  fingerprint: string;
  policy: 'coursework-gap' | 'study';
  /** A changed/revoked read grant cannot reuse a previously issued proposal. */
  grantVersion?: string;
};
export type FoodPickupGuard = {
  tenantId: string;
  orderId: string;
  fingerprint: string;
  durationMinutes: number;
};
export type Adapter = {
  simulation: boolean;
  personalProfile?(): Promise<import('./personalProfile').PersonalProfileRead>;
  permissions?(): Promise<PlatformAssistantPermissions>;
  assignmentSubmission?: import('./assignmentSubmission').AssignmentSubmissionAdapter;
  remainingApiCalls?(): number;
  food?: {
    enabled(): boolean;
    onlineEnabled?(): boolean;
    paymentRequired: boolean;
    locations(tenantId: string): Promise<unknown>;
    menu(
      tenantId: string,
      locationId: string,
    ): Promise<import('@campus/shared/src/nuniFood').NuniFoodMenuProjection>;
    submit(cart: import('./food').FoodCart, mutationId: string): Promise<unknown>;
  };
  ledger(): Promise<Ledger>;
  courses(options?: { purpose: 'catalog' | 'coursework'; reserveApiCalls?: number }): Promise<{
    courses: Course[];
    partial: boolean;
    /** Candidate sources whose current school scope has not been verified. */
    unverifiedCourseCount?: number;
  }>;
  /** A fresh school-scoped student membership check for a specifically selected course. */
  course?(courseId: string): Promise<Course | null>;
  /** Exact reviewed, active student membership; bounded workload reads check before and after. */
  workloadCourse?(courseId: string): Promise<Course | null>;
  work(courseId: string): Promise<Task[]>;
  /** Exact PU source, independent of nuni workspace IDs and course access. */
  tronClassCoursework?(target: TronClassCourseworkSource): Promise<{ course: Course; task: Task }>;
  /** One complete source read for up to six selected tasks in the same course and binding revision. */
  tronClassCourseworkBatch?(targets: readonly TronClassCourseworkSource[]): Promise<{ course: Course; tasks: Task[] }>;
  assertTronClassCourseworkCurrent?(target: TronClassCourseworkSource, grantVersion: string): Promise<void>;
  /** Read-only TronClass overview through the school agent, under the student's own grant. */
  tronClassOverview?(args: import('./tronClassOverview').TronClassOverviewArgs): Promise<import('./tronClassOverview').TronClassOverview>;
  /** The student's own school homework, keeping deadlines and unknown submission state. */
  tronClassDueWork?(): Promise<import('./tronClassDueWork').TronClassDueWorkRead>;
  materials(courseId: string, cursor?: string): Promise<unknown>;
  /** Reviewed anonymous catalogs; this never changes the private school binding. */
  publicCourses?(search: import('@campus/shared/src/publicCourseAssistant').PublicCourseAssistantSearch): Promise<unknown>;
  /** Anonymous public content in this adapter's fixed school, never a private school login. */
  publicCampus?(kind: import('./publicCampus').PublicCampusKind, limit: number): Promise<unknown>;
  /** Public campus locations in this adapter's fixed school, with source coverage. */
  campusMap?(args: import('./campusMap').CampusMapArguments): Promise<unknown>;
  /** Re-read one selected public event in its exact, fixed-school source. */
  publicEvent?(target: import('./publicEvent').PublicEventTarget): Promise<unknown>;
  /** Platform-authenticated list summaries only; never contact details or publication. */
  lostFound?(args: import('./lostFound').LostFoundArguments): Promise<unknown>;
  /** Platform public feed for this fixed school; never private school conversations. */
  publicSocial?(args: import('./publicSocial').PublicSocialArguments): Promise<unknown>;
  /** Fresh reviewed owner-teacher membership; never the student's own submission view. */
  assignmentReviewQueue?(workspaceId: string): Promise<unknown>;
  teachingOverview?(args: import('./teacherWorkspace').TeachingArguments): Promise<unknown>;
  /** Merchant-authorized locations in this fixed school; never customer order history. */
  merchantOverview?(args: import('./merchantWorkspace').MerchantArguments,
    expectedTarget?: { tenantId: string; locationId: string }): Promise<unknown>;
  realms(): Promise<{ tenantId: string; schoolId?: string }[]>;
  orders(
    tenantId: string,
    cursor?: string,
    options?: { state?: string; limit?: number },
  ): Promise<{
    orders: { id: string; state: string; title?: string; locationId?: string; createdAt?: string }[];
    nextCursor?: string;
  }>;
  order(tenantId: string, orderId: string): Promise<unknown>;
  clubs(
    tenantId: string,
    membership: string,
    cursor?: string,
  ): Promise<{ communities: { id: string; title: string }[]; nextCursor?: string }>;
  feed(tenantId: string, communityId: string, cursor?: string): Promise<unknown>;
  dining(locationId?: string): Promise<{
    cafeterias?: { id: string; name: string; location?: string; openingHours?: string }[];
    [key: string]: unknown;
  }>;
  transit(args: Obj): Promise<unknown>;
  notifications(limit: number): Promise<unknown>;
  write(input: {
    schoolId: string;
    expectedRevision: number;
    records: Ledger['records'];
    mutationId: string;
  }): Promise<Ledger>;
};
export type AssistantPermissionKey = keyof PlatformAssistantPermissions;
export const ASSISTANT_PERMISSION_SETTINGS_HREF = '/settings?section=assistant';

export function proposalPermission(name: string): AssistantPermissionKey | undefined {
  if (name === 'propose_assignment_submission') return 'submitAssignment';
  if (name === 'propose_personal_event' || name === 'propose_study_plan') return 'createPersonalEvent';
  if (name === 'propose_food_order' || name === 'reorder_last_food_order') return 'prepareFoodOrder';
}

/** Recheck each proposal and execution; store defaults allow unset permissions, read failures block actions. */
export async function requireAssistantPermission(adapter: Adapter, key: AssistantPermissionKey) {
  if (!adapter.permissions) return;
  let permissions: PlatformAssistantPermissions;
  try {
    permissions = await adapter.permissions();
  } catch (error) {
    if ((error as { status?: number } | null)?.status === 401) throw error;
    return fail('ASSISTANT_PERMISSION_STORE_UNAVAILABLE', 503);
  }
  if (!permissions) return fail('ASSISTANT_PERMISSION_STORE_UNAVAILABLE', 503);
  if (permissions[key] !== true) return fail('ASSISTANT_PERMISSION_DENIED', 403);
}

export function assistantPermissionRecovery(code: string) {
  if (code !== 'ASSISTANT_PERMISSION_DENIED' && code !== 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE') return;
  return {
    href: ASSISTANT_PERMISSION_SETTINGS_HREF,
    nextStep: code === 'ASSISTANT_PERMISSION_DENIED'
      ? '這項助理操作權限尚未開啟。請到設定的助理權限調整；不要自動重試或宣稱已產生確認卡。'
      : '目前無法確認助理操作權限。請到設定重新讀取；不要自動重試或宣稱已產生確認卡。',
  };
}
export async function bounded<T>(
  work: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  ms: number,
): Promise<T> {
  signal.throwIfAborted();
  const child = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  try {
    return await new Promise<T>((resolve, reject) => {
      abort = () => {
        child.abort();
        reject(new V2Error(499, 'ABORTED'));
      };
      timer = setTimeout(() => {
        child.abort();
        reject(new V2Error(504, 'DEADLINE_EXCEEDED'));
      }, ms);
      signal.addEventListener('abort', abort, { once: true });
      Promise.resolve()
        .then(() => work(child.signal))
        .then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
