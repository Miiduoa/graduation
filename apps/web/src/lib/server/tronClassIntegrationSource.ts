import type { TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import { normalizeTronClassOtherActivityType, type TronClassOtherActivity } from '@campus/shared/src/tronClassOtherActivities';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassCourseIndex, TronClassCourseIndexError } from '@campus/shared/src/tronClassCourseIndex';
import { authorizedTronClassStudentRole, intersectDuplicateTronClassCourse, listedTronClassCourseRole, tronClassCourseRoleEvidence } from '@campus/shared/src/tronClassCourseRole';
import {
  classifyTronClassCourse,
  tronClassCourseScopeSignals,
  type TronClassCourseScope,
} from '@campus/shared/src/tronClassCourseScope';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { normalizeTronClassScheduleText } from '@campus/shared/src/imports/tronClassTimetable';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import { isTronClassNonCourseSpace } from '@campus/shared/src/tronClassCourseClassification';
import { decodeTronClassDatedMeetings, decodeTronClassScheduleWindow } from '@campus/shared/src/tronClassSchedule';
import {
  HOMEWORK_MAX_PAGES,
  HOMEWORK_PAGE_SIZE,
  TRONCLASS_ORIGIN,
  classifySchoolReadError,
  formatHomeworkDeadlineTaipei,
  homeworkDescriptionText,
  homeworkPageAdvance,
  isAnnouncementActivityType,
  isMaterialActivityType,
  materialDescriptionText,
  schoolHttpStatus,
  tronClassActivityHref,
  tronClassCourseHref,
  tronClassUploadHref,
} from '@campus/shared/src/puLmsReadonly';
import type {
  TronClassCourseExams,
  TronClassCourseSummary,
  TronClassExamItem,
  TronClassHomeworkItem,
  TronClassSnapshot,
  TronClassSyncError,
} from '../tronClassIntegrationTypes';
import type { LmsReadOptions, LmsReadResult, LmsReadonlySource } from './tronClassLmsSource';
import { tronClassLmsReadonlySource, tronClassLmsReadonlySourceFor } from './tronClassLmsSource';
import { getTronClassLoginSchool, PU_TRONCLASS_LOGIN_SCHOOL } from '@campus/shared/src/tronClassLoginSchools';
import { createTronClassBindingService, type TronClassBoundSession } from './tronClassBinding';
import { assertTronClassStudentEnrollment } from './tronClassCourseEnrollment';
import { parseTronClassCourseGradePublication, parseTronClassOwnCourseScores, releasedCourseGrade } from './tronClassCourseGrades';
import { isTronClassSourceVisible } from './tronClassSourceVisibility';
import { isTronClassMaterialDownloadAllowed, tronClassMaterialUploadKey } from './tronClassMaterialFile';

const READ_BUDGET_MS = 50_000;
const HOMEWORK_RETRY_MS = 500;
const MAX_FEED_ITEMS = 5_000;

type HomeworkReadReason = 'http' | 'invalid_shape' | 'invalid_row' | 'pagination' | 'timeout' | 'budget';

type BindingService = ReturnType<typeof createTronClassBindingService>;
/**
 * 唯讀的課程、作業、成績、考試可以讀目前開放 TronClass 登入的學校連線（requireReadBinding）。
 * 只提供 requireBinding 的呼叫端維持只讀靜宜。
 */
type BindingReader = Pick<BindingService, 'requireBinding' | 'assertCurrent'> & Partial<Pick<BindingService, 'requireReadBinding'>>;
type Source = LmsReadonlySource;
type CourseContents = Pick<TronClassSnapshot, 'announcements' | 'materials' | 'otherActivities' | 'errors'>;
type ReadStep = <T>(request: (options: LmsReadOptions) => Promise<T>) => Promise<T>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function text(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function positiveId(value: unknown): number | null {
  const id = typeof value === 'number' ? value
    : typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function time(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 80) return null;
  const instant = parseTaipeiInstant(value);
  return instant === null ? null : new Date(instant).toISOString();
}

function dateField(value: unknown): string | undefined {
  const raw = text(value, 40);
  return raw && parseTaipeiInstant(raw) !== null ? raw : undefined;
}

function courseTypeField(value: unknown): number | undefined {
  const numeric = typeof value === 'number' ? value
    : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  return Number.isSafeInteger(numeric) ? numeric : undefined;
}

function yearCodeField(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 80 && value <= 200) return String(value);
  return text(value, 20);
}

function rethrowSession(error: unknown): void {
  if (error instanceof NuniError && (error.status === 409 || error.code === 'TRONCLASS_READ_TIMEOUT')) throw error;
  if (classifySchoolReadError(error) === 'session') throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
}

