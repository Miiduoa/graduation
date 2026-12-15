import type { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { boundedBytes, boundedJson } from '../nuni/server';
import { authenticateTronClassActor } from './tronClassIntegrationAuth';
import { createTronClassBindingService } from './tronClassBinding';
import { createTronClassCourseGradesReader, createTronClassCourseIndexReader, createTronClassExamReader, createTronClassIntegrationReader } from './tronClassIntegrationSource';
import { preparationForHistoryClient } from './tronClassSubmissionHistory';
import { getDefaultTronClassSubmissionService, TRONCLASS_MAX_FILE_BYTES } from './tronClassSubmission';
import type { TronClassPublicSubmissionService } from './tronClassPublicSubmissionService';
import { createUidRateLimiter, type UidRateLimiter } from './uidRateLimit';
import { isTronClassIntegrationEnabled } from '../tronClassIntegrationEnabled';
import { readPlatformAssistantPermissions } from '../nuni/platformAssistantPermissionStore';
import { canAssistantSubmitTronClassHomework } from '@campus/shared/src/platformAssistantPermissions';

import type { createTronClassAttendanceService } from './tronClassAttendance';

type Bindings = ReturnType<typeof createTronClassBindingService>;
type Submissions = TronClassPublicSubmissionService;

export type TronClassRouteDependencies = {
  authenticate?: typeof authenticateTronClassActor;
  bindings?: Bindings;
  read?: ReturnType<typeof createTronClassIntegrationReader>;
  courseGrades?: ReturnType<typeof createTronClassCourseGradesReader>;
  courses?: ReturnType<typeof createTronClassCourseIndexReader>;
  exams?: ReturnType<typeof createTronClassExamReader>;
  submissions?: () => Promise<Submissions>;
  attendance?: ReturnType<typeof createTronClassAttendanceService>;
  rateLimit?: (ownerKey: string) => void;
  /** Reads the account's assistant grants; injected only by tests. */
  assistantPermissions?: typeof readPlatformAssistantPermissions;
};

const MAX_CONCURRENT_UPLOADS = 2;
let activeUploads = 0;
const ID = /^[A-Za-z0-9_-]{16,80}$/;
// Leave room for four uploads, the final confirmation, and receipt reconciliation.
// School login has its own durable owner/account limit in the binding service.
const requestLimiter = createUidRateLimiter({ requestsPerMinute: 60 });
const syncLimiter = createUidRateLimiter({ requestsPerMinute: 6 });
// Personal results (course grades, exam attempts and scores) share one budget.
const examReadLimiter = createUidRateLimiter({ requestsPerMinute: 15 });
// The lightweight picker must not consume a full coursework sync. Both stay
// independently bounded and continue to count against the overall owner limit.
const courseIndexLimiter = createUidRateLimiter({ requestsPerMinute: 6 });
// One exam list plus a bounded number of own-score reads per request.
const examLimiter = createUidRateLimiter({ requestsPerMinute: 6 });
const attendanceLimiter = createUidRateLimiter({ requestsPerMinute: 12 });
const ERROR_MESSAGES: Record<string, string> = {
  TRONCLASS_COURSE_WRITE_NOT_RELEASED: '這門課目前尚未開放站內繳交，請到玩課雲繳交。',
  SIGN_IN_REQUIRED: '請先登入 nuni，再連接你的 TronClass 帳號。',
  SESSION_CHANGED: '登入帳號已變更，請重新開啟此頁。',
  ORIGIN_REJECTED: '請從 nuni 頁面重新操作。',
  TRONCLASS_DISABLED: 'TronClass 連線目前暫停，請稍後再試。',
  TRONCLASS_INVALID_INPUT: '資料格式不正確，請重新確認。',
  TRONCLASS_BINDING_CHANGED: 'TronClass 連線已變更，請重新讀取後再操作。',
  TRONCLASS_RECONNECT_REQUIRED: 'TronClass 登入已到期，請重新連線。',
  TRONCLASS_NOT_CONNECTED: '請先連接你的 TronClass 帳號。',
  TRONCLASS_COURSE_NOT_FOUND: '目前帳號無法開啟這門課，請重新整理課程清單。',
  TRONCLASS_READ_TIMEOUT: 'TronClass 回應較慢，請稍後重新整理。',
  TRONCLASS_SOURCE_UNAVAILABLE: '暫時無法讀取 TronClass，已準備的內容仍保留在這個頁面。',
  TRONCLASS_INVALID_SOURCE: '這次取得的課程資料不完整，請稍後重新整理。',
  TRONCLASS_WRITE_DISABLED: '這份作業目前需到 TronClass 原頁繳交。',
  ASSISTANT_PERMISSION_DENIED: '「繳交 TronClass 作業」的助理權限尚未開啟，請到設定的助理權限開啟，或到作業頁自己送出。',
  ASSISTANT_WRITES_DISABLED: '助理代交作業尚未開放，這次沒有送出。請到作業頁自己送出。',
  ASSISTANT_PERMISSION_STORE_UNAVAILABLE: '目前無法確認助理權限，作業尚未送出。請稍後再試，或到作業頁自己送出。',
  TRONCLASS_ASSISTANT_TEXT_ONLY: '助理只能代交文字作業；有附件的作業請到作業頁自己送出。',
  TRONCLASS_WRITES_DISABLED: '這份作業目前需到 TronClass 原頁繳交。',
  TRONCLASS_SUBMISSION_UNAVAILABLE: '目前無法核對 TronClass 的繳交方式，請使用原作業頁。',
  TRONCLASS_SUBMISSION_IN_PROGRESS: '已有送交紀錄需要確認，請先查詢繳交狀態。',
  TRONCLASS_SUBMISSION_NOT_STARTED: '這筆作業尚未送出，請重新核對後再操作。',
  TRONCLASS_SUBMISSION_NOT_FOUND: '尚未找到這筆送交紀錄，請先到 TronClass 確認繳交狀態。',
  TRONCLASS_UPLOAD_UNCONFIRMED: '附件尚未全部上傳，作業沒有送出。',
  TRONCLASS_SUBMISSION_BLOCKED: '目前無法送交這份作業，請重新讀取作業規則。',
  TRONCLASS_RATE_LIMITED: '連線嘗試過於頻繁，請稍後再試。',
  TRONCLASS_LOGIN_RATE_LIMITED: '連線嘗試過於頻繁，請於 15 分鐘後再試。',
  TRONCLASS_LOGIN_FAILED: '無法登入 TronClass，請確認 TronClass 帳號與密碼。',
  TRONCLASS_LOGIN_CANCELLED: '已取消這次 TronClass 連接。',
  TRONCLASS_INVALID_CREDENTIALS: '無法登入 TronClass，請確認 TronClass 帳號與密碼。',
  TRONCLASS_LOGIN_UNAVAILABLE: 'TronClass 登入服務暫時無法回應，請稍後再試。',
  TRONCLASS_IDENTITY_UNVERIFIED: '這次登入尚未確認 TronClass 帳號身分，請重新連線。',
  TRONCLASS_CONFIGURATION_REQUIRED: 'TronClass 連線服務尚未完成設定。',
  TRONCLASS_RETENTION_REQUIRED: 'TronClass 綁定暫停，因為校方登入資料的到期清理尚未就緒。',
  TRONCLASS_UPLOAD_BUSY: '同時上傳的附件過多，請稍後再試。',
  TRONCLASS_UPLOAD_FAILED: '附件尚未全部上傳，作業沒有送出。',
  TRONCLASS_OPERATION_CONFLICT: '這筆操作內容已變更，請重新核對送出狀態。',
  BODY_TOO_LARGE: '檔案超過目前的大小上限，請改選較小的檔案。',
  CONFIGURATION_REQUIRED: 'TronClass 連線服務尚未完成設定。',
  TRONCLASS_ATTENDANCE_NOT_FOUND: '找不到這次點名，請重新整理。',
  TRONCLASS_ATTENDANCE_BLOCKED: '這次點名目前無法簽到，請重新讀取點名狀態。',
  TRONCLASS_ATTENDANCE_IN_PROGRESS: '簽到正在處理，請先查詢點名結果。',
  TRONCLASS_ATTENDANCE_REJECTED: '校方未接受這次簽到，請確認點名碼與點名時間。',
  TRONCLASS_ATTENDANCE_INVALID_SOURCE: '點名資料不完整，請重新整理。',
  TRONCLASS_ATTENDANCE_UNAVAILABLE: '暫時無法確認校方點名狀態，請稍後重新查詢。',
};

function retryAfterMsFromError(error: unknown): number | undefined {
  if (error instanceof NuniError) return error.retryAfterMs;
  if (!error || typeof error !== 'object' || !('details' in error)) return undefined;
  const details = (error as { details?: unknown }).details;
  if (!details || typeof details !== 'object' || Array.isArray(details) || !('retryAfterMs' in details)) return undefined;
  const value = (details as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
}

function isResourceExhausted(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'resource-exhausted';
}

function checkOwnerLimit(limiter: UidRateLimiter, ownerKey: string): void {
  try {
    limiter.check(ownerKey);
  } catch (error) {
    if (isResourceExhausted(error)) {
      throw new NuniError(429, 'TRONCLASS_RATE_LIMITED', limiter.remainingPerMinuteMs(ownerKey));
    }
    throw error;
  }
}

function response(status: number, value: unknown, retryAfterMs?: number): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private',
    Vary: 'Cookie, X-Campus-Session, Authorization',
    'X-Content-Type-Options': 'nosniff',
  };
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    headers['Retry-After'] = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
  }
  return new Response(JSON.stringify(value), { status, headers });
}

function inputRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return value as Record<string, unknown>;
}

/**
 * A submission confirmed inside the assistant card needs the site-wide
 * assistant write switch (CAMPUS_ASSISTANT_V2_WRITES_ENABLED, off unless it is
 * exactly "true") and the account's own opt-in, read fresh from the store on
 * every request. It covers a first, text-only homework submission; the
 * submission service still applies the TronClass write switch and the course
 * release. Exams, quizzes, surveys and roll-call never reach this action.
 *
 * Trust model: `via` is sent by the browser, so it is not an authorization
 * boundary for agents. Every submit, with or without it, is the signed-in
 * student's own request and must carry `confirmed: true` from a button they
 * pressed. `via: 'assistant'` only adds these assistant checks to a request
 * that came from the assistant card; it does not claim to cover every way an
 * agent could reach the student's session.
 */
async function requireAssistantHomeworkGrant(
  actor: { ownerKey: string; provider: string },
  attachments: number,
  read: typeof readPlatformAssistantPermissions,
): Promise<void> {
  const accountId = actor.provider === 'platform' && actor.ownerKey.startsWith('platform:')
    ? actor.ownerKey.slice('platform:'.length) : null;
  if (process.env.CAMPUS_ASSISTANT_V2_WRITES_ENABLED !== 'true') throw new NuniError(403, 'ASSISTANT_WRITES_DISABLED');
  if (!accountId) throw new NuniError(403, 'ASSISTANT_PERMISSION_DENIED');
  if (attachments !== 0) throw new NuniError(422, 'TRONCLASS_ASSISTANT_TEXT_ONLY');
  let granted: boolean;
  try {
    granted = canAssistantSubmitTronClassHomework((await read(accountId)).permissions);
  } catch (error) {
    if ((error as { status?: number } | null)?.status === 401) throw error;
    throw new NuniError(503, 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE');
  }
  if (!granted) throw new NuniError(403, 'ASSISTANT_PERMISSION_DENIED');
}

function only(input: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(input).some((key) => !keys.includes(key))) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
}

