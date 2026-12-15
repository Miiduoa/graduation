import { classifyTronClassCourse } from '@campus/shared/src/tronClassCourseScope';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import { isSchoolLmsReadonlyEnabled } from './schoolLmsReadonly';
import { isTronClassSourceVisible as sourceRowVisible } from './tronClassSourceVisibility';
import { LMS_CONNECTING_CODE } from '../schoolLoginTimeouts';
import type { CallableRequest } from './groupInviteHandlers';
import { HttpsError } from './httpsError';
import {
  requireAcademicAccount,
  schoolSessionCookies,
  schoolSessionExpiry,
  type AcademicFirestore,
  type AcademicTransaction,
  type SchoolDataSnapshot,
} from './academicRecordsHandlers';
import { decodeLmsSubmissions, encodeLmsSnapshot } from '../tronClassLmsSnapshot';
import { LMS_SNAPSHOT_VERSION } from '../tronClassLmsTypes';
import type { LmsHomeworkPage, LmsReadResult, LmsReadonlySource } from './tronClassLmsSource';
import type {
  LmsAnnouncementItem,
  LmsCourseError,
  LmsCourseSummary,
  LmsHomeworkItem,
  LmsMaterialFile,
  LmsMaterialItem,
  LmsReadonlySnapshot,
} from '../tronClassLmsTypes';
import {
  HOMEWORK_MAX_PAGES,
  HOMEWORK_PAGE_SIZE,
  LMS_CACHE_COLLECTION,
  LMS_COURSE_CONCURRENCY,
  LMS_SNAPSHOT_TTL_MS,
  cacheStillFresh,
  classifySchoolReadError,
  schoolHttpStatus,
  formatHomeworkDeadlineTaipei,
  homeworkDescriptionText,
  homeworkPageAdvance,
  isAnnouncementActivityType,
  isMaterialActivityType,
  materialDescriptionText,
  isUploadDownloadable,
  tronClassActivityHref,
  tronClassCourseHref,
  tronClassUploadHref,
} from '@campus/shared/src/puLmsReadonly';

export type {
  LmsAnnouncementItem,
  LmsCourseError,
  LmsCourseSummary,
  LmsHomeworkItem,
  LmsMaterialFile,
  LmsMaterialItem,
  LmsReadonlySnapshot,
};

function reconnect(): never {
  throw new HttpsError('failed-precondition', 'WOW Class 尚未連線或登入已到期，請重新連線學校帳號。');
}

function schoolFeedAuthStatus(error: unknown): number | null {
  // A typed school-session rejection is not a per-feed 401.
  if (classifySchoolReadError(error) === 'session') return null;
  const status = schoolHttpStatus(error);
  return status === 401 ? 401 : null;
}

// Distinguish a school's explicit rejection from a local relink or membership
// check; only the former may invalidate the exact rejected session.
class RejectedTronClassSession extends HttpsError {
  constructor() {
    super('failed-precondition', 'WOW Class 尚未連線或登入已到期，請重新連線學校帳號。');
  }
}

function isSchoolSessionRevoked(error: unknown): boolean {
  return error instanceof RejectedTronClassSession || classifySchoolReadError(error) === 'session';
}

function connecting(): never {
  throw new HttpsError('unavailable', '正在連線玩課雲，請稍候再讀取作業。', {
    code: LMS_CONNECTING_CODE,
  });
}

function shortText(value: unknown, maximum = 300): string {
  return typeof value === 'string' ? value.trim().slice(0, maximum) : '';
}

function yearCode(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 80 && value <= 200) return String(value);
  return shortText(value, 20);
}