function parseCourses(
  raw: unknown,
  deniedStudentRoles: Set<number>,
  includeSchedule = false,
  boundUserId?: number,
  incompleteSchedules?: Set<number>,
  origin: string = TRONCLASS_ORIGIN,
): TronClassCourseSummary[] {
  if (!Array.isArray(raw) || raw.length > 1000) throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
  const seen = new Set<number>();
  return raw.map((value) => {
    const row = record(value);
    const id = positiveId(row.id);
    const name = text(row.name);
    if (!id || !name || seen.has(id)) throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
    seen.add(id);
    // Some schools (PU) send no role field. The same evidence rule as sign-in matching
    // checks both instructor aliases for the bound, verified TronClass user id. Keep
    // denial evidence private to this read.
    const evidence = tronClassCourseRoleEvidence(row, boundUserId);
    const courseRole = listedTronClassCourseRole(evidence, boundUserId);
    const denyStudent = evidence.denyStudent;
    if (denyStudent) deniedStudentRoles.add(id);
    const studentAuthorized = authorizedTronClassStudentRole(evidence);
    const teachers = Array.isArray(row.teachers) && row.teachers.length ? row.teachers
      : Array.isArray(row.instructors) ? row.instructors : [];
    const semester = record(row.semester);
    const academicYear = record(row.academic_year);
    const semesterCode = text(semester.code, 40);
    const academicYearCode = yearCodeField(academicYear.code) || yearCodeField(row.academic_year);
    const startDate = dateField(row.start_date);
    const endDate = dateField(row.end_date);
    const courseType = courseTypeField(row.course_type);
    const credit = readCourseCredit(row.credit ?? row.credits);
    const datedMeetings = row.datedMeetings === undefined ? undefined : decodeTronClassDatedMeetings(row.datedMeetings);
    const scheduleWindow = row.scheduleWindow === undefined ? undefined : decodeTronClassScheduleWindow(row.scheduleWindow);
    const invalidSchedule = datedMeetings === null || scheduleWindow === null ||
      !!(scheduleWindow && datedMeetings?.some(meeting => meeting.date < scheduleWindow.startDate || meeting.date > scheduleWindow.endDate));
    if (invalidSchedule || Object.hasOwn(row, 'scheduleReadError')) incompleteSchedules?.add(id);
    // A malformed occurrence list cannot silently turn a dated lesson into a weekly class.
    const schedule = invalidSchedule ? '' : normalizeTronClassScheduleText(row.classroom_schedule).slice(0, 500);
    const scheduleText = includeSchedule ? schedule.slice(0, 300) : '';
    return {
      ...(schedule ? { schedule } : {}),
      ...(scheduleText ? { scheduleText } : {}),
      ...(invalidSchedule || datedMeetings === undefined ? {} : { datedMeetings: datedMeetings! }),
      ...(invalidSchedule || scheduleWindow === undefined ? {} : { scheduleWindow: scheduleWindow! }),
      id, name, code: text(row.course_code, 100),
      teachers: teachers.slice(0, 30).map((person) => text(record(person).name, 100)).filter(Boolean),
      semester: text(row.semester, 100) || text(semester.name, 100) || text(semester.code, 100) || null,
      ...(semesterCode ? { semesterCode } : {}),
      ...(academicYearCode ? { academicYear: academicYearCode } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(courseType === undefined ? {} : { courseType }),
      ...(credit === null ? {} : { credit }),
      status: text(row.status, 40), href: tronClassCourseHref(id, origin),
      courseRole,
      ...(studentAuthorized ? { studentAuthorized: true as const } : {}),
    };
  });
}

/** 課程連結是讀取時用連線學校的網址建的，同一門課的其他連結沿用它。 */
function courseOrigin(course: TronClassCourseSummary): string {
  try {
    return new URL(course.href).origin;
  } catch {
    return TRONCLASS_ORIGIN;
  }
}

function parseHomework(raw: unknown, course: TronClassCourseSummary): TronClassHomeworkItem | null {
  const row = record(raw);
  const id = positiveId(row.id);
  const title = text(row.title || row.name);
  if (!id || !title || (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) return null;
  const deadline = time(row.deadline) || time(row.end_time);
  return {
    id, courseId: course.id, courseName: course.name, title, deadline,
    deadlineLabel: formatHomeworkDeadlineTaipei(deadline),
    // A draft or an unrecognised response must never be labelled as submitted.
    submitted: typeof row.submitted === 'boolean' ? row.submitted : null,
    description: homeworkDescriptionText(record(row.data).description ?? row.description),
    href: tronClassActivityHref(course.id, id, courseOrigin(course)),
  };
}

function courseScopeOf(course: TronClassCourseSummary): TronClassCourseScope {
  return course.courseScope ?? 'current';
}

function courseError(
  course: TronClassCourseSummary,
  area: TronClassSyncError['area'],
  extra?: Pick<TronClassSyncError, 'kind' | 'message'>,
): TronClassSyncError {
  const names = { homework: '作業', materials: '教材', announcements: '公告', courses: '課程' };
  return {
    courseId: course.id,
    area,
    message: extra?.message ?? `${course.name}的${names[area]}尚未完整讀取，請重新整理。`,
    kind: extra?.kind ?? 'transient',
    courseScope: courseScopeOf(course),
    courseName: course.name,
  };
}

function logHomeworkReadFailed(
  reason: HomeworkReadReason,
  status: number | null | undefined,
  course: TronClassCourseSummary,
): void {
  console.info(JSON.stringify({
    msg: 'tronclass_homework_read_failed',
    reason,
    status: status ?? null,
    semesterCode: course.semesterCode ?? course.semester ?? null,
    courseType: course.courseType ?? null,
  }));
}

function isAbsentHomeworkStatus(status: number | null): boolean {
  return status === 404 || status === 410;
}

function isTransientHomeworkStatus(status: number | null): boolean {
  return status === 429 || (status !== null && status >= 500);
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function withCourseScope(course: TronClassCourseSummary, now: Date): TronClassCourseSummary {
  const signals = tronClassCourseScopeSignals(course, now);
  if (signals.missingTerm && signals.scope === 'current') {
    console.info(JSON.stringify({
      msg: 'tronclass_course_scope_incomplete',
      reason: 'missing_term',
      courseType: course.courseType ?? null,
    }));
  }
  return { ...course, courseScope: signals.scope };
}

/** Persisted course-index must stay readable by main's `decodeTronClassCourseIndex`. */
function publishedCourseIndexCourse(course: TronClassCourseSummary): TronClassCourseSummary {
  return {
    id: course.id,
    name: course.name,
    code: course.code,
    teachers: course.teachers,
    semester: course.semester,
    status: course.status,
    href: course.href,
    ...(course.credit === undefined ? {} : { credit: course.credit }),
    ...(course.scheduleText === undefined ? {} : { scheduleText: course.scheduleText }),
    ...(course.schedule === undefined ? {} : { schedule: course.schedule }),
    ...(course.datedMeetings === undefined ? {} : { datedMeetings: course.datedMeetings }),
    ...(course.scheduleWindow === undefined ? {} : { scheduleWindow: course.scheduleWindow }),
    ...(course.courseRole === undefined ? {} : { courseRole: course.courseRole }),
    ...(course.studentAuthorized ? { studentAuthorized: true as const } : {}),
  };
}

async function readHomework(
  source: Source, cookies: Record<string, string>, course: TronClassCourseSummary,
  check: () => Promise<void>, read: ReadStep, retryMs: number,
): Promise<{ homework: TronClassHomeworkItem[]; errors: TronClassSyncError[] }> {
  const items: TronClassHomeworkItem[] = [];
  const seen = new Set<number>();
  let accumulated = 0;
  let skippedRows = 0;
  const fail = (
    reason: HomeworkReadReason,
    status: number | null | undefined,
    kind: TronClassSyncError['kind'] = 'transient',
  ): { homework: TronClassHomeworkItem[]; errors: TronClassSyncError[] } => {
    logHomeworkReadFailed(reason, status, course);
    const message = kind === 'partial' && skippedRows > 0
      ? `${course.name}有 ${skippedRows} 筆作業資料無法解析。`
      : `${course.name}的作業暫時讀不到。`;
    return {
      homework: items,
      errors: [courseError(course, 'homework', { kind, message })],
    };
  };
  try {
    for (let page = 1; page <= HOMEWORK_MAX_PAGES; page++) {
      await check();
      let response = await read(options => source.fetchHomeworkPage(cookies, course.id, page, HOMEWORK_PAGE_SIZE, options));
      if (!response.ok && (isTransientHomeworkStatus(response.status) || response.status === null)) {
        await wait(retryMs);
        await check();
        response = await read(options => source.fetchHomeworkPage(cookies, course.id, page, HOMEWORK_PAGE_SIZE, options));
      }
      if (!response.ok) {
        if (isAbsentHomeworkStatus(response.status)) return { homework: items, errors: [] };
        return fail('http', response.status);
      }
      const rows = response.value.homework_activities;
      if (!Array.isArray(rows)) return fail('invalid_shape', 200);
      if (rows.length > HOMEWORK_PAGE_SIZE) return fail('pagination', 200);
      for (const raw of rows) {
        const row = record(raw);
        const id = positiveId(row.id);
        if (!id || seen.has(id) || (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) {
          skippedRows += 1;
          continue;
        }
        seen.add(id);
        if (!isTronClassSourceVisible(row)) continue;
        const item = parseHomework(row, course);
        if (!item) {
          skippedRows += 1;
          continue;
        }
        items.push(item);
      }
      // The source total counts hidden rows too; filtering must not hide a
      // missing page or turn a complete source response into a partial one.
      accumulated += rows.length;
      const next = homeworkPageAdvance({
        page, pageSize: HOMEWORK_PAGE_SIZE, pageLength: rows.length,
        accumulated, total: response.value.total,
      });
      if (next === 'complete') {
        if (skippedRows === 0) return { homework: items, errors: [] };
        logHomeworkReadFailed('invalid_row', 200, course);
        return {
          homework: items,
          errors: [courseError(course, 'homework', {
            kind: 'partial',
            message: `${course.name}有 ${skippedRows} 筆作業資料無法解析。`,
          })],
        };
      }
      if (next === 'incomplete') return fail('pagination', 200, items.length > 0 ? 'partial' : 'transient');
    }
  } catch (error) {
    rethrowSession(error);
    return fail('timeout', null);
  }
  return fail('pagination', 200);
}

function announcement(raw: unknown, course: TronClassCourseSummary, source: 'course' | 'activity') {
  const row = record(raw);
  if (!isTronClassSourceVisible(row)) return null;
  const id = positiveId(row.id);
  const title = text(row.title || row.name);
  if (!id || !title || (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) return null;
  return {
    id: `${source}:${course.id}:${id}`, courseId: course.id, courseName: course.name, title,
    content: homeworkDescriptionText(row.content ?? record(row.data).description ?? row.description),
    publishedAt: time(row.created_at) || time(row.publish_time) || time(row.start_time), source,
    href: source === 'activity' ? tronClassActivityHref(course.id, id, courseOrigin(course))
      : tronClassCourseHref(course.id, courseOrigin(course)),
  };
}

/** The fixed school-wide feed can also carry course rows. Those belong to
 * their verified course feed, even when the directory is temporarily partial. */
async function readSiteAnnouncements(context: CourseReadContext): Promise<Pick<TronClassSnapshot, 'announcements' | 'errors'>> {
  const { binding, source, check, read, now } = context;
  await check();
  try {
    const response = await read(options => source.fetchSiteAnnouncements(binding.cookies, {
      ...options, timeoutMs: Math.min(options.timeoutMs ?? 8_000, 8_000),
    }));
    if (!response.ok || !Array.isArray(response.value) || response.value.length > MAX_FEED_ITEMS)
      throw new Error('Invalid site announcement feed');
    const ids = new Set<number>();
    const duplicates = new Set<number>();
    for (const raw of response.value) {
      const id = positiveId(record(raw).id);
      if (id && ids.has(id)) duplicates.add(id);
      if (id) ids.add(id);
    }
    const announcements: TronClassSnapshot['announcements'] = [];
    const courseFields = ['course_id', 'courseId', 'course', 'course_ids', 'course_name', 'courseName'];
    for (const raw of response.value) {
      const row = record(raw);
      const id = positiveId(row.id);
      const title = text(row.title || row.name);
      const data = record(row.data);
      if (!id || duplicates.has(id) || !title || !isTronClassSourceVisible(raw) ||
        (row.is_published !== undefined && row.is_published !== true && row.is_published !== 1) ||
        [row.scope, data.scope].some(scope => scope != null && scope !== 'site' && scope !== 'school') ||
        courseFields.some(key => row[key] != null || data[key] != null)) continue;
      const publishTime = row.publish_time ?? data.publish_time;
      const release = time(publishTime);
      if (publishTime != null && (!release || Date.parse(release) > now())) continue;
      announcements.push({
        id: `site:${id}`, courseId: null, courseName: '全校公告', title,
        content: homeworkDescriptionText(row.content ?? data.description ?? row.description),
        publishedAt: release ?? time(row.created_at), source: 'site', href: `${context.origin}/`,
      });
    }
    return { announcements, errors: [] };
  } catch (error) {
    rethrowSession(error);
    return { announcements: [], errors: [{ courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' }] };
  }
}

function material(raw: unknown, course: TronClassCourseSummary) {
  const row = record(raw);
  if (!isTronClassSourceVisible(row)) return null;
  const id = positiveId(row.id);
  const title = text(row.title || row.name);
  const type = text(row.type, 40);
  if (!id || !title || !type || !isMaterialActivityType(type) ||
    (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) return null;
  const uploads = Array.isArray(row.uploads) ? row.uploads : Array.isArray(row.attachments) ? row.attachments : [];
  const files = uploads.slice(0, 30).flatMap((item) => {
    const file = record(item);
    if (!isTronClassSourceVisible(file)) return [];
    const name = text(file.name || file.filename, 200);
    if (!name) return [];
    // 教材下載只經過靜宜的下載路徑；別校的檔案請到該校 TronClass 頁面下載。
    const key = isTronClassMaterialDownloadAllowed(file) && courseOrigin(course) === TRONCLASS_ORIGIN
      ? tronClassMaterialUploadKey(file) : null;
    const allowDownload = file.allow_download === true;
    return [{ name, allowDownload, downloadHref: allowDownload && key ? tronClassUploadHref(key) : null }];
  });
  const content = materialDescriptionText(record(row.data).description ?? row.description);
  return {
    id, courseId: course.id, courseName: course.name, title, type, files,
    ...(content ? { content } : {}), href: tronClassActivityHref(course.id, id, courseOrigin(course)),
  };
}

function visibleSourceRows(rows: unknown[]): unknown[] {
  // A stale public copy in another feed must not override a hidden copy of the
  // same activity. Course announcements have their own ID namespace.
  const denied = new Set<number>();
  for (const raw of rows) {
    const id = positiveId(record(raw).id);
    if (id && !isTronClassSourceVisible(raw)) denied.add(id);
  }
  return rows.filter((raw) => isTronClassSourceVisible(raw) && !denied.has(positiveId(record(raw).id) ?? 0));
}

/** The unfiltered feed establishes coverage; another feed may only deny or conflict, never add rows. */
function otherActivities(
  rows: unknown[], observedRows: unknown[], course: TronClassCourseSummary,
): TronClassOtherActivity[] | null {
  const denied = new Set<number>();
  const signatures = new Map<number, string>();
  const conflicting = new Set<number>();
  for (const raw of observedRows) {
    const row = record(raw);
    const id = positiveId(row.id);
    if (!id) continue;
    if (!isTronClassSourceVisible(row)) { denied.add(id); continue; }
    const signature = JSON.stringify([
      row.course_id === undefined ? course.id : positiveId(row.course_id),
      text(row.type, 40).toLowerCase(), text(row.title || row.name),
    ]);
    if (signatures.has(id) && signatures.get(id) !== signature) conflicting.add(id);
    signatures.set(id, signature);
  }
  const result: TronClassOtherActivity[] = [];
  const seen = new Set<number>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const row = record(raw);
    if (!isTronClassSourceVisible(row)) continue;
    // An unreadable type could itself be an omitted action, so it cannot prove an empty index.
    if (typeof row.type !== 'string' || !row.type.trim() || row.type.length > 40) return null;
    const type = normalizeTronClassOtherActivityType(row.type);
    if (!type) continue;
    const id = positiveId(row.id);
    const title = text(row.title || row.name);
    if (!id || !title || (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) return null;
    if (denied.has(id)) continue;
    if (conflicting.has(id)) return null;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ id, courseId: course.id, title, type, href: tronClassCourseHref(course.id, courseOrigin(course)) });
  }
  return result;
}

async function readContents(
  source: Source, cookies: Record<string, string>, course: TronClassCourseSummary,
  check: () => Promise<void>, read: ReadStep,
  include: { announcements?: boolean; materials?: boolean; otherActivities?: boolean } = { announcements: true, materials: true },
): Promise<CourseContents> {
  await check();
  const load = async (request: (options: LmsReadOptions) => Promise<LmsReadResult<unknown[]>>) => {
    try {
      const response = await read(request);
      return typeof response?.ok === 'boolean' ? response : { ok: false as const, status: null };
    }
    catch (error) { rethrowSession(error); return { ok: false as const, status: schoolHttpStatus(error) }; }
  };
  const skipped = { ok: true as const, value: [] as unknown[] };
  const needAnnouncements = include.announcements === true;
  const needMaterials = include.materials === true;
  // Activity announcements live on the course activity feed, so announcement
  // reads still request it; courseware is only needed for materials.
  const [activities, courseware, notices] = await Promise.all([
    needAnnouncements || needMaterials ? load(options => source.fetchActivities(cookies, course.id, '', options)) : skipped,
    needMaterials ? load(options => source.fetchActivities(cookies, course.id, 'type=courseware_activity', options)) : skipped,
    needAnnouncements ? load(options => source.fetchCourseAnnouncements(cookies, course.id, options)) : skipped,
  ]);
  await check();
  const errors: TronClassSyncError[] = [];
  if (needMaterials && (!activities.ok || (!courseware.ok && courseware.status !== 404))) errors.push(courseError(course, 'materials'));
  if (needAnnouncements && (!activities.ok || (!notices.ok && notices.status !== 404))) errors.push(courseError(course, 'announcements'));
  for (const result of [activities, courseware, notices]) {
    if (result.ok && (!Array.isArray(result.value) || result.value.length > MAX_FEED_ITEMS)) {
      throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
    }
  }
  const materials: TronClassSnapshot['materials'] = [];
  const announcements: TronClassSnapshot['announcements'] = [];
  const seenMaterials = new Set<number>();
  const seenAnnouncements = new Set<string>();
  const addAnnouncement = (item: ReturnType<typeof announcement>) => {
    if (!item) return;
    const key = JSON.stringify([item.courseId, item.id.split(':').at(-1), item.title, item.content]);
    if (!seenAnnouncements.has(key)) { seenAnnouncements.add(key); announcements.push(item); }
  };
  for (const raw of visibleSourceRows(notices.ok ? notices.value : [])) addAnnouncement(announcement(raw, course, 'course'));
  const observedRows = [...(activities.ok ? activities.value : []), ...(courseware.ok ? courseware.value : [])];
  const activityRows = visibleSourceRows(observedRows);
  // Conflicting copies must not put a known discussion or school action back into materials.
  const nonMaterialIds = new Set(activityRows.flatMap(raw => {
    const row = record(raw);
    const id = positiveId(row.id);
    return id && normalizeTronClassOtherActivityType(row.type) ? [id] : [];
  }));
  for (const raw of activityRows) {
    const item = needMaterials && !nonMaterialIds.has(positiveId(record(raw).id) ?? 0) ? material(raw, course) : null;
    if (item && !seenMaterials.has(item.id)) { seenMaterials.add(item.id); materials.push(item); }
    if (needAnnouncements && isAnnouncementActivityType(record(raw).type)) addAnnouncement(announcement(raw, course, 'activity'));
  }
  const activityIndex = include.otherActivities && activities.ok
    ? otherActivities(activities.value, observedRows, course) : null;
  if (include.otherActivities && activities.ok && activityIndex === null &&
    !errors.some(error => error.area === 'materials')) {
    // Keep legacy error areas compatible. Collection presence, not this area,
    // determines whether the other-activity index was completely read.
    errors.push({ courseId: course.id, area: 'materials', message: `${course.name}的其他課程活動尚未完整讀取，請重新整理。` });
  }
  return { announcements, materials, errors, ...(activityIndex === null ? {} : { otherActivities: activityIndex }) };
}

export type TronClassReaderDependencies = {
  bindings?: BindingReader; source?: Source; now?: () => number; budgetMs?: number;
  homeworkRetryMs?: number;
};

type TronClassReadBinding = Omit<TronClassBoundSession, 'schoolId'> & { schoolId: string };

export type TronClassSnapshotAuthorization = {
  binding: TronClassBoundSession;
  assertGrant: () => Promise<void>;
};

type CourseReadContext = {
  statuses: readonly ('ongoing' | 'upcoming' | 'ended')[];
  binding: TronClassReadBinding;
  /** 連線學校的 TronClass 網址（來自學校清單）。 */
  origin: string;
  courses: TronClassCourseSummary[];
  deniedStudentRoles: ReadonlySet<number>;
  errors: TronClassCourseIndexError[];
  check: () => Promise<void>;
  read: ReadStep;
  source: Source;
  now: () => number;
  deadline: number;
  keepPartialOnBudget: () => void;
  homeworkRetryMs: number;
};

/** Shared identity, course-list and cancellation boundary for both read shapes. */
function createTronClassCourseOperation(dependencies: TronClassReaderDependencies) {
  const bindings = dependencies.bindings ?? createTronClassBindingService();
  const fixedSource = dependencies.source;
  const now = dependencies.now ?? Date.now;
  return async <T>(ownerKey: string, readResult: (context: CourseReadContext) => Promise<T>,
    signal?: AbortSignal, authorization?: TronClassSnapshotAuthorization, revision?: string,
    extra?: boolean | 'ended'): Promise<T> => {
    const includeSchedule = extra === true;
    const coursePeriod = extra === 'ended' ? 'ended' as const : undefined;
    const homeworkRetryMs = dependencies.homeworkRetryMs ?? HOMEWORK_RETRY_MS;
    const deadline = now() + (dependencies.budgetMs ?? READ_BUDGET_MS);
    const controller = new AbortController();
    let terminal: NuniError | undefined;
    let keepPartialOnBudget = false;
    let rejectCancelled!: (error: NuniError) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectCancelled = reject; });
    const stop = (error: NuniError): NuniError => {
      if (!terminal) {
        terminal = error;
        if (!controller.signal.aborted) controller.abort();
        rejectCancelled(error);
      }
      return terminal;
    };
    const timeout = () => new NuniError(503, 'TRONCLASS_READ_TIMEOUT');
    const abortClient = () => { stop(timeout()); };
    const expireBudget = () => {
      if (keepPartialOnBudget && !terminal) {
        if (!controller.signal.aborted) controller.abort();
        return;
      }
      stop(timeout());
    };
    const active = () => {
      if (terminal) throw terminal;
      if (controller.signal.aborted || now() >= deadline) {
        if (keepPartialOnBudget) throw timeout();
        throw stop(timeout());
      }
    };
    const raceUntilDeadline = async <T>(work: Promise<T>): Promise<T> => {
      if (terminal) throw terminal;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const remaining = Math.max(1, deadline - now());
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeout()), remaining);
      });
      try {
        return await Promise.race([work, expired, cancelled]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    // Recheck the captured LMS user on every school call. A legacy snapshot
    // without userId keeps boundUserId unset so assertCurrent skips that
    // comparison and an already-connected owner is not kicked off.
    let boundUserId: number | undefined;
    let boundRevision: string;
    const verifyBinding = async (revision: string) => {
      try {
        await raceUntilDeadline(bindings.assertCurrent(ownerKey, revision, boundUserId));
      } catch (error) {
        if (error instanceof NuniError && error.code === 'TRONCLASS_READ_TIMEOUT') throw error;
        // A failed binding check is never an ordinary partial school-feed error.
        // Abort siblings even when the session expires or its store is unavailable.
        // Revoke sibling reads before any stale identity can publish a partial result.
        throw stop(error instanceof NuniError ? error : new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE'));
      }
    };
    const verifyGrant = async (grant: TronClassSnapshotAuthorization) => {
      try {
        await raceUntilDeadline(grant.assertGrant());
      } catch (error) {
        if (error instanceof NuniError && error.code === 'TRONCLASS_READ_TIMEOUT') throw error;
        // A revoked or unverifiable Agent grant is not a partial school-feed
        // failure. Cancel siblings before another request can use that grant.
        throw stop(error instanceof NuniError ? error : new NuniError(503, 'TRONCLASS_AGENT_UNAVAILABLE'));
      }
    };
    const checkBinding = async (revision: string) => {
      active();
      await verifyBinding(revision);
      active();
    };
    const checkGrant = async (grant: TronClassSnapshotAuthorization) => {
      active();
      await verifyGrant(grant);
      active();
    };
    const read: ReadStep = async request => {
      active();
      if (authorization) await checkGrant(authorization);
      // Direct Web/App and course reads need the same per-request identity
      // boundary as Agent reads: recheck the exact bound student every time.
      await checkBinding(boundRevision);
      try {
        const result = await raceUntilDeadline(
          request({ signal: controller.signal, timeoutMs: Math.max(1, Math.ceil(deadline - now())) }),
        );
        active();
        return result;
      } catch (error) {
        // Abort-aware transports and legacy adapters may fail differently.
        // Keep the original cancellation/authorization outcome for this sync.
        active();
        throw error;
      }
    };
    const operation = async (): Promise<T> => {
      try {
        active();
        const binding: TronClassReadBinding = authorization?.binding ?? await (bindings.requireReadBinding
          ? bindings.requireReadBinding(ownerKey, revision) : bindings.requireBinding(ownerKey, revision));
        if (revision !== undefined && binding.revision !== revision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
        const school = getTronClassLoginSchool(binding.schoolId);
        if (!school || school.schoolId !== binding.schoolId) throw new NuniError(409, 'TRONCLASS_SCHOOL_NOT_SUPPORTED');
        const origin = school.lmsOrigin;
        // 靜宜沿用原本的來源；別校每次讀取都在該校網址下執行。
        const source = fixedSource ?? (school.schoolId === PU_TRONCLASS_LOGIN_SCHOOL.schoolId
          ? tronClassLmsReadonlySource : tronClassLmsReadonlySourceFor(school.schoolId));
        // The captured authorization snapshot is checked against the current store below.
        boundUserId = binding.userId;
        boundRevision = binding.revision;
        const check = () => checkBinding(boundRevision);
        const deniedStudentRoles = new Set<number>();
        const incompleteSchedules = new Set<number>();
        const statuses = coursePeriod === 'ended' ? ['ended'] as const : ['ongoing', 'upcoming'] as const;
        const courses: TronClassCourseSummary[] = [];
        const indexed = new Map<number, TronClassCourseSummary>();
        const errors: TronClassCourseIndexError[] = [];
        for (const status of statuses) {
          await check();
          try {
            const rows = parseCourses(await read(options =>
              source.fetchCourses(binding.cookies, {
                userId: binding.userId, status, ...(includeSchedule ? { includeSchedule: true } : {}),
              }, options)),
            deniedStudentRoles, includeSchedule, binding.userId,
            includeSchedule ? incompleteSchedules : undefined, origin);
            for (const item of rows) {
              const previous = indexed.get(item.id);
              if (!previous) {
                indexed.set(item.id, item);
                courses.push(item);
              } else {
                intersectDuplicateTronClassCourse(previous, item, deniedStudentRoles);
              }
            }
          } catch (error) {
            if (status !== 'upcoming') throw error;
            rethrowSession(error);
            errors.push({ courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。' });
          }
        }
        if (incompleteSchedules.size > 0) {
          errors.push({ courseId: null, area: 'courses', message: '部分課程的上課時間尚未完整讀取，請重新整理。' });
        }
        const clock = new Date(now());
        for (let index = 0; index < courses.length; index++) {
          courses[index] = withCourseScope(courses[index], clock);
        }
        // Do not classify membership from a directory belonging to a replaced binding.
        await check();
        const result = await readResult({
          binding, origin, courses, deniedStudentRoles, statuses, errors, check, read, source, now,
          deadline, homeworkRetryMs, keepPartialOnBudget: () => { keepPartialOnBudget = true; },
        });
        // Consent can change while the last school response is in flight.
        // Recheck identity even after the school-read budget is exhausted;
        // a timeout here is a hung store, not a partial school feed.
        if (authorization) await verifyGrant(authorization);
        await verifyBinding(boundRevision);
        if (terminal) throw terminal;
        if (signal?.aborted) throw stop(timeout());
        return result;
      } catch (error) {
        let reason = error;
        try { rethrowSession(error); }
        catch (classified) { reason = classified; }
        throw stop(reason instanceof NuniError ? reason : new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE'));
      }
    };
    // One deadline covers identity checks and all reads for the selected operation.
    // Racing the cancellation also bounds providers that ignore AbortSignal.
    signal?.addEventListener('abort', abortClient, { once: true });
    if (signal?.aborted) abortClient();
    const timer = setTimeout(expireBudget, Math.max(1, deadline - now()));
    const run = operation();
    void run.catch(() => {});
    try {
      return await Promise.race([run, cancelled]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortClient);
      controller.abort();
    }
  };
}

/** Read only the verified owner's course picker; never starts a homework request. */
export function createTronClassCourseIndexReader(dependencies: TronClassReaderDependencies = {}) {
  const operation = createTronClassCourseOperation(dependencies);
  return (ownerKey: string, signal?: AbortSignal, revision?: string, extra?: boolean | 'ended'): Promise<TronClassCourseIndex> =>
    operation(ownerKey, async ({ binding, courses, errors, now }) => ({
      kind: 'course-index' as const, revision: binding.revision,
      fetchedAt: new Date(now()).toISOString(),
      courses: courses.map(publishedCourseIndexCourse),
      errors, partial: errors.length > 0,
    }), signal, undefined, revision, extra);
}

const MAX_EXAMS = 500;
const MAX_EXAM_SCORE_READS = 12;

function examWindow(row: Record<string, unknown>): TronClassExamItem['window'] {
  // Use the source's own flags. A time comparison alone cannot tell an extended
  // or individually reopened exam from a closed one.
  if (row.is_closed === true) return 'closed';
  if (row.is_started === false) return 'upcoming';
  if (row.is_started === true && row.is_closed === false) return 'open';
  return 'unknown';
}

/** Hidden, unpublished or not-yet-released exams never reach the student list. */
function isTronClassExamVisible(row: Record<string, unknown>, now: number): boolean {
  if (!isTronClassSourceVisible(row)) return false;
  if (row.is_published !== undefined && row.is_published !== true && row.is_published !== 1) return false;
  const publishTime = row.publish_time;
  if (publishTime == null || publishTime === '') return true;
  const visibleFrom = time(publishTime);
  return !!visibleFrom && Date.parse(visibleFrom) <= now;
}

function scorePublished(row: Record<string, unknown>): boolean {
  // Older PU feeds omit both flags and expose released scores on the student's
  // fixed submissions endpoint. Honor every explicit publication restriction.
  if (row.is_announce_score_time_passed !== undefined && row.is_announce_score_time_passed !== true) return false;
  if (row.announce_score_status === 'timed_announce') return row.is_announce_score_time_passed === true;
  return row.announce_score_status === undefined || row.announce_score_status === 'immediate_announce';
}

function matchesExamScope(item: Record<string, unknown>, examId: number, courseId: number, studentId: number): boolean {
  return (item.exam_id === undefined || positiveId(item.exam_id) === examId) &&
    (item.course_id === undefined || positiveId(item.course_id) === courseId) &&
    (item.student_id === undefined || positiveId(item.student_id) === studentId) &&
    (item.user_id === undefined || positiveId(item.user_id) === studentId) &&
    (item.user === undefined || positiveId(record(item.user).id) === studentId) &&
    (item.student === undefined || positiveId(record(item.student).id) === studentId);
}

function parseExam(raw: unknown, course: TronClassCourseSummary, studentId: number): {
  item: TronClassExamItem; readScore: boolean; invalidAttempts: boolean;
} | null {
  const row = record(raw);
  const id = positiveId(row.id);
  const title = text(row.title || row.name);
  if (!id || !title || (row.course_id !== undefined && positiveId(row.course_id) !== course.id)) return null;
  const attempts = row.exam_submissions;
  const invalidAttempts = attempts != null && (!Array.isArray(attempts) || !attempts.every(value => {
    if (positiveId(value)) return true; // The PU list normally contains bare submission IDs.
    const submission = record(value);
    return positiveId(submission.id) !== null && matchesExamScope(submission, id, course.id, studentId);
  }));
  const submissions = Array.isArray(attempts) && !invalidAttempts ? attempts : null;
  const attempted = submissions ? submissions.length > 0 : null;
  const published = scorePublished(row);
  return {
    item: {
      id, courseId: course.id, courseName: course.name, title,
      kind: row.is_practice_mode === true ? 'practice' : row.is_practice_mode === false ? 'exam' : 'unknown',
      opensAt: time(row.start_time), closesAt: time(row.end_time),
      window: examWindow(row), attempted,
      attempts: submissions ? submissions.length : null,
      score: null,
      scoreStatus: attempted === true ? (published ? 'unread' : 'unpublished') : attempted === false ? 'none' : 'unread',
      href: tronClassCourseHref(course.id, courseOrigin(course)),
    },
    readScore: attempted === true && published, invalidAttempts,
  };
}

/** Only the current session's exam-specific, confirmed submitted records.
 * Reject malformed envelopes and any explicit conflicting exam/student identity.
 * A list entry or created_at alone never proves that a test was handed in.
 */
function ownExamReceipts(raw: unknown, examId: number, courseId: number, studentId: number): NonNullable<TronClassExamItem['receipts']> | null {
  const row = record(raw);
  if (!Array.isArray(row.submissions) || row.submissions.length > 100 ||
    !matchesExamScope(row, examId, courseId, studentId) ||
    'error' in row || 'errors' in row || row.success === false ||
    (typeof row.status === 'number' && row.status >= 400) ||
    (row.has_next !== undefined && row.has_next !== false) ||
    (row.has_more !== undefined && row.has_more !== false) ||
    row.next_page != null || row.next_cursor != null ||
    (row.total != null && row.total !== row.submissions.length && row.total !== String(row.submissions.length))) return null;
  const receipts: NonNullable<TronClassExamItem['receipts']> = [];
  const seen = new Set<number>();
  for (const rawSubmission of row.submissions) {
    const item = record(rawSubmission);
    const id = positiveId(item.id);
    if (!id || seen.has(id) || positiveId(item.exam_id) !== examId ||
      !matchesExamScope(item, examId, courseId, studentId)) return null;
    seen.add(id);
    if (item.submitted_at == null || item.submitted_at === '') continue;
    const submittedAt = time(item.submitted_at);
    if (!submittedAt) return null;
    receipts.push({ id, submittedAt, method: item.submit_method === 'submitted_by_time_limit' ? 'time-limit' : 'unknown' });
  }
  return receipts.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.id - a.id);
}

function ownExamScore(raw: unknown, examId: number, courseId: number, studentId: number): string | null | undefined {
  const row = record(raw);
  if (!Array.isArray(row.submissions) || !matchesExamScope(row, examId, courseId, studentId) || !scorePublished(row) ||
    'error' in row || 'errors' in row || row.success === false || (typeof row.status === 'number' && row.status >= 400) ||
    !row.submissions.every(item => item && typeof item === 'object' && !Array.isArray(item) &&
      positiveId(item.exam_id) === examId && matchesExamScope(item, examId, courseId, studentId))) return undefined;
  if (row.submissions.length === 0) return null;
  for (const value of [row.exam_final_score, row.exam_score]) {
    const score = typeof value === 'number' ? value
      : typeof value === 'string' && /^\d{1,6}(?:\.\d{1,4})?$/.test(value) ? Number(value) : NaN;
    if (Number.isFinite(score) && score >= 0 && score <= 100_000) return String(Math.round(score * 100) / 100);
  }
  return null;
}

/**
 * Read-only exam list for one of the verified owner's own courses, with the
 * student's own published scores. It never starts, saves or submits an attempt.
 */
export function createTronClassExamReader(dependencies: TronClassReaderDependencies = {}) {
  const operation = createTronClassCourseOperation(dependencies);
  return (ownerKey: string, input: { courseId: number; revision?: string; coursePeriod?: 'ended' }, signal?: AbortSignal,
    authorization?: TronClassSnapshotAuthorization): Promise<TronClassCourseExams> => {
    if (positiveId(input.courseId) !== input.courseId) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    return operation(ownerKey, async (context) => {
      const { binding, courses, errors, check, read, source, now } = context;
      const course = courses.find((item) => item.id === input.courseId);
      if (!course) {
        // An incomplete directory cannot prove that membership was revoked.
        if (errors.length > 0) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
        throw new NuniError(403, 'TRONCLASS_COURSE_NOT_FOUND');
      }
      const fetchExams = source.fetchExams;
      if (!fetchExams) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      await check();
      const response = await read(options => fetchExams(binding.cookies, course.id, options));
      if (!response.ok) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      if (!Array.isArray(response.value) || response.value.length > MAX_EXAMS) {
        throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
      }
      const denied = new Set<number>();
      for (const raw of response.value) {
        const row = record(raw);
        const id = positiveId(row.id);
        if (id && !isTronClassExamVisible(row, now())) denied.add(id);
      }
      const seen = new Set<number>();
      const parsed: NonNullable<ReturnType<typeof parseExam>>[] = [];
      for (const raw of response.value) {
        const id = positiveId(record(raw).id);
        if (!id || seen.has(id)) throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
        seen.add(id);
        if (denied.has(id)) continue;
        const exam = parseExam(raw, course, binding.userId);
        if (!exam) throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
        parsed.push(exam);
      }
      await check();
      const finish = (partial: boolean) => ({
        kind: 'course-exams' as const, revision: binding.revision, fetchedAt: new Date(now()).toISOString(),
        courseId: course.id,
        exams: parsed.map((exam) => exam.item).sort((left, right) => left.id - right.id),
        partial: partial || parsed.some(exam => exam.invalidAttempts),
      });
      // A display role alone never grants the bound student's own attempts or
      // scores: a teacher or assistant view of the same course must not pass
      // as the student's results.
      // `partial` marks a role that could not be checked, not one that was refused.
      const withheld = (partial: boolean) => {
        for (const exam of parsed) {
          Object.assign(exam.item, { attempted: null, attempts: null, score: null, scoreStatus: 'unread', receipts: null });
        }
        return finish(partial);
      };
      // null: a school feed failed, so the role is unconfirmed rather than denied.
      const studentRole = async (refresh: boolean) => {
        try { return await isTronClassStudent(context, course.id, refresh); }
        catch (error) { rethrowSession(error); return null; }
      };
      if (context.deniedStudentRoles.has(course.id)) return withheld(false);
      // Scores are a bounded extra. A failed or skipped score read leaves that
      // exam as "unread"; it never hides the exam or invents a result.
      const fetchScore = source.fetchExamSubmissions;
      const wanted = parsed.filter((exam) => exam.item.attempted === true);
      // Attempt counts in the list are personal too: confirm the student role
      // from the course HTML before returning them or reading any score.
      // An incomplete course directory cannot rule out a conflicting role.
      const personal = wanted.length > 0 || parsed.some((exam) => exam.item.attempted !== null);
      if (personal) {
        if (errors.length > 0) return withheld(true);
        const role = await studentRole(false);
        if (role !== true) return withheld(role === null);
      }
      for (const exam of wanted) exam.item.receipts = null;
      const queue = fetchScore ? wanted.slice(0, MAX_EXAM_SCORE_READS) : [];
      let partial = wanted.length > queue.length;
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const exam = queue[cursor++];
          // Revalidate before every private score request, including later worker batches.
          await check();
          try {
            const result = await read(options => fetchScore!(binding.cookies, exam.item.id, options));
            const receipts = result.ok ? ownExamReceipts(result.value, exam.item.id, course.id, binding.userId) : null;
            exam.item.receipts = receipts;
            if (!result.ok || receipts === null) { partial = true; continue; }
            // A confirmed receipt never releases a withheld score.
            if (exam.readScore) {
              const score = ownExamScore(result.value, exam.item.id, course.id, binding.userId);
              if (score === undefined) partial = true;
              else if (score === null) exam.item.scoreStatus = 'unpublished';
              else { exam.item.score = score; exam.item.scoreStatus = 'available'; }
            }
          } catch (error) {
            rethrowSession(error);
            partial = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
      // Recheck the course role after the private reads: a role change while a
      // score request was pending never returns the earlier results.
      if (personal) {
        const role = await studentRole(true);
        if (role !== true) return withheld(role === null);
      }
      return finish(partial);
    }, signal, authorization, input.revision, input.coursePeriod);
  };
}

/** A display role alone never grants access to the bound student's personal results. */
async function isTronClassStudent(context: CourseReadContext, courseId: number, refreshRoles = false): Promise<boolean> {
  const { binding, source, read, check } = context;
  const fetchPage = source.fetchCoursePage;
  if (!fetchPage || context.deniedStudentRoles.has(courseId)) return false;
  if (refreshRoles) {
    const deniedStudentRoles = new Set<number>();
    let enrolled = false;
    for (const status of context.statuses) {
      await check();
      const courses = parseCourses(await read(options => source.fetchCourses(binding.cookies,
        { userId: binding.userId, status }, options)), deniedStudentRoles, false, binding.userId, undefined, context.origin);
      if (courses.some(course => course.id === courseId)) enrolled = true;
    }
    if (!enrolled || deniedStudentRoles.has(courseId)) return false;
  }
  await check();
  const page = await read(options => fetchPage(binding.cookies, courseId, options));
  if (!page.ok) return false;
  try { assertTronClassStudentEnrollment(page.value, courseId); return true; }
  catch { return false; }
}

/** Only the selected course's own published scalar scores leave the server. */
export function createTronClassCourseGradesReader(dependencies: TronClassReaderDependencies = {}) {
  const operation = createTronClassCourseOperation(dependencies);
  return (ownerKey: string, courseId: number, revision: string, signal?: AbortSignal, coursePeriod?: 'ended'): Promise<TronClassCourseGradesResult> =>
    operation(ownerKey, async context => {
      const { binding, source, courses, errors, read, check, now } = context;
      if (!courses.some(course => course.id === courseId)) {
        if (errors.length) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
        throw new NuniError(403, 'TRONCLASS_COURSE_NOT_FOUND');
      }
      const target = () => ({ source: 'tronclass' as const, schoolId: binding.schoolId,
        courseId, revision: binding.revision, fetchedAt: new Date(now()).toISOString() });
      const unavailable = (): TronClassCourseGradesResult => ({ ...target(),
        totalScore: { state: 'unavailable', score: null }, rawScore: { state: 'unavailable', score: null } });
      // A failed second feed leaves contradictory enrollment evidence unresolved.
      if (errors.length) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      if (!await isTronClassStudent(context, courseId)) return unavailable();
      const fetchSettings = source.fetchCourseScoreSettings;
      const fetchScore = source.fetchCourseSelfScore;
      if (!fetchSettings) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      const settings = async () => {
        await check();
        const response = await read(options => fetchSettings(binding.cookies, courseId, options));
        if (!response.ok) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
        return parseTronClassCourseGradePublication(response.value, courseId, binding.userId);
      };
      const before = await settings();
      if (before.totalScore !== 'published' && before.rawScore !== 'published') return { ...target(),
        totalScore: { state: before.totalScore, score: null }, rawScore: { state: before.rawScore, score: null } };
      if (!fetchScore) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      await check();
      const response = await read(options => fetchScore(binding.cookies, courseId, options));
      if (!response.ok) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
      const scores = parseTronClassOwnCourseScores(response.value, courseId, binding.userId);
      const after = await settings();
      // Recheck both raw course feeds and the fixed student HTML after the private
      // read. A role change or a withdrawn release never returns the earlier score.
      if (!await isTronClassStudent(context, courseId, true)) return unavailable();
      return { ...target(),
        totalScore: releasedCourseGrade(before.totalScore, after.totalScore, scores.totalScore),
        rawScore: releasedCourseGrade(before.rawScore, after.rawScore, scores.rawScore) };
    }, signal, undefined, revision, coursePeriod);
}

export type TronClassSnapshotReadOptions = {
  coursePeriod?: 'ended';
  courseId?: number;
  revision?: string;
  overviewContents?: boolean;
  requireCompleteCourses?: boolean;
  acceptCourseIndex?: (index: Pick<TronClassSnapshot, 'courses' | 'errors' | 'partial'>) => boolean;
  include?: {
    homework?: boolean;
    announcements?: boolean;
    materials?: boolean;
  };
};

/** When include is omitted, keep the existing sync shape: homework always, course contents only for a selected course. */
export function resolveSnapshotInclude(options: TronClassSnapshotReadOptions): {
  homework: boolean; announcements: boolean; materials: boolean;
} {
  if (options.include) {
    return {
      homework: options.include.homework === true,
      announcements: options.include.announcements === true,
      materials: options.include.materials === true,
    };
  }
  return {
    homework: true,
    announcements: options.courseId !== undefined,
    materials: options.courseId !== undefined,
  };
}

export function createTronClassIntegrationReader(dependencies: TronClassReaderDependencies = {}) {
  const operation = createTronClassCourseOperation(dependencies);
  return async (ownerKey: string, options: TronClassSnapshotReadOptions = {}, signal?: AbortSignal,
    authorization?: TronClassSnapshotAuthorization): Promise<TronClassSnapshot> => {
    if ((options.courseId !== undefined && positiveId(options.courseId) !== options.courseId) ||
      (options.coursePeriod && (!options.courseId || !options.revision || options.include || options.overviewContents || authorization))) {
      throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    }
    // Coursework still verifies current membership and refreshes its feeds.
    // Timetable enrichment belongs to the explicit course-index sync.
    return operation(ownerKey, async context => {
      const { binding, courses, errors: courseErrors, check, read, source, now, deadline, homeworkRetryMs } = context;
      context.keepPartialOnBudget();
      // Recheck automatic selection against the index used by this operation.
      const index = { courses, errors: courseErrors, partial: courseErrors.length > 0 };
      if ((options.requireCompleteCourses && courseErrors.some((error) => error.area === 'courses')) ||
        options.acceptCourseIndex?.(index) === false) {
        return {
          revision: binding.revision, fetchedAt: new Date(now()).toISOString(),
          homework: [], announcements: [], materials: [], ...index,
        };
      }
      const include = resolveSnapshotInclude(options);
      const errors: TronClassSyncError[] = [...courseErrors];
      if (options.courseId && !courses.some((course) => course.id === options.courseId)) {
        // An incomplete directory cannot prove that membership was revoked.
        if (courseErrors.length > 0) throw new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE');
        throw new NuniError(403, 'TRONCLASS_COURSE_NOT_FOUND');
      }
      const selected = options.courseId
        ? courses.filter((course) => course.id === options.courseId)
        : courses.filter((course) => classifyTronClassCourse(course, new Date(now())) === 'current');
      const homework: TronClassHomeworkItem[] = [];
      const overview = options.overviewContents === true && !options.courseId && !authorization && options.include === undefined;
      // A permission-scoped Agent overview reads only its requested categories.
      // Reuse the same bounded workers and deadline as the ordinary coursework
      // overview; no per-course request gets a fresh budget or broader grant.
      const allCourseContents = !options.courseId && (include.announcements || include.materials);
      const readManyContents = overview || allCourseContents;
      const contents: CourseContents = { announcements: [], materials: [], errors: [],
        ...(overview ? { otherActivities: [] } : {}) };
      if (overview && courseErrors.length > 0) delete contents.otherActivities;
      if (include.homework || readManyContents) {
        let cursor = 0;
        let stopped = false;
        let unreadFrom: number | null = null;
        let completed = 0;
        const unreadAreas: TronClassSyncError['area'][] = [
          ...(include.homework ? ['homework'] as const : []),
          ...(overview || include.announcements ? ['announcements'] as const : []),
          ...(overview || include.materials ? ['materials'] as const : []),
        ];
        const markUnreadFrom = (index: number) => {
          unreadFrom = unreadFrom === null ? index : Math.min(unreadFrom, index);
        };
        const noteUnread = (course: TronClassCourseSummary, areas: readonly TronClassSyncError['area'][]) => {
          for (const area of areas) {
            if (!errors.some(error => error.courseId === course.id && error.area === area))
              errors.push(courseError(course, area));
          }
        };
        const worker = async () => {
          try {
            while (!stopped && cursor < selected.length) {
              if (now() >= deadline) {
                stopped = true;
                markUnreadFrom(cursor);
                return;
              }
              const index = cursor++;
              const course = selected[index];
              let homeworkDone = false;
              try {
                if (include.homework) {
                  if (isTronClassNonCourseSpace(course)) {
                    homeworkDone = true;
                  } else {
                    const result = await readHomework(source, binding.cookies, course, check, read, homeworkRetryMs);
                    homework.push(...result.homework);
                    errors.push(...result.errors);
                    homeworkDone = true;
                  }
                }
                if (readManyContents) {
                  if (now() >= deadline) {
                    noteUnread(course, unreadAreas.filter(area => area !== 'homework'));
                    stopped = true;
                    markUnreadFrom(index + 1);
                    return;
                  }
                  const feed = await readContents(source, binding.cookies, course, check, read,
                    { announcements: overview || include.announcements, materials: overview || include.materials,
                      otherActivities: overview });
                  if (contents.otherActivities) {
                    if (!feed.otherActivities) {
                      delete contents.otherActivities;
                    } else {
                      const remaining = MAX_FEED_ITEMS - contents.otherActivities.length;
                      if (feed.otherActivities.length > remaining)
                        errors.push({ courseId: course.id, area: 'materials', message: '此課程的部分活動請進入課程查看。' });
                      contents.otherActivities.push(...feed.otherActivities.slice(0, remaining));
                    }
                  }
                  for (const area of ['announcements', 'materials'] as const) {
                    const remaining = MAX_FEED_ITEMS - contents[area].length;
                    if (feed[area].length > remaining)
                      errors.push({ courseId: course.id, area, message: '此課程的部分項目請進入課程查看。' });
                    if (area === 'announcements') contents.announcements.push(...feed.announcements.slice(0, remaining));
                    else contents.materials.push(...feed.materials.slice(0, remaining));
                  }
                  errors.push(...feed.errors);
                }
                completed += 1;
              } catch (error) {
                if (!(error instanceof NuniError && error.code === 'TRONCLASS_READ_TIMEOUT')) throw error;
                noteUnread(course, unreadAreas.filter(area => area !== 'homework' || !homeworkDone));
                stopped = true;
                markUnreadFrom(index + 1);
                return;
              }
            }
          } catch (error) { stopped = true; throw error; }
        };
        const siteRead = overview
          ? readSiteAnnouncements(context).catch((error: unknown) => {
            if (error instanceof NuniError && error.code === 'TRONCLASS_READ_TIMEOUT') {
              return { announcements: [] as TronClassSnapshot['announcements'],
                errors: [{ courseId: null, area: 'announcements' as const, message: '全校公告暫時無法讀取。' }] };
            }
            throw error;
          })
          : Promise.resolve(null);
        const [, site] = await Promise.all([
          Promise.all(Array.from({ length: Math.min(3, selected.length) }, worker)),
          siteRead,
        ]);
        if (unreadFrom !== null) {
          for (const course of selected.slice(unreadFrom)) noteUnread(course, unreadAreas);
          errors.push({
            courseId: null,
            area: include.homework ? 'homework' : unreadAreas[0] ?? 'courses',
            message: `已讀 ${completed}／共 ${selected.length} 門。`,
            kind: 'transient',
            courseScope: 'current',
          });
          delete contents.otherActivities;
        }
        if (site) {
          const remaining = MAX_FEED_ITEMS - contents.announcements.length;
          contents.announcements.push(...site.announcements.slice(0, remaining));
          errors.push(...site.errors);
          if (site.announcements.length > remaining)
            errors.push({ courseId: null, area: 'announcements', message: '部分全校公告請至玩課雲查看。' });
        }
      }
      const courseContents = (include.announcements || include.materials) && options.courseId
        ? await readContents(source, binding.cookies, selected[0], check, read, {
          announcements: include.announcements, materials: include.materials,
          // Explicit include belongs to permission-scoped/Agent reads. Do not
          // give those callers an extra category they did not authorize.
          otherActivities: options.include === undefined && authorization === undefined,
        }).catch((error: unknown): CourseContents => {
          if (!(error instanceof NuniError && error.code === 'TRONCLASS_READ_TIMEOUT')) throw error;
          const areas = [
            ...(include.announcements ? ['announcements'] as const : []),
            ...(include.materials ? ['materials'] as const : []),
          ];
          return {
            announcements: [],
            materials: [],
            errors: areas.map(area => courseError(selected[0], area)),
          };
        })
        : contents;
      errors.push(...courseContents.errors);
      return {
        revision: binding.revision, fetchedAt: new Date(now()).toISOString(), courses,
        homework: homework.sort((a, b) => a.courseId - b.courseId || a.id - b.id),
        announcements: courseContents.announcements, materials: courseContents.materials,
        ...(courseContents.otherActivities === undefined ? {} : { otherActivities: courseContents.otherActivities }),
        errors, partial: errors.length > 0,
      };
    }, signal, authorization, options.revision, options.coursePeriod);
  };
}