function id(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return value;
}

function operationId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return value;
}

function revision(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(value)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return value;
}

function expectedRevision(value: unknown): string | null {
  return value === null ? null : revision(value);
}

function queryId(value: string | null): number {
  return value && /^[1-9]\d*$/.test(value) ? id(Number(value)) : id(null);
}

function readCoursePeriod(input: Record<string, unknown>): 'ended' | undefined {
  if (input.coursePeriod === undefined) return undefined;
  if (input.coursePeriod !== 'ended' || input.courseContextVersion !== 1 || !input.revision ||
    (input.action !== 'courses' && !input.courseId) || input.overviewContents !== undefined) {
    throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  }
  return 'ended';
}

function courseContextVersion(value: unknown): 1 | undefined {
  // Released native clients reject extra course-index fields. Opt in to the
  // additive context contract; an unknown version keeps the legacy shape.
  return value === 1 ? 1 : undefined;
}

function scheduleContextVersion(value: unknown): 1 | undefined {
  if (value === undefined) return undefined;
  if (value !== 1) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return 1;
}

function creditContextVersion(value: unknown): 1 | undefined {
  if (value === undefined) return undefined;
  if (value !== 1) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return 1;
}

function courseContextResponse<T extends { courses: TronClassCourseSummary[] }>(
  value: T, version: 1 | undefined, scheduleVersion?: 1, creditVersion?: 1,
): T {
  if (!Array.isArray(value?.courses)) return value;
  return { ...value, courses: value.courses.map(row => {
    const course = { ...row };
    // Released native clients reject extra course-index fields. Opt in to the
    // additive context contract; an unknown version keeps the legacy shape.
    if (version !== 1) {
      delete course.studentAuthorized;
      delete course.courseRole;
      delete course.schedule;
    }
    // Existing native clients use a strict course decoder; dated occurrences are opt-in.
    if (scheduleVersion !== 1) {
      delete course.datedMeetings;
      delete course.scheduleWindow;
    }
    // Existing Web/native decoders reject new fields without an explicit opt-in.
    if (creditVersion !== 1) delete course.credit;
    return course;
  }) };
}