function positiveId(value: unknown): number | null {
  const id = typeof value === 'number' ? value
    : typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isoTime(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function documentVersion(snapshot: SchoolDataSnapshot): string | undefined {
  const time = snapshot.updateTime;
  return time && `${time.seconds}:${time.nanoseconds}`;
}

type CourseRow = {
  id: number;
  name: string;
  code?: string;
  semester?: string | null;
  semesterCode?: string;
  startDate?: string;
  endDate?: string;
  academicYear?: string;
  courseType?: number;
  status?: string;
  credit?: number;
};

function belongsToCourse(row: Record<string, unknown>, course: CourseRow | null): boolean {
  return course === null || row.course_id === undefined || positiveId(row.course_id) === course.id;
}

// A hidden entry in either activities feed must not be revived by a visible
// duplicate from the other feed with the same activity ID.
function visibleSourceRows(rows: unknown[], allRows: unknown[] = rows): unknown[] {
  const denied = new Set<number>();
  for (const raw of allRows) {
    const id = positiveId(record(raw).id);
    if (id && !sourceRowVisible(raw)) denied.add(id);
  }
  return rows.filter((raw) => sourceRowVisible(raw) && !denied.has(positiveId(record(raw).id) ?? 0));
}

function publicCourses(input: unknown): CourseRow[] {
  if (!Array.isArray(input) || input.length > 1000) {
    throw new HttpsError('unavailable', 'WOW Class 課程資料不完整，請稍後重試。');
  }
  const seen = new Set<number>();
  const courses: CourseRow[] = [];
  for (const item of input) {
    const row = record(item);
    const id = positiveId(row.id);
    const name = shortText(row.name);
    if (!id || !name || seen.has(id)) {
      throw new HttpsError('unavailable', 'WOW Class 課程資料不完整，請稍後重試。');
    }
    seen.add(id);
    const semester = row.semester && typeof row.semester === 'object' && !Array.isArray(row.semester)
      ? row.semester as Record<string, unknown> : {};
    const academicYear = row.academic_year && typeof row.academic_year === 'object' && !Array.isArray(row.academic_year)
      ? row.academic_year as Record<string, unknown> : {};
    const semesterText = shortText(row.semester) || shortText(semester.name) || shortText(semester.code) || null;
    const semesterCode = shortText(semester.code, 40);
    const courseType = typeof row.course_type === 'number' && Number.isSafeInteger(row.course_type)
      ? row.course_type : undefined;
    const credit = readCourseCredit(row.credit);
    courses.push({
      id, name,
      ...(shortText(row.course_code, 100) ? { code: shortText(row.course_code, 100) } : {}),
      ...(semesterText ? { semester: semesterText } : {}),
      ...(semesterCode ? { semesterCode } : {}),
      ...(shortText(row.start_date, 40) ? { startDate: shortText(row.start_date, 40) } : {}),
      ...(shortText(row.end_date, 40) ? { endDate: shortText(row.end_date, 40) } : {}),
      ...(yearCode(academicYear.code) || yearCode(row.academic_year)
        ? { academicYear: yearCode(academicYear.code) || yearCode(row.academic_year) }
        : {}),
      ...(courseType === undefined ? {} : { courseType }),
      ...(credit === null ? {} : { credit }),
      ...(shortText(row.status, 40) ? { status: shortText(row.status, 40) } : {}),
    });
  }
  return courses;
}

function uploadsOf(activity: Record<string, unknown>): Record<string, unknown>[] {
  if (Array.isArray(activity.uploads)) return activity.uploads.filter((item) => sourceRowVisible(item)) as Record<string, unknown>[];
  if (Array.isArray(activity.attachments)) return activity.attachments.filter((item) => sourceRowVisible(item)) as Record<string, unknown>[];
  return [];
}

function parseHomework(
  raw: unknown,
  course: CourseRow,
): LmsHomeworkItem | null {
  const row = record(raw);
  const id = positiveId(row.id);
  const title = shortText(row.title || row.name);
  if (!id || !title || !belongsToCourse(row, course) || !sourceRowVisible(row)) return null;
  const data = record(row.data);
  const deadline = isoTime(row.deadline) || isoTime(row.end_time);
  return {
    id,
    courseId: course.id,
    courseName: course.name,
    title,
    deadline,
    deadlineLabel: formatHomeworkDeadlineTaipei(deadline),
    submitted: typeof row.submitted === 'boolean' ? row.submitted : null,
    description: homeworkDescriptionText(data.description ?? row.description),
    href: tronClassActivityHref(course.id, id),
  };
}

function parseAnnouncement(
  raw: unknown,
  source: LmsAnnouncementItem['source'],
  course: CourseRow | null,
): LmsAnnouncementItem | null {
  const row = record(raw);
  const numericId = positiveId(row.id);
  const title = shortText(row.title || row.name);
  if (!numericId || !title || !belongsToCourse(row, course) || !sourceRowVisible(row)) return null;
  const content = homeworkDescriptionText(row.content ?? record(row.data).description ?? row.description);
  const publishedAt = isoTime(row.created_at) || isoTime(row.publish_time) || isoTime(record(row.data).publish_time);
  const href = course
    ? (source === 'activity' ? tronClassActivityHref(course.id, numericId) : tronClassCourseHref(course.id))
    : `${tronClassCourseHref(1).replace(/\/course\/1\/content$/, '/')}`;
  return {
    id: `${source}:${course?.id ?? 'site'}:${numericId}`,
    courseId: course?.id ?? null,
    courseName: course?.name ?? null,
    title,
    content,
    publishedAt,
    href: course ? href : 'https://tronclass.pu.edu.tw/',
    source,
  };
}

function parseMaterial(raw: unknown, course: CourseRow): LmsMaterialItem | null {
  const row = record(raw);
  const id = positiveId(row.id);
  const title = shortText(row.title || row.name);
  const type = shortText(row.type, 40) || 'material';
  if (!id || !title || !isMaterialActivityType(type) || !belongsToCourse(row, course) || !sourceRowVisible(row)) return null;
  const files: LmsMaterialFile[] = [];
  for (const upload of uploadsOf(row).slice(0, 30)) {
    const name = shortText(upload.name || upload.filename, 200);
    const key = shortText(upload.key || upload.file_key || upload.upload_id, 200);
    if (!name) continue;
    const allowDownload = isUploadDownloadable(upload);
    files.push({
      name,
      allowDownload,
      downloadHref: allowDownload && key ? tronClassUploadHref(key) : null,
    });
  }
  const content = materialDescriptionText(record(row.data).description ?? row.description);
  return {
    id,
    courseId: course.id,
    courseName: course.name,
    title,
    type,
    ...(content ? { content } : {}),
    href: tronClassActivityHref(course.id, id),
    files,
  };
}

async function mapPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  let sessionError: { error: unknown } | undefined;
  async function run() {
    while (next < items.length) {
      if (failure || sessionError) return;
      const index = next;
      next += 1;
      try {
        results[index] = await worker(items[index]);
      } catch (error) {
        // A single course feed 401 is a per-course miss, not proof the linked
        // session is dead. Stop only on local/transport failures that cannot
        // produce a partial snapshot.
        if (error instanceof RejectedTronClassSession || classifySchoolReadError(error) === 'session') {
          sessionError ??= { error };
        } else {
          failure ??= { error };
        }
        return;
      }
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, () => run());
  await Promise.all(workers);
  if (sessionError) throw sessionError.error;
  if (failure) throw failure.error;
  return results;
}

const HOMEWORK_RETRY_MS = 500;

function isTransientHomeworkStatus(status: number | null): boolean {
  return status === 429 || (status !== null && status >= 500);
}

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readHomeworkPage(
  source: LmsReadonlySource,
  cookies: Record<string, string>,
  course: CourseRow,
  page: number,
): Promise<LmsReadResult<LmsHomeworkPage> | { sessionStatus: number }> {
  try {
    return await source.fetchHomeworkPage(cookies, course.id, page, HOMEWORK_PAGE_SIZE);
  } catch (error) {
    const status = schoolFeedAuthStatus(error);
    if (status !== null) return { sessionStatus: status };
    throw error;
  }
}

async function readPagedHomework(
  source: LmsReadonlySource,
  cookies: Record<string, string>,
  course: CourseRow,
  retryMs: number,
): Promise<{ items: LmsHomeworkItem[]; error: LmsCourseError | null }> {
  const seen = new Set<number>();
  const items: LmsHomeworkItem[] = [];
  const sourceIds = new Set<number>();
  const deniedIds = new Set<number>();
  let total: number | null = null;
  for (let page = 1; page <= HOMEWORK_MAX_PAGES; page += 1) {
    let result = await readHomeworkPage(source, cookies, course, page);
    if ('sessionStatus' in result) {
      return { items: [], error: { courseId: course.id, courseName: course.name, area: 'homework', status: result.sessionStatus } };
    }
    if (!result.ok && isTransientHomeworkStatus(result.status)) {
      await wait(retryMs);
      result = await readHomeworkPage(source, cookies, course, page);
      if ('sessionStatus' in result) {
        return { items: [], error: { courseId: course.id, courseName: course.name, area: 'homework', status: result.sessionStatus } };
      }
    }
    if (!result.ok) {
      if (result.status === 403 || result.status === 404 || result.status === 410) {
        return { items: [], error: null };
      }
      requireAuthorizedSchoolRead(result.status);
      return { items: [], error: { courseId: course.id, courseName: course.name, area: 'homework', status: result.status } };
    }
    const rows = result.value.homework_activities;
    total = result.value.total;
    const parsed: LmsHomeworkItem[] = [];
    for (const row of rows) {
      const sourceId = positiveId(record(row).id);
      if (sourceId) {
        sourceIds.add(sourceId);
        // A hidden duplicate on any page overrides earlier or later visible rows.
        if (!sourceRowVisible(row)) deniedIds.add(sourceId);
      }
      const item = parseHomework(row, course);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      parsed.push(item);
    }
    items.push(...parsed);
    // Count distinct source IDs, including hidden, out-of-course and undisplayable rows.
    // Repeated pages must not make an incomplete result look complete.
    const advance = homeworkPageAdvance({
      page,
      pageSize: HOMEWORK_PAGE_SIZE,
      pageLength: rows.length,
      accumulated: sourceIds.size,
      total,
    });
    if (advance === 'complete') return { items: items.filter(item => !deniedIds.has(item.id)), error: null };
    if (advance === 'incomplete') {
      return { items: [], error: { courseId: course.id, courseName: course.name, area: 'homework', status: null } };
    }
  }
  return { items: [], error: { courseId: course.id, courseName: course.name, area: 'homework', status: null } };
}

type CourseContents = {
  announcements: LmsAnnouncementItem[];
  materials: LmsMaterialItem[];
  errors: LmsCourseError[];
};

type CachedCourseContents = CourseContents & {
  fetchedAt: string;
  expiresAt: string;
};

// Partial source failures must not stay cached for the full 10-minute window.
// A short backoff avoids repeatedly hitting an unavailable school endpoint.
const PARTIAL_COURSE_RETRY_MS = 60_000;
const LMS_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Earlier projections omitted source visibility flags, so their contents
// cannot be revalidated in place after applying the current visibility policy.
// Version 3 also excludes homework hidden by a duplicate on another page.
// Version 4 excludes notices hidden by a duplicate within the dedicated feed.
const LMS_CACHE_PROJECTION_VERSION = 4;

function validCourseErrors(value: unknown): value is LmsCourseError[] {
  return Array.isArray(value) && value.every(error => {
    const row = record(error);
    return typeof row.courseId === 'number' && positiveId(row.courseId) === row.courseId &&
      typeof row.courseName === 'string' && row.courseName.length > 0 && row.courseName.length <= 300 &&
      ['homework', 'materials', 'announcements'].includes(String(row.area)) &&
      (row.status === null || (typeof row.status === 'number' && Number.isInteger(row.status) && row.status >= 100 && row.status <= 599));
  });
}

function baseSnapshotRetryMs(
  courseErrors: LmsCourseError[],
  upcomingCoursesError: LmsReadonlySnapshot['upcomingCoursesError'],
): number {
  // Missing homework pages or an unreadable upcoming course list must not
  // hide newly recovered assignments for the full ten-minute cache window.
  return courseErrors.some((item) => item.area === 'homework') || upcomingCoursesError != null
    ? PARTIAL_COURSE_RETRY_MS : LMS_SNAPSHOT_TTL_MS;
}

async function loadCourseContents(
  source: LmsReadonlySource,
  cookies: Record<string, string>,
  course: CourseRow,
): Promise<CourseContents> {
  const errors: LmsCourseError[] = [];
  const [activitiesRead, coursewareRead, announcementRead] = await Promise.allSettled([
    source.fetchActivities(cookies, course.id, ''),
    // TronClass can keep courseware in a separately filtered activity feed.
    // Read both rather than mistaking the unfiltered feed for a complete list.
    source.fetchActivities(cookies, course.id, 'type=courseware_activity').catch((error) => {
      if (isSchoolSessionRevoked(error)) throw error;
      return { ok: false as const, status: schoolHttpStatus(error) };
    }),
    source.fetchCourseAnnouncements(cookies, course.id),
  ]);

  // A sibling feed 401 is recorded as a per-course error. Do not escalate it
  // into a whole-session rejection that would drop last-good cache.
  const unwrapFeed = <T>(
    read: PromiseSettledResult<LmsReadResult<T>>,
  ): LmsReadResult<T> => {
    if (read.status === 'fulfilled') return read.value;
    const status = schoolFeedAuthStatus(read.reason);
    if (status !== null) return { ok: false, status };
    throw read.reason;
  };
  const activitiesResult = unwrapFeed(activitiesRead);
  const coursewareResult = unwrapFeed(coursewareRead);
  const announcementResult = unwrapFeed(announcementRead);

  const materials: LmsMaterialItem[] = [];
  const activityAnnouncements: LmsAnnouncementItem[] = [];
  const seenMaterials = new Set<number>();
  // A courseware item may appear in both feeds; keep its first occurrence so
  // the UI never duplicates the same assignment material.
  const allActivities = [
    ...(activitiesResult.ok ? activitiesResult.value : []),
    ...(coursewareResult.ok ? coursewareResult.value : []),
  ];
  const generalActivities = visibleSourceRows(
    activitiesResult.ok ? activitiesResult.value : [], allActivities,
  );
  // Only materials come from the filtered feed. A hidden duplicate in either
  // feed suppresses the activity across both feeds.
  const materialActivities = visibleSourceRows(allActivities);
  for (const raw of materialActivities) {
    const material = parseMaterial(raw, course);
    if (material && !seenMaterials.has(material.id)) {
      seenMaterials.add(material.id);
      materials.push(material);
    }
  }
  for (const raw of generalActivities) {
    if (isAnnouncementActivityType(record(raw).type)) {
      const item = parseAnnouncement(raw, 'activity', course);
      if (item) activityAnnouncements.push(item);
    }
  }
  if (!activitiesResult.ok) {
    errors.push({ courseId: course.id, courseName: course.name, area: 'materials', status: activitiesResult.status });
  }
  // A missing optional filtered endpoint (404) is tolerated. Other failures
  // remain visible as incomplete sync even if general courseware was readable.
  if (!coursewareResult.ok && coursewareResult.status !== 404) {
    errors.push({ courseId: course.id, courseName: course.name, area: 'materials', status: coursewareResult.status });
  }

  let announcements: LmsAnnouncementItem[] = [];
  if (announcementResult.ok) {
    // A hidden duplicate in the dedicated notice feed overrides a visible
    // copy regardless of order. Activity IDs are a separate source namespace.
    announcements = visibleSourceRows(announcementResult.value)
      .map((item) => parseAnnouncement(item, 'course', course))
      .filter((item): item is LmsAnnouncementItem => Boolean(item));
    // The general activities feed can carry announcements absent from the dedicated
    // endpoint, even when that endpoint succeeds. Preserve both without duplicating
    // identical course/activity records. Do not merge differing content by title alone.
    const key = (item: LmsAnnouncementItem) =>
      JSON.stringify([item.courseId, item.id.split(':').pop(), item.title, item.content]);
    const seen = new Set(announcements.map(key));
    for (const item of activityAnnouncements) {
      const signature = key(item);
      if (seen.has(signature)) continue;
      seen.add(signature);
      announcements.push(item);
    }
    // The dedicated feed alone cannot prove completeness: the general
    // activities feed may contain additional course notices. Keep the
    // available notices but surface the failed source as incomplete.
    if (!activitiesResult.ok) {
      errors.push({
        courseId: course.id, courseName: course.name, area: 'announcements', status: activitiesResult.status,
      });
    }
  } else if (activitiesResult.ok) {
    announcements = activityAnnouncements;
    if (announcementResult.status !== 404) {
      errors.push({
        courseId: course.id, courseName: course.name, area: 'announcements', status: announcementResult.status,
      });
    }
  } else {
    errors.push({
      courseId: course.id, courseName: course.name, area: 'announcements', status: announcementResult.status,
    });
  }

  return { announcements, materials, errors };
}

function readCachedExtras(
  value: unknown, nowMs: number, allowedCourseIds: Set<number>, retryExpired = false,
): {
  extras: Record<string, CachedCourseContents>;
  pruned: boolean;
} {
  const extras: Record<string, CachedCourseContents> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { extras, pruned: Boolean(value) };
  }
  let pruned = false;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const courseId = positiveId(key);
    const row = record(item);
    // A cached per-feed 401 is pruned below so it cannot mask a recovered
    // source. It is not evidence that the whole linked session is dead.
    const fetchedAtMs = typeof row.fetchedAt === 'string' ? Date.parse(row.fetchedAt) : Number.NaN;
    const expiresAtMs = typeof row.expiresAt === 'string' ? Date.parse(row.expiresAt) : Number.NaN;
    // Clamp older cached partial results too, so a previously stored 503 does
    // not hide newly recovered school content for the full snapshot TTL.
    const retryMs = Array.isArray(row.errors) && row.errors.length > 0
      ? PARTIAL_COURSE_RETRY_MS : LMS_SNAPSHOT_TTL_MS;
    const effectiveExpiresAtMs = Math.min(expiresAtMs, fetchedAtMs + retryMs);
    if (!courseId || !allowedCourseIds.has(courseId) ||
      !Number.isFinite(fetchedAtMs) || fetchedAtMs > nowMs || !Number.isFinite(effectiveExpiresAtMs) ||
      effectiveExpiresAtMs <= nowMs ||
      (retryExpired && Array.isArray(row.errors) && row.errors.length > 0) ||
      !Array.isArray(row.announcements) || !Array.isArray(row.materials) || !validCourseErrors(row.errors) ||
      // The outer extras key does not prove the nested rows still belong to
      // this course. Reject the entire entry, then refetch the requested course.
      row.announcements.some(item => record(item).courseId !== courseId) ||
      row.materials.some(item => record(item).courseId !== courseId) ||
      // A legacy cache may contain an auth-rejected per-feed response. Treat
      // it as stale rather than letting its partial contents mask expired login.
      row.errors.some(error => error.courseId !== courseId || error.status === 401)) {
      pruned = true;
      continue;
    }
    extras[String(courseId)] = {
      fetchedAt: row.fetchedAt as string,
      expiresAt: new Date(effectiveExpiresAtMs).toISOString(),
      announcements: row.announcements as LmsAnnouncementItem[],
      materials: row.materials as LmsMaterialItem[],
      errors: row.errors as LmsCourseError[],
    };
  }
  return { extras, pruned };
}

function publicSnapshot(
  value: unknown, uid: string, nowMs: number, allowStale = false,
): LmsReadonlySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const cache = record(row.cache);
  // An old or partial cache document must not make the course page fail with a
  // server error. Treat it as a miss so the live session can fetch fresh data.
  if (row.schemaVersion !== LMS_SNAPSHOT_VERSION || row.success !== true || row.ownerUid !== uid ||
    row.schoolId !== 'pu' || row.source !== 'pu-tronclass' ||
    typeof row.fetchedAt !== 'string' || !Number.isFinite(Date.parse(row.fetchedAt)) ||
    typeof cache.hit !== 'boolean' ||
    typeof cache.expiresAt !== 'string' || (!allowStale && !cacheStillFresh(cache.expiresAt, nowMs)) ||
    !Array.isArray(row.courses) || !Array.isArray(row.contentsLoadedFor) ||
    !Array.isArray(row.homework) || !Array.isArray(row.announcements) || !Array.isArray(row.materials) ||
    !validCourseErrors(row.courseErrors)) return null;
  // A cached 401 on one feed is not proof the whole linked session is dead.
  // Fresh hits still skip those rows below; stale fallback keeps the rest.
  // Decode the compatibility projection before authorizing every homework row
  // and calculating partial-feed TTLs. Unconfirmed submissions are rows too;
  // their synthetic legacy warnings are not source failures.
  let decoded: ReturnType<typeof decodeLmsSubmissions>;
  try {
    decoded = decodeLmsSubmissions(row);
  } catch {
    return null;
  }
  // A matching session version is not proof that every row in an older
  // snapshot belongs to one of the courses in that snapshot. Never display
  // cached homework or course errors for a foreign course.
  const courseIds = new Set<number>();
  const courses: LmsCourseSummary[] = [];
  for (const item of row.courses) {
    const course = record(item);
    const id = positiveId(course.id);
    const name = shortText(course.name);
    // Course identity authorizes the cached rows and extras. Reverify the whole
    // snapshot when any row is malformed or duplicated; never sanitize it into
    // an apparently valid cache hit or use it as fallback after a failed fetch.
    if (!id || !name || courseIds.has(id)) return null;
    courseIds.add(id);
    courses.push({ id, name });
  }
  if (decoded.homework.some(item => !courseIds.has(item.courseId)) ||
    row.contentsLoadedFor.some(id => !courseIds.has(positiveId(id) ?? 0)) ||
    // Older snapshots could persist a source-level 401 as a partial success.
    // A matching session version must not turn rejected authentication into a cache hit.
    (decoded.courseErrors as LmsCourseError[]).some(error => !courseIds.has(error.courseId)
      || (!allowStale && error.status === 401))) return null;
  // Legacy partial snapshots can still have an outer ten-minute TTL. Clamp
  // them by fetchedAt as well, without trusting the stored expiry alone.
  const fetchedAtMs = Date.parse(row.fetchedAt as string);
  const storedExpiresAtMs = Date.parse(cache.expiresAt);
  if (!Number.isFinite(fetchedAtMs) || !Number.isFinite(storedExpiresAtMs)) return null;
  const effectiveExpiresAtMs = Math.min(storedExpiresAtMs, fetchedAtMs + baseSnapshotRetryMs(
    decoded.courseErrors as LmsCourseError[],
    row.upcomingCoursesError as LmsReadonlySnapshot['upcomingCoursesError'],
  ));
  if (fetchedAtMs > nowMs || (!allowStale && effectiveExpiresAtMs <= nowMs)) return null;
  if (allowStale && nowMs - fetchedAtMs > LMS_STALE_MAX_AGE_MS) return null;
  // Return the same freshness boundary used by the server, so another client
  // cannot mistake a legacy partial snapshot for a full-length fresh result.
  return { ...row, courses, ...decoded, cache: { ...cache, expiresAt: new Date(effectiveExpiresAtMs).toISOString() } } as LmsReadonlySnapshot;
}