export async function handleTronClassIntegration(
  request: NextRequest,
  dependencies: TronClassRouteDependencies = {},
): Promise<Response> {
  try {
    if (!isTronClassIntegrationEnabled()) throw new NuniError(503, 'TRONCLASS_DISABLED');
    if (!['POST', 'PUT'].includes(request.method)) return response(405, { error: 'METHOD_NOT_ALLOWED' });
    const authenticate = dependencies.authenticate ?? authenticateTronClassActor;
    const actor = await authenticate(request);
    if (dependencies.rateLimit) dependencies.rateLimit(actor.ownerKey);
    else checkOwnerLimit(requestLimiter, actor.ownerKey);
    const bindings = dependencies.bindings ?? createTronClassBindingService();
    const getSubmissions = dependencies.submissions ?? getDefaultTronClassSubmissionService;
    let result: unknown;
    let readRevision: string | null = null;
    if (request.method === 'PUT') {
      const query = request.nextUrl.searchParams;
      const keys = ['courseId', 'homeworkId', 'revision', 'operationId', 'fileId', 'name'];
      if ([...query.keys()].some((key) => !keys.includes(key)) || keys.some((key) => query.getAll(key).length !== 1)) {
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      }
      const name = query.get('name');
      const contentType = request.headers.get('content-type')?.trim().toLowerCase() || 'application/octet-stream';
      if (!name || name.length > 200 || /[\x00-\x1f\x7f/\\]/.test(name) ||
        !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(contentType)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const scope = {
        courseId: queryId(query.get('courseId')), homeworkId: queryId(query.get('homeworkId')),
        revision: revision(query.get('revision')), operationId: operationId(query.get('operationId')),
        fileId: operationId(query.get('fileId')), name, contentType,
      };
      if (Number(request.headers.get('content-length')) > TRONCLASS_MAX_FILE_BYTES) {
        throw new NuniError(413, 'BODY_TOO_LARGE');
      }
      if (activeUploads >= MAX_CONCURRENT_UPLOADS) throw new NuniError(429, 'TRONCLASS_UPLOAD_BUSY');
      activeUploads++;
      try {
        const submissions = await getSubmissions();
        submissions.assertAttachmentWritesEnabled();
        await bindings.assertCurrent(actor.ownerKey, scope.revision);
        const bytes = await boundedBytes(request, TRONCLASS_MAX_FILE_BYTES);
        if (bytes.byteLength === 0) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
        result = await submissions.upload(actor.ownerKey, { ...scope, bytes }, request.signal);
      } finally {
        activeUploads--;
      }
    } else {
      if (request.nextUrl.search) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new NuniError(415, 'TRONCLASS_INVALID_INPUT');
      }
      const input = inputRecord(await boundedJson(request, 96 * 1024));
      switch (input.action) {
        case 'attendance':
        case 'attendance-check-in': {
          const writing = input.action === 'attendance-check-in';
          only(input, writing ? ['action', 'courseId', 'revision', 'rollcallId', 'method', 'numberCode', 'confirmed']
            : ['action', 'courseId', 'revision']);
          const scope = { courseId: id(input.courseId), revision: revision(input.revision) };
          if (!/^[a-f0-9]{32}$/.test(scope.revision)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          if (writing && (input.confirmed !== true || typeof input.method !== 'string' ||
            !['number', 'self_registration'].includes(input.method) || (input.method === 'number'
              ? typeof input.numberCode !== 'string' || !/^\d{4}$/.test(input.numberCode)
              : input.numberCode !== undefined))) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          const rollcallId = writing ? id(input.rollcallId) : undefined;
          if (!dependencies.rateLimit) checkOwnerLimit(attendanceLimiter, actor.ownerKey);
          const attendance = dependencies.attendance ?? (await import('./tronClassAttendance')).createTronClassAttendanceService({
            bindings,
            assertActor: async () => {
              const current = await authenticate(request);
              if (current.ownerKey !== actor.ownerKey || current.provider !== actor.provider) throw new NuniError(409, 'SESSION_CHANGED');
            },
          });
          result = writing ? await attendance.checkIn(actor.ownerKey, { ...scope, rollcallId: rollcallId!,
            method: input.method as 'number' | 'self_registration',
            ...(input.method === 'number' ? { numberCode: input.numberCode as string } : {}), confirmed: true }, request.signal)
            : await attendance.read(actor.ownerKey, scope, request.signal);
          break;
        }
        case 'status':
          only(input, ['action']);
          result = await bindings.getStatus(actor.ownerKey);
          break;
        case 'connect':
          only(input, ['action', 'schoolId', 'account', 'password', 'expectedRevision']);
          if (input.schoolId !== 'pu' || typeof input.account !== 'string' || typeof input.password !== 'string') {
            throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          }
          result = await bindings.connect(actor.ownerKey, {
            schoolId: 'pu', account: input.account, password: input.password,
            expectedRevision: expectedRevision(input.expectedRevision),
          }, request.signal);
          break;
        case 'disconnect':
          only(input, ['action', 'expectedRevision']);
          result = await bindings.disconnect(actor.ownerKey, expectedRevision(input.expectedRevision));
          break;
        case 'sync': {
          only(input, ['action', 'courseId', 'revision', 'overviewContents', 'courseContextVersion', 'scheduleContextVersion', 'creditContextVersion', 'coursePeriod']);
          const version = courseContextVersion(input.courseContextVersion);
          const scheduleVersion = scheduleContextVersion(input.scheduleContextVersion);
          const creditVersion = creditContextVersion(input.creditContextVersion);
          const coursePeriod = readCoursePeriod(input);
          if (input.overviewContents !== undefined &&
              (input.overviewContents !== true || input.courseId !== undefined || !input.revision))
            throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          if (!dependencies.rateLimit) checkOwnerLimit(syncLimiter, actor.ownerKey);
          const snapshot = await (dependencies.read ?? createTronClassIntegrationReader({ bindings }))(actor.ownerKey,
            { ...(input.overviewContents === true ? { overviewContents: true } : {}), ...(coursePeriod ? { coursePeriod } : {}),
              ...(input.courseId === undefined ? {} : { courseId: id(input.courseId) }),
              ...(input.courseId === undefined && input.revision === undefined ? {} : { revision: revision(input.revision) }) }, request.signal);
          readRevision = snapshot.revision;
          result = courseContextResponse(snapshot, version, scheduleVersion, creditVersion);
          break;
        }
        case 'course-grades': {
          only(input, ['action', 'courseId', 'revision', 'courseContextVersion', 'coursePeriod']);
          courseContextVersion(input.courseContextVersion);
          const coursePeriod = readCoursePeriod(input);
          if (!dependencies.rateLimit) checkOwnerLimit(examReadLimiter, actor.ownerKey);
          result = await (dependencies.courseGrades ?? createTronClassCourseGradesReader({ bindings }))(
            actor.ownerKey, id(input.courseId), revision(input.revision), request.signal, coursePeriod);
          break;
        }
        case 'courses': {
          only(input, ['action', 'revision', 'includeSchedule', 'courseContextVersion', 'scheduleContextVersion', 'creditContextVersion', 'coursePeriod']);
          if (input.includeSchedule !== undefined && typeof input.includeSchedule !== 'boolean')
            throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          const version = courseContextVersion(input.courseContextVersion);
          const scheduleVersion = scheduleContextVersion(input.scheduleContextVersion);
          const creditVersion = creditContextVersion(input.creditContextVersion);
          const coursePeriod = readCoursePeriod(input);
          if (!dependencies.rateLimit) checkOwnerLimit(courseIndexLimiter, actor.ownerKey);
          const index = await (dependencies.courses ?? createTronClassCourseIndexReader({ bindings }))(actor.ownerKey, request.signal,
            input.revision === undefined ? undefined : revision(input.revision),
            coursePeriod ?? (input.includeSchedule === true));
          readRevision = index.revision;
          result = courseContextResponse(index, version, scheduleVersion, creditVersion);
          break;
        }
        case 'exams': {
          only(input, ['action', 'courseId', 'revision', 'courseContextVersion', 'coursePeriod']);
          courseContextVersion(input.courseContextVersion);
          const coursePeriod = readCoursePeriod(input);
          if (!dependencies.rateLimit) {
            checkOwnerLimit(examLimiter, actor.ownerKey);
            // Exam attempts and scores share the personal-results quota with course grades.
            checkOwnerLimit(examReadLimiter, actor.ownerKey);
          }
          result = await (dependencies.exams ?? createTronClassExamReader({ bindings }))(actor.ownerKey,
            { courseId: id(input.courseId), revision: revision(input.revision), ...(coursePeriod ? { coursePeriod } : {}) }, request.signal);
          break;
        }
        case 'prepare':
          only(input, ['action', 'courseId', 'homeworkId', 'revision']);
          result = preparationForHistoryClient(request, await (await getSubmissions()).prepare(actor.ownerKey, {
            courseId: id(input.courseId), homeworkId: id(input.homeworkId), revision: revision(input.revision),
          }, request.signal));
          break;
        case 'submit':
          only(input, ['action', 'courseId', 'homeworkId', 'revision', 'operationId', 'content', 'attachments', 'confirmed', 'via']);
          if (input.confirmed !== true || typeof input.content !== 'string' || input.content.length > 20_000 ||
            !Array.isArray(input.attachments) || input.attachments.length > 4 ||
            new Set(input.attachments).size !== input.attachments.length ||
            (input.via !== undefined && input.via !== 'assistant')) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
          if (input.via === 'assistant')
            await requireAssistantHomeworkGrant(actor, input.attachments.length,
              dependencies.assistantPermissions ?? readPlatformAssistantPermissions);
          result = await (await getSubmissions()).submit(actor.ownerKey, {
            courseId: id(input.courseId), homeworkId: id(input.homeworkId), revision: revision(input.revision),
            operationId: operationId(input.operationId), content: input.content,
            attachments: input.attachments.map(operationId), confirmed: true,
          }, request.signal);
          break;
        case 'recover-operation': {
          only(input, ['action', 'revision', 'courseId', 'homeworkId', 'hint']);
          const scope = { revision: revision(input.revision), courseId: id(input.courseId), homeworkId: id(input.homeworkId) };
          const found = await (await getSubmissions()).recoverOperationId(actor.ownerKey, { ...scope, ...(input.hint === undefined ? {} : { hint: operationId(input.hint) }) });
          result = { source: 'tronclass', schoolId: 'pu', ...scope, operationId: found };
          break;
        }
        case 'reconcile':
          only(input, ['action', 'operationId', 'revision']);
          result = await (await getSubmissions()).reconcile(actor.ownerKey, {
            operationId: operationId(input.operationId), revision: revision(input.revision),
          });
          break;
        case 'cancel-preparation':
          only(input, ['action', 'courseId', 'homeworkId', 'operationId', 'revision']);
          result = await (await getSubmissions()).cancelPreparation(actor.ownerKey, {
            courseId: id(input.courseId), homeworkId: id(input.homeworkId),
            operationId: operationId(input.operationId), revision: revision(input.revision),
          });
          break;
        default:
          throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      }
    }
    // A long school request must not disclose data after this app session is revoked.
    const current = await authenticate(request);
    if (current.ownerKey !== actor.ownerKey) throw new NuniError(409, 'SESSION_CHANGED');
    // Platform authentication can outlast a disconnect or rebind. Recheck the
    // actual read result, including reads without a caller-supplied revision.
    if (readRevision !== null) await bindings.assertCurrent(actor.ownerKey, readRevision);
    return response(200, result);
  } catch (error) {
    const rateLimited = error && typeof error === 'object' && 'code' in error && error.code === 'resource-exhausted';
    const status = error instanceof NuniError ? error.status : rateLimited ? 429 : 503;
    const candidate = error instanceof NuniError ? error.code : rateLimited ? 'TRONCLASS_RATE_LIMITED' : 'TRONCLASS_UNAVAILABLE';
    const code = /^[A-Z][A-Z0-9_]{0,99}$/.test(candidate) ? candidate : 'TRONCLASS_UNAVAILABLE';
    const message = ERROR_MESSAGES[code] ?? (status === 401 ? '登入已到期，請重新登入或連接 TronClass。'
      : status === 409 ? '這筆操作的狀態已變更，請重新讀取後再操作。'
      : status === 429 ? '操作過於頻繁，請稍後再試。'
      : status === 403 ? '目前無法存取這份課程資料。'
      : status === 422 || status === 400 ? '請重新確認輸入的資料。'
      : 'TronClass 暫時無法完成這次操作，請稍後再試。');
    const retryAfterMs = retryAfterMsFromError(error);
    return response(status, {
      error: code,
      message,
      ...(retryAfterMs ? { retryAfterMs } : {}),
    }, retryAfterMs);
  }
}