// A 401 can be returned as a per-feed failure rather than a thrown session error.
// Record it on that course; never escalate it into a whole-session rejection.
function requireAuthorizedSchoolRead(_status: number | null): void {}

function homeworkOnlySnapshot(snapshot: LmsReadonlySnapshot): LmsReadonlySnapshot {
  return {
    ...snapshot,
    announcements: [],
    materials: [],
    contentsLoadedFor: [],
    courseErrors: snapshot.courseErrors.filter((item) => item.area === 'homework'),
    siteAnnouncementError: null,
  };
}

function mergeExtras(
  snapshot: LmsReadonlySnapshot,
  extras: Record<string, CachedCourseContents>,
): LmsReadonlySnapshot {
  const homeworkErrors = snapshot.courseErrors.filter((item) => item.area === 'homework');
  const loaded = Object.keys(extras).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
  // The response contains both base and course feeds. Advertise the earliest
  // expiry so clients never treat incomplete or older extras as fresh for the
  // full homework TTL. Keep the stored homework-only snapshot independent.
  const expiresAt = new Date(Math.min(Date.parse(snapshot.cache.expiresAt),
    ...loaded.map(id => Date.parse(extras[String(id)].expiresAt)))).toISOString();
  return {
    ...snapshot,
    cache: { ...snapshot.cache, expiresAt },
    announcements: loaded.flatMap((id) => extras[String(id)]?.announcements ?? []),
    materials: loaded.flatMap((id) => extras[String(id)]?.materials ?? []),
    courseErrors: [...homeworkErrors, ...loaded.flatMap((id) => extras[String(id)]?.errors ?? [])],
    contentsLoadedFor: loaded,
  };
}

function parseRequest(data: unknown): { refresh: boolean; courseId: number | null } {
  const body = data === undefined ? {} : data;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpsError('invalid-argument', '請使用有效的讀取參數。');
  }
  const row = body as Record<string, unknown>;
  const refresh = row.refresh === true;
  if (row.refresh !== undefined && row.refresh !== true && row.refresh !== false) {
    throw new HttpsError('invalid-argument', '請使用有效的讀取參數。');
  }
  let courseId: number | null = null;
  if (row.courseId !== undefined) {
    if (typeof row.courseId !== 'number' || !positiveId(row.courseId)) {
      throw new HttpsError('invalid-argument', '請使用有效的讀取參數。');
    }
    courseId = positiveId(row.courseId);
  }
  if (Object.keys(row).some((key) => key !== 'refresh' && key !== 'courseId')) {
    throw new HttpsError('invalid-argument', '請使用有效的讀取參數。');
  }
  return { refresh, courseId };
}

export function createTronClassLmsHandler({
  db,
  source,
  now = Date.now,
  homeworkRetryMs = HOMEWORK_RETRY_MS,
}: {
  db: AcademicFirestore;
  source: LmsReadonlySource;
  now?: () => number;
  homeworkRetryMs?: number;
}) {
  return async (request: CallableRequest) => {
    if (!isSchoolLmsReadonlyEnabled()) {
      throw new HttpsError('not-found', '玩課雲唯讀功能未啟用。');
    }
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', '請先登入校園帳號。');
    if (request.auth?.token?.schoolId !== 'pu') {
      throw new HttpsError('permission-denied', '此帳號尚未連結靜宜大學。');
    }
    const { refresh, courseId } = parseRequest(request.data);

    try {
      await requireAcademicAccount(db, uid);
      const currentPortal = db.collection('_puSessions').where('ownerUid', '==', uid)
        .orderBy('expiresAt', 'desc').limit(1);
      const sessions = await currentPortal.get();
      const portalSnapshot = sessions.docs[0];
      const portal = portalSnapshot?.data();
      if (portal?.ownerUid !== uid || !(schoolSessionExpiry(portal.expiresAt) > now())) reconnect();
      const linkedId = portal.tronClassSessionId;
      const lmsStillConnecting = schoolSessionExpiry(portal.lmsConnectingUntil) > now();
      if (typeof linkedId !== 'string' || !/^[a-f0-9]{32}$/.test(linkedId)) {
        if (lmsStillConnecting) connecting();
        reconnect();
      }
      const sessionRef = db.doc(`_puTronClassSessions/${linkedId}`);
      const sessionSnapshot = await sessionRef.get();
      const sessionVersion = documentVersion(sessionSnapshot);
      const session = sessionSnapshot.data();
      const cookies = schoolSessionCookies(session?.cookies);
      if (!sessionSnapshot.exists || session?.ownerUid !== uid || !cookies ||
        !(schoolSessionExpiry(session.expiresAt) > now())) {
        if (lmsStillConnecting) connecting();
        reconnect();
      }

      // Cache hits must be revalidated too. The linked LMS session may change
      // while Firestore is returning a cached snapshot, without any school call.
      const verifyLinkedSession = async (tx?: AcademicTransaction) => {
        const [portals, latestSession] = await Promise.all([
          tx ? tx.get(currentPortal) : currentPortal.get(),
          tx ? tx.get(sessionRef) : sessionRef.get(),
          requireAcademicAccount(db, uid, tx),
        ]);
        const latestPortal = portals.docs[0];
        const latestCookies = schoolSessionCookies(latestSession.data()?.cookies);
        if (!latestPortal?.exists || latestPortal.ref.path !== portalSnapshot.ref.path ||
          latestPortal.data()?.ownerUid !== uid ||
          latestPortal.data()?.tronClassSessionId !== linkedId ||
          !(schoolSessionExpiry(latestPortal.data()?.expiresAt) > now()) ||
          !latestSession.exists || latestSession.data()?.ownerUid !== uid ||
          documentVersion(latestSession) !== sessionVersion ||
          !(schoolSessionExpiry(latestSession.data()?.expiresAt) > now()) ||
          !latestCookies || latestSession.data()?.userId !== session.userId ||
          Object.keys(latestCookies).length !== Object.keys(cookies).length ||
          Object.entries(cookies).some(([name, value]) => latestCookies[name] !== value)) reconnect();
        return Math.min(schoolSessionExpiry(latestPortal.data()?.expiresAt),
          schoolSessionExpiry(latestSession.data()?.expiresAt));
      };

      // Client freshness cannot outlive either of the verified school sessions.
      // Keep the stored source TTL independent so a portal extension can reuse it.
      const encodeSessionBoundSnapshot = (snapshot: LmsReadonlySnapshot, sessionExpiresAt: number) =>
        encodeLmsSnapshot({
          ...snapshot,
          cache: { ...snapshot.cache, expiresAt: new Date(Math.min(
            Date.parse(snapshot.cache.expiresAt), sessionExpiresAt,
          )).toISOString() },
        });

      // Per-feed HTTP 401 stays on that feed. A typed school-session rejection
      // expires this linked document so other devices cannot keep reading it.
      const readSchool = async <T>(operation: () => Promise<T>): Promise<T> => {
        try {
          return await operation();
        } catch (error) {
          if (!isSchoolSessionRevoked(error)) throw error;
          if (sessionVersion && db.runTransaction) {
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                await db.runTransaction(async (tx) => {
                  await verifyLinkedSession(tx);
                  tx.set(sessionRef, { expiresAt: new Date(now()) }, { merge: true });
                });
                break;
              } catch (transactionError) {
                const code = record(transactionError).code;
                if (transactionError instanceof HttpsError ||
                  ![4, 10, 14, 'deadline-exceeded', 'aborted', 'unavailable'].includes(code as string | number)) break;
              }
            }
          }
          throw error instanceof RejectedTronClassSession ? error : new RejectedTronClassSession();
        }
      };

      const cacheRef = db.doc(`${LMS_CACHE_COLLECTION}/${uid}`);
      let extras: Record<string, CachedCourseContents> = {};
      let cachedHomework: LmsReadonlySnapshot | null = null;
      let shouldPruneExtras = false;
      // Keep partial results separate, in the same owner-cleaned cache collection.
      const retryRef = db.doc(`${LMS_CACHE_COLLECTION}/${uid}__retry`);
      const [cached, retry] = await Promise.all([cacheRef.get(), retryRef.get()]);
      // A relink can leave the original portal document intact.
      let sessionExpiresAt = await verifyLinkedSession();
      const retryData = retry.data();
      const cacheVersion = documentVersion(cached);
      const retryMatches = cached.exists && cached.data()?.ownerUid === uid && cacheVersion &&
        retryData?.baseCacheVersion === cacheVersion &&
        retryData?.ownerUid === uid && retryData?.sessionId === linkedId &&
        retryData?.sessionVersion === sessionVersion &&
        retryData?.projectionVersion === LMS_CACHE_PROJECTION_VERSION;
      const useRetry = !refresh && retryMatches && cacheStillFresh(retryData?.expiresAt, now());
      const retrySnapshot = record(retryData?.snapshot);
      // A partial refresh is newer evidence than the preserved complete cache.
      // Once its backoff expires, retry the base feeds instead of silently
      // resurrecting older homework or course membership for the full TTL.
      const retryBaseFailed = retryMatches && !useRetry && (
        retrySnapshot.upcomingCoursesError != null ||
        (Array.isArray(retrySnapshot.courseErrors) &&
          retrySnapshot.courseErrors.some(error => record(error).area === 'homework'))
      );
      // If only course content failed, the retry still holds the newest base
      // snapshot. Keep that independently validated base, but discard failed
      // extras after backoff so old successful extras cannot reappear.
      const reuseRetryBase = !refresh && retryMatches && !useRetry && !retryBaseFailed;
      const cacheData = useRetry || reuseRetryBase ? retryData : retryBaseFailed ? undefined : cached.data();
      const saveCache = async (snapshot: LmsReadonlySnapshot) => {
        const preserveExisting = cached.exists && (snapshot.courseErrors.length > 0 ||
          snapshot.upcomingCoursesError != null ||
          Object.values(extras).some((contents) => contents.errors.length > 0));
        if (!sessionVersion || !db.runTransaction) return;
        try {
          await db.runTransaction(async (tx) => {
            await verifyLinkedSession(tx);
            const current = await tx.get(cacheRef);
            // A concurrent refresh, relink or cleanup has already replaced our input.
            if (cached.exists !== current.exists || (current.exists &&
              (!current.updateTime || documentVersion(current) !== documentVersion(cached)))) return;
            // Primary and retry document IDs share a namespace. A UID ending in
            // __retry can collide with another account's retry document. Treat
            // unproven ownership as a cache miss and never overwrite that document.
            if (current.exists && current.data()?.ownerUid !== uid) return;
            const currentRetry = await tx.get(retryRef);
            // A UID can itself end in __retry; never overwrite another owner's cache.
            if (preserveExisting && currentRetry.exists && currentRetry.data()?.ownerUid !== uid) return;
            if (retry.exists !== currentRetry.exists || (currentRetry.exists &&
              (!currentRetry.updateTime || documentVersion(currentRetry) !== documentVersion(retry)))) return;
            tx.set(preserveExisting ? retryRef : cacheRef, {
              ownerUid: uid, sessionId: linkedId, sessionVersion, projectionVersion: LMS_CACHE_PROJECTION_VERSION,
              ...(preserveExisting ? { baseCacheVersion: cacheVersion } : {}),
              fetchedAt: snapshot.fetchedAt,
              expiresAt: preserveExisting
                ? new Date(now() + PARTIAL_COURSE_RETRY_MS) : new Date(snapshot.cache.expiresAt),
              snapshot: encodeLmsSnapshot(snapshot),
              extras,
            });
          });
        } catch (error) {
          if (error instanceof HttpsError) throw error;
          // Cache storage is optional. The caller still verifies access before responding.
        }
      };

      const cacheReadTime = now();
      const ownedCache = (data: Record<string, unknown> | undefined, allowStale: boolean) =>
        sessionVersion && data && data.ownerUid === uid && data.sessionId === linkedId &&
        data.sessionVersion === sessionVersion &&
        (allowStale || data.projectionVersion === LMS_CACHE_PROJECTION_VERSION) &&
        (allowStale || reuseRetryBase || cacheStillFresh(data.expiresAt, cacheReadTime))
          ? publicSnapshot(data.snapshot, uid, cacheReadTime, allowStale) : null;
      // Versionless caches cannot prove which identity populated their contents.
      const verifiedCache = ownedCache(cacheData, false);
      const ownedStale = (data: Record<string, unknown> | undefined) => {
        const snapshot = ownedCache(data, true);
        return snapshot && data ? { snapshot, data } : null;
      };
      // Snapshot and extras must come from the same owned document. Course IDs
      // in an unowned colliding row are not proof that its extras belong here.
      const staleOwned = refresh ? null : ownedStale(cached.data()) ?? ownedStale(retryData);
      const staleFallback = staleOwned?.snapshot ?? null;
      if (verifiedCache && cacheData) {
        // Cached extras must belong to a course in this verified snapshot;
        // the cache key alone is not evidence that the owner is enrolled.
        const allowedCourseIds = new Set(verifiedCache.courses.map(course => course.id));
        const pruned = readCachedExtras(cacheData.extras, cacheReadTime, allowedCourseIds, Boolean(reuseRetryBase));
        extras = refresh ? {} : pruned.extras;
        cachedHomework = refresh ? null : homeworkOnlySnapshot(verifiedCache);
        shouldPruneExtras = !refresh && pruned.pruned;
      }
      let staleExtras: Record<string, CachedCourseContents> = {};
      if (!cachedHomework && staleOwned) {
        const allowedCourseIds = new Set(staleOwned.snapshot.courses.map(course => course.id));
        staleExtras = readCachedExtras(staleOwned.data.extras, cacheReadTime, allowedCourseIds, true).extras;
      }

      if (cachedHomework && !refresh && (!courseId || extras[String(courseId)])) {
        if (shouldPruneExtras) {
          await saveCache(cachedHomework);
          sessionExpiresAt = await verifyLinkedSession();
        }
        const merged = mergeExtras(cachedHomework, extras);
        return encodeSessionBoundSnapshot({
          ...merged,
          cache: { ...merged.cache, hit: true },
        }, sessionExpiresAt);
      }

      let snapshot = cachedHomework;
      let fetchedFromSchool = !cachedHomework;
      let servedStale = false;
      const useStaleFallback = (reason?: unknown) => {
        if (!staleFallback || refresh || isSchoolSessionRevoked(reason)) return false;
        snapshot = homeworkOnlySnapshot({
          ...staleFallback,
          cache: { ...staleFallback.cache, hit: true, stale: true },
        });
        extras = staleExtras;
        fetchedFromSchool = false;
        servedStale = true;
        void reason;
        return true;
      };
      if (!snapshot) {
        let courses: CourseRow[] = [];
        let upcomingCoursesError: LmsReadonlySnapshot['upcomingCoursesError'] = null;
        try {
          courses = publicCourses(await readSchool(() => source.fetchCourses(cookies, {
            ...(typeof session.userId === 'number' ? { userId: session.userId } : {}),
            status: 'ongoing',
          })));
        } catch (error) {
          if (isSchoolSessionRevoked(error)) throw error;
          if (useStaleFallback(error)) {
            // Keep last-good cache, including an older projection, when a live
            // school re-read fails after a cache version bump.
          } else if (schoolHttpStatus(error) === 401) {
            reconnect();
          } else {
            throw error;
          }
        }
        if (!servedStale) {
          try {
            const upcoming = publicCourses(await readSchool(() => source.fetchCourses(cookies, {
              ...(typeof session.userId === 'number' ? { userId: session.userId } : {}),
              status: 'upcoming',
            })));
            const seen = new Set(courses.map((course) => course.id));
            for (const course of upcoming) {
              if (!seen.has(course.id)) courses.push(course);
            }
          } catch (error) {
            if (isSchoolSessionRevoked(error)) throw error;
            if (schoolHttpStatus(error) === 401) {
              if (useStaleFallback(error)) {
                // Upcoming-list 401 must not hide already-read ongoing courses
                // when a last-good snapshot exists.
              } else {
                upcomingCoursesError = { status: 401 };
              }
            } else {
              upcomingCoursesError = { status: null };
            }
          }
        }
        if (!servedStale) {
          let homeworkResults: Awaited<ReturnType<typeof readPagedHomework>>[] = [];
          try {
            const currentCourses = courses.filter((course) =>
              classifyTronClassCourse({
                name: course.name,
                code: course.code,
                semester: course.semester,
                semesterCode: course.semesterCode,
                startDate: course.startDate,
                endDate: course.endDate,
                academicYear: course.academicYear,
                courseType: course.courseType,
                status: course.status,
                credit: course.credit,
              }, new Date(now())) === 'current');
            homeworkResults = currentCourses.length
              ? await readSchool(() => mapPool(currentCourses, LMS_COURSE_CONCURRENCY, (course) => readPagedHomework(source, cookies, course, homeworkRetryMs)))
              : [];
          } catch (error) {
            if (!useStaleFallback(error)) throw error;
          }
          if (!servedStale) {
            await verifyLinkedSession();

            const courseErrors = homeworkResults.flatMap((item) => item.error ? [item.error] : []);
            const fetchedAtMs = now();
            const fetchedAt = new Date(fetchedAtMs).toISOString();
            const expiresAt = new Date(fetchedAtMs + baseSnapshotRetryMs(
              courseErrors, upcomingCoursesError,
            )).toISOString();
            snapshot = {
              schemaVersion: LMS_SNAPSHOT_VERSION,
              success: true,
              ownerUid: uid,
              schoolId: 'pu',
              source: 'pu-tronclass',
              fetchedAt,
              cache: { hit: false, expiresAt },
              courses: courses.map((course): LmsCourseSummary => ({ id: course.id, name: course.name })),
              contentsLoadedFor: [],
              homework: homeworkResults.flatMap((item) => item.items),
              announcements: [],
              materials: [],
              courseErrors,
              siteAnnouncementError: null,
              upcomingCoursesError,
            };
            extras = {};
          }
        }
      }

      if (courseId && snapshot && !servedStale) {
        const course = snapshot.courses.find((item) => positiveId(record(item).id) === courseId);
        if (course && (refresh || !extras[String(courseId)])) {
          try {
            const contents = await readSchool(() => loadCourseContents(source, cookies, course));
            fetchedFromSchool = true;
            const fetchedAtMs = now();
            extras[String(courseId)] = {
              ...contents,
              fetchedAt: new Date(fetchedAtMs).toISOString(),
              expiresAt: new Date(fetchedAtMs + (contents.errors.length > 0
                ? PARTIAL_COURSE_RETRY_MS : LMS_SNAPSHOT_TTL_MS)).toISOString(),
            };
          } catch (error) {
            if (!useStaleFallback(error)) throw error;
          }
        }
      }

      if (!snapshot) throw new HttpsError('unavailable', '暫時無法讀取 WOW Class，校務成績與學分可分別查看。');
      const homework = homeworkOnlySnapshot(snapshot);
      const merged = mergeExtras(homework, extras);
      merged.cache = {
        ...merged.cache,
        hit: !fetchedFromSchool && !refresh,
        ...(servedStale || snapshot.cache.stale ? { stale: true } : {}),
      };
      // Versionless legacy documents never qualify as a hit; only fresh data
      // fetched for the verified session may replace them. Stale fallback must
      // not overwrite last-good cache with a failed live projection.
      if (!servedStale && (fetchedFromSchool || refresh || shouldPruneExtras)) {
        await saveCache(homework);
      }
      // Do not return the old session's data if the user relinked during the write.
      sessionExpiresAt = await verifyLinkedSession();
      return encodeSessionBoundSnapshot(merged, sessionExpiresAt);
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      throw new HttpsError('unavailable', '暫時無法讀取 WOW Class，校務成績與學分可分別查看。');
    }
  };
}
