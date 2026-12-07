import { LMS_MATERIAL_TEXT_MAX } from '@campus/shared/src/puLmsReadonly';
import { NuniError } from '@campus/shared/src/nuni';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { isTronClassSubmissionAvailability } from '@campus/shared/src/tronClassSubmissionAvailability';
import { decodeTronClassCourseExams } from '@campus/shared/src/tronClassCourseExams';
import { decodeTronClassCourseGrades } from '@campus/shared/src/tronClassCourseGrades';
import { decodeTronClassOtherActivities } from '@campus/shared/src/tronClassOtherActivities';
import { decodeTronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { isTronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import {
  isTronClassSubmissionHistory,
  type TronClassSubmissionHistoryEntry,
} from '@campus/shared/src/tronClassSubmissionHistory';
import { isTronClassAcknowledgedReadbackResult } from '@campus/shared/src/tronClassSubmissionConfirmation';
import {
  decodeTronClassPreparationCancellation,
  type TronClassPreparationCancellation,
} from '@campus/shared/src/tronClassSubmissionCancellation';
import {
  validNativeTronClassDownload,
  validNativeTronClassSubmissionDownload,
  type NativeTronClassDownloadInput,
  type NativeTronClassDownloadedFile,
  type NativeTronClassSubmissionDownloadInput,
} from './tronClassNativeDownload';
import type {
  TronClassAnnouncementDigest,
  TronClassConnection,
  TronClassDetails,
  TronClassPreparation,
  TronClassReceipt,
  TronClassResult,
  TronClassSnapshot,
  TronClassUpload,
  TronClassUploadScope,
} from './tronClassIntegrationTypes';

export type TronClassAccess = {
  owner: string;
  isCurrent(): boolean;
  request(input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  download?(input: NativeTronClassDownloadInput): Promise<NativeTronClassDownloadedFile>;
  downloadSubmissionAttachment?(input: NativeTronClassSubmissionDownloadInput, signal?: AbortSignal): Promise<NativeTronClassDownloadedFile>;
  upload(scope: TronClassUploadScope, bytes: Uint8Array, contentType: string): Promise<unknown>;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 100_000;
const nullableText = (value: unknown) => value === null || text(value);
const id = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown) =>
  text(value) &&
  value.length === 24 &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const revision = (value: unknown): value is string => text(value) && /^[a-f0-9]{32}$/.test(value);
const array = (value: unknown, check: (row: unknown) => boolean, max = 5000): value is unknown[] =>
  Array.isArray(value) && value.length <= max && value.every(check);
const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const invalid = (): never => {
  throw new NuniError(502, 'INVALID_RESPONSE');
};
export const isTronClassOperationId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(value);

export function parseNativeTronClassConnection(value: unknown): TronClassConnection {
  if (
    !record(value) ||
    value.schoolId !== 'pu' ||
    typeof value.connected !== 'boolean' ||
    !(value.revision === null || revision(value.revision)) ||
    !nullableText(value.account) ||
    !nullableText(value.userName) ||
    !(value.expiresAt === null || time(value.expiresAt)) ||
    !(
      value.studentKey === undefined ||
      value.studentKey === null ||
      (value.connected &&
        typeof value.studentKey === 'string' &&
        /^[a-f0-9]{64}$/.test(value.studentKey))
    ) ||
    (value.connected && (!revision(value.revision) || !text(value.account) || !value.account))
  )
    return invalid();
  return value as TronClassConnection;
}

export function parseNativeTronClassSnapshot(value: unknown): TronClassSnapshot {
  const scoped = (row: unknown): row is Record<string, unknown> =>
    record(row) &&
    (row.courseId === null || id(row.courseId)) &&
    text(row.courseName) &&
    text(row.title) &&
    text(row.href);
  if (
    !record(value) ||
    !revision(value.revision) ||
    !time(value.fetchedAt) ||
    typeof value.partial !== 'boolean' ||
    !array(
      value.courses,
      (row) =>
        record(row) &&
        id(row.id) &&
        text(row.name) &&
        text(row.code) &&
        array(row.teachers, text, 100) &&
        nullableText(row.semester) &&
        text(row.status) &&
        (row.courseRole === undefined || isTronClassCourseRole(row.courseRole)) &&
        text(row.href),
      1000,
    ) ||
    !array(
      value.homework,
      (row) =>
        scoped(row) &&
        id(row.id) &&
        id(row.courseId) &&
        (row.deadline === null || time(row.deadline)) &&
        text(row.deadlineLabel) &&
        (row.submitted === null || typeof row.submitted === 'boolean') &&
        text(row.description),
    ) ||
    !array(
      value.announcements,
      (row) =>
        scoped(row) &&
        (text(row.id) || id(row.id)) &&
        text(row.content) &&
        (row.publishedAt === null || time(row.publishedAt)) &&
        text(row.source),
    ) ||
    !array(
      value.materials,
      (row) =>
        scoped(row) &&
        (text(row.id) || id(row.id)) &&
        text(row.type) &&
        (row.content === undefined || (text(row.content) && row.content.length <= LMS_MATERIAL_TEXT_MAX)) &&
        array(
          row.files,
          (file) =>
            record(file) &&
            text(file.name) &&
            typeof file.allowDownload === 'boolean' &&
            nullableText(file.downloadHref),
          500,
        ),
    ) ||
    !array(
      value.errors,
      (row) =>
        record(row) &&
        (row.courseId === null || id(row.courseId)) &&
        typeof row.area === 'string' &&
        ['courses', 'homework', 'materials', 'announcements'].includes(row.area) &&
        text(row.message),
      1000,
    )
  )
    return invalid();
  const snapshot = value as TronClassSnapshot;
  const courses = new Set(snapshot.courses.map((course) => course.id));
  const homework = new Set(snapshot.homework.map((row) => `${row.courseId}:${row.id}`));
  // A partial course sync can list errors for a missing course, but it must not
  // display that course's private materials or announcements as usable data.
  // Null is reserved for school-wide items without an assigned course.
  const outsideCourseScope = (row: { courseId: number | null }) =>
    row.courseId !== null && !courses.has(row.courseId);
  if (
    courses.size !== snapshot.courses.length ||
    homework.size !== snapshot.homework.length ||
    snapshot.homework.some((row) => !courses.has(row.courseId)) ||
    snapshot.announcements.some(outsideCourseScope) ||
    snapshot.materials.some(outsideCourseScope)
  )
    return invalid();
  const otherActivities = value.otherActivities === undefined ? undefined
    : decodeTronClassOtherActivities(value.otherActivities, { courseIds: [...courses] });
  if (otherActivities === null) return invalid();
  return otherActivities === undefined ? snapshot : { ...snapshot, otherActivities };
}

/** All-course announcement digest limits (the BFF sends at most 60 rows of 1,000 characters). */
export const TRONCLASS_ANNOUNCEMENT_DIGEST_MAX_ROWS = 60;
const ANNOUNCEMENT_CONTENT_MAX = 5000;

/**
 * Strict decoder for the all-course announcement digest. Neither a sync
 * snapshot nor a course index can stand in for it, and a row is accepted only
 * as a TronClass link inside its own course.
 */
export function parseNativeTronClassAnnouncements(value: unknown): TronClassAnnouncementDigest {
  const bounded = (field: unknown, max: number): field is string =>
    typeof field === 'string' && field.length <= max && !!field.trim();
  const inCourse = (href: unknown, courseId: number) => {
    if (typeof href !== 'string' || href.length > 2000) return false;
    const safe = safeTronClassSourceHref(href);
    return !!safe && new URL(safe).pathname.startsWith(`/course/${courseId}/`);
  };
  if (
    !record(value) ||
    !only(value, ['kind', 'revision', 'fetchedAt', 'announcements', 'errors', 'partial']) ||
    value.kind !== 'announcements' ||
    !revision(value.revision) ||
    !time(value.fetchedAt) ||
    typeof value.partial !== 'boolean' ||
    !array(
      value.announcements,
      (row) =>
        record(row) &&
        only(row, ['id', 'courseId', 'courseName', 'title', 'content', 'publishedAt', 'href', 'source']) &&
        bounded(row.id, 200) &&
        id(row.courseId) &&
        bounded(row.courseName, 300) &&
        bounded(row.title, 1000) &&
        typeof row.content === 'string' &&
        row.content.length <= ANNOUNCEMENT_CONTENT_MAX &&
        (row.publishedAt === null || time(row.publishedAt)) &&
        (row.source === 'course' || row.source === 'activity') &&
        inCourse(row.href, row.courseId),
      TRONCLASS_ANNOUNCEMENT_DIGEST_MAX_ROWS,
    ) ||
    !array(
      value.errors,
      (row) =>
        record(row) &&
        only(row, ['courseId', 'area', 'message']) &&
        (row.courseId === null || id(row.courseId)) &&
        (row.area === 'courses' || row.area === 'announcements') &&
        bounded(row.message, 500),
      1000,
    )
  )
    return invalid();
  const digest = value as TronClassAnnouncementDigest;
  if (new Set(digest.announcements.map((row) => row.id)).size !== digest.announcements.length) return invalid();
  return {
    kind: 'announcements',
    revision: digest.revision,
    fetchedAt: digest.fetchedAt,
    announcements: digest.announcements.map((row) => ({
      id: row.id, courseId: row.courseId, courseName: row.courseName, title: row.title, content: row.content,
      publishedAt: row.publishedAt, href: row.href, source: row.source,
    })),
    errors: digest.errors.map((row) => ({ courseId: row.courseId, area: row.area, message: row.message })),
    partial: digest.partial,
  };
}

function isReceipt(
  value: unknown,
  scope: { courseId: number; homeworkId: number },
): value is TronClassReceipt {
  return (
    record(value) &&
    value.source === 'tronclass' &&
    value.status === 'submitted' &&
    value.courseId === scope.courseId &&
    value.homeworkId === scope.homeworkId &&
    text(value.id) &&
    value.id.length > 0 &&
    time(value.submittedAt) &&
    text(value.content) &&
    array(value.attachments, (file) => record(file) && text(file.name) && count(file.size), 100)
  );
}
function isDetails(value: unknown): value is TronClassDetails {
  if (!record(value)) return false;
  if (value.status === 'unavailable') return only(value, ['status']);
  const flag = (value: unknown) => value === null || typeof value === 'boolean';
  const optionalCount = (value: unknown) => value === null || count(value);
  if (
    value.status !== 'available' ||
    !time(value.fetchedAt) ||
    !only(value, [
      'status',
      'fetchedAt',
      'submissionType',
      'mode',
      'opensAt',
      'deadline',
      'isInProgress',
      'isClosed',
      'attempts',
      'resubmissionOpen',
      'retractAllowed',
    ]) ||
    typeof value.submissionType !== 'string' ||
    !['individual', 'group', 'unknown'].includes(value.submissionType) ||
    typeof value.mode !== 'string' ||
    !['normal', 'multiple', 'unknown'].includes(value.mode) ||
    !(value.opensAt === null || time(value.opensAt)) ||
    !(value.deadline === null || time(value.deadline)) ||
    !flag(value.isInProgress) ||
    !flag(value.isClosed) ||
    !flag(value.resubmissionOpen) ||
    !flag(value.retractAllowed) ||
    !record(value.attempts) ||
    !only(value.attempts, ['unlimited', 'limit', 'used', 'remaining'])
  )
    return false;
  const attempts = value.attempts;
  if (
    !flag(attempts.unlimited) ||
    !optionalCount(attempts.limit) ||
    !optionalCount(attempts.used) ||
    !optionalCount(attempts.remaining) ||
    (attempts.unlimited === true && attempts.limit !== null)
  )
    return false;
  return (
    attempts.remaining ===
    (attempts.unlimited === false && count(attempts.limit) && count(attempts.used)
      ? Math.max(0, attempts.limit - attempts.used)
      : null)
  );
}
export function parseNativeTronClassPreparation(
  value: unknown,
  scope: { courseId: number; homeworkId: number },
): TronClassPreparation {
  if (
    !record(value) ||
    value.source !== 'tronclass' ||
    value.schoolId !== 'pu' ||
    value.courseId !== scope.courseId ||
    value.homeworkId !== scope.homeworkId ||
    !revision(value.revision) ||
    !text(value.title) ||
    !text(value.description) ||
    !(value.deadline === null || time(value.deadline)) ||
    typeof value.canSubmit !== 'boolean' ||
    !nullableText(value.blockedReason) ||
    !count(value.maxFiles) ||
    !count(value.maxFileBytes) ||
    !array(value.allowedContentTypes, text, 100) ||
    !(value.receipt === null || isReceipt(value.receipt, scope))
  )
    return invalid();
  if (value.rules !== undefined) {
    const rules = value.rules;
    if (!record(rules)) return invalid();
    if (rules.status === 'unknown') {
      if (!only(rules, ['status']) || value.canSubmit) return invalid();
    } else if (rules.status === 'confirmed') {
      if (
        !only(rules, ['status', 'allowsText', 'allowsAttachments', 'maxTotalBytes']) ||
        typeof rules.allowsText !== 'boolean' ||
        typeof rules.allowsAttachments !== 'boolean' ||
        !count(rules.maxTotalBytes) ||
        !array(
          value.allowedContentTypes,
          (type) =>
            text(type) &&
            type.length <= 100 &&
            /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(type),
          50,
        )
      )
        return invalid();
    } else return invalid();
  }
  if (value.details !== undefined && !isDetails(value.details)) return invalid();
  if (value.history !== undefined && !isTronClassSubmissionHistory(value.history, scope))
    return invalid();
  if (value.availability !== undefined && !isTronClassSubmissionAvailability(value.availability, scope, value.revision))
    return invalid();
  return value as TronClassPreparation;
}

export function parseNativeTronClassResult(
  value: unknown,
  scope: { operationId: string; courseId: number; homeworkId: number },
): TronClassResult {
  if (!isTronClassOperationId(scope.operationId) || !id(scope.courseId) || !id(scope.homeworkId))
    return invalid();
  if (isTronClassAcknowledgedReadbackResult(value, scope)) return value;
  if (
    !record(value) ||
    !only(value, ['status', 'operationId', 'receipt']) ||
    value.operationId !== scope.operationId ||
    (value.status !== 'submitted' && value.status !== 'unknown') ||
    (value.status === 'submitted' ? !isReceipt(value.receipt, scope) : value.receipt !== null)
  )
    return invalid();
  return value as TronClassResult;
}

export function parseNativeTronClassPreparationCancellation(
  value: unknown,
  scope: { operationId: string; courseId: number; homeworkId: number },
): TronClassPreparationCancellation {
  return decodeTronClassPreparationCancellation(value, {
    operationId: scope.operationId,
    courseId: scope.courseId,
    homeworkId: scope.homeworkId,
  }) ?? invalid();
}

export function createNativeTronClassClient(access: TronClassAccess) {
  const assertCurrent = () => {
    if (!access.isCurrent()) throw new NuniError(409, 'SESSION_CHANGED');
  };
  async function request(action: string, input: Record<string, unknown> = {}, signal?: AbortSignal): Promise<unknown> {
    const check = () => {
      assertCurrent();
      if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
    };
    check();
    try {
      const result = await (signal
        ? access.request({ ...input, action }, signal)
        : access.request({ ...input, action }));
      check();
      return result;
    } catch (error) {
      check();
      throw error;
    }
  }
  const sameRevision = <T extends { revision: string }>(value: T, expected: string): T => {
    if (!revision(expected) || value.revision !== expected)
      throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    return value;
  };
  const downloadSubmissionAttachment = access.downloadSubmissionAttachment
    ? async (input: NativeTronClassSubmissionDownloadInput, signal?: AbortSignal) => {
      const check = () => {
        assertCurrent();
        if (signal?.aborted) throw new NuniError(409, 'SESSION_CHANGED');
      };
      check();
      if (!validNativeTronClassSubmissionDownload(input)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      // Freeze the selector before asynchronous token acquisition. Neither a
      // caller-supplied path nor later mutations can retarget the request.
      const target = { courseId: input.courseId, homeworkId: input.homeworkId,
        submissionId: input.submissionId, uploadId: input.uploadId, revision: input.revision };
      try {
        const value = await access.downloadSubmissionAttachment!(target, signal);
        check();
        return value;
      } catch (failure) {
        check();
        throw failure;
      }
    }
    : undefined;
  return {
    owner: access.owner,
    isCurrent: access.isCurrent,
    downloadSubmissionAttachment,
    async status() {
      return parseNativeTronClassConnection(await request('status'));
    },
    async connect(account: string, password: string, expectedRevision: string | null, signal?: AbortSignal) {
      if (
        !account.trim() ||
        account.length > 200 ||
        !password ||
        password.length > 1000 ||
        !(expectedRevision === null || revision(expectedRevision))
      )
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const result = parseNativeTronClassConnection(
        await request('connect', {
          schoolId: 'pu',
          account: account.trim(),
          password,
          expectedRevision,
        }, signal),
      );
      if (!result.connected) return invalid();
      return result;
    },
    async disconnect(expectedRevision: string | null) {
      const result = parseNativeTronClassConnection(
        await request('disconnect', { expectedRevision }),
      );
      if (result.connected) return invalid();
      return result;
    },
    async courseGrades(input: { courseId: number; revision: string }, signal?: AbortSignal) {
      if (!record(input) || !only(input, ['courseId', 'revision']) ||
        !id(input.courseId) || !revision(input.revision))
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const target = Object.freeze({ courseId: input.courseId, revision: input.revision });
      const value = await request('course-grades', target, signal);
      // As with exams, a different valid binding revision requires workspace recovery.
      // Never return data belonging to the other binding, even for the same course.
      if (record(value) && value.source === 'tronclass' && value.schoolId === 'pu' &&
        revision(value.revision) && value.revision !== target.revision) {
        throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      }
      return decodeTronClassCourseGrades(value, target) ?? invalid();
    },
    async courses(expectedRevision: string) {
      if (!revision(expectedRevision)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      return sameRevision(decodeTronClassCourseIndex(await request('courses', { revision: expectedRevision, courseContextVersion: 1 })) ?? invalid(), expectedRevision);
    },
    /** Read-only exam list and the student's own published scores for one course. */
    async exams(expectedRevision: string, courseId: number, signal?: AbortSignal) {
      if (!revision(expectedRevision) || !id(courseId)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const value = await request('exams', { courseId, revision: expectedRevision }, signal);
      // A different binding revision may signal an account change on another device.
      // Re-read the workspace status rather than retaining other private coursework.
      if (record(value) && value.kind === 'course-exams' &&
        revision(value.revision) && value.revision !== expectedRevision) {
        throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      }
      // Course-only scope errors do not establish an account change.
      if (record(value) && value.kind === 'course-exams' && (
        (id(value.courseId) && value.courseId !== courseId) ||
        (Array.isArray(value.exams) && value.exams.length <= 500 &&
          value.exams.some(row => record(row) && id(row.courseId) && row.courseId !== courseId))
      )) {
        throw new NuniError(502, 'TRONCLASS_EXAM_SCOPE_MISMATCH');
      }
      return sameRevision(decodeTronClassCourseExams(value, courseId) ?? invalid(), expectedRevision);
    },
    async sync(expectedRevision: string, courseId?: number, signal?: AbortSignal) {
      if (!revision(expectedRevision) || (courseId !== undefined && !id(courseId)))
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const value = sameRevision(
        parseNativeTronClassSnapshot(
          await request('sync', { ...(courseId === undefined ? {} : { courseId }), revision: expectedRevision, courseContextVersion: 1 }, signal),
        ),
        expectedRevision,
      );
      if (
        courseId !== undefined &&
        (!value.courses.some((course) => course.id === courseId) ||
          [...value.homework, ...value.announcements, ...value.materials, ...(value.otherActivities ?? [])].some(
            (row) => row.courseId !== courseId,
          ))
      )
        return invalid();
      return value;
    },
    /** Recent announcements across all courses; read on the device and never forwarded elsewhere. */
    async announcements(expectedRevision: string): Promise<TronClassAnnouncementDigest> {
      if (!revision(expectedRevision)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      return sameRevision(
        parseNativeTronClassAnnouncements(await request('announcements', { revision: expectedRevision })),
        expectedRevision,
      );
    },
    async download(input: NativeTronClassDownloadInput) {
      assertCurrent();
      if (!validNativeTronClassDownload(input)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      if (!access.download) throw new NuniError(503, 'TRONCLASS_DOWNLOAD_UNAVAILABLE');
      const value = await access.download(input);
      assertCurrent();
      return value;
    },
    async prepare(courseId: number, homeworkId: number, expectedRevision: string) {
      if (!id(courseId) || !id(homeworkId) || !revision(expectedRevision)) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      return sameRevision(
        parseNativeTronClassPreparation(await request('prepare', { courseId, homeworkId, revision: expectedRevision }), {
          courseId,
          homeworkId,
        }),
        expectedRevision,
      );
    },
    async recoverOperation(
      courseId: number,
      homeworkId: number,
      expectedRevision: string,
      hint?: string,
      signal?: AbortSignal,
    ): Promise<string | null> {
      if (!id(courseId) || !id(homeworkId) || !revision(expectedRevision) ||
        (hint !== undefined && !isTronClassOperationId(hint)))
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      // Recovery reads the server journal for the current bound student. It
      // never creates an operation or interprets a missing record as a receipt.
      const value = await request('recover-operation', {
        courseId, homeworkId, revision: expectedRevision, ...(hint === undefined ? {} : { hint }),
      }, signal);
      if (!record(value) || value.source !== 'tronclass' || value.schoolId !== 'pu' ||
        value.courseId !== courseId || value.homeworkId !== homeworkId || value.revision !== expectedRevision)
        return invalid();
      const operationId = value.operationId;
      if (operationId === null) return null;
      if (typeof operationId !== 'string' || !isTronClassOperationId(operationId) ||
        (hint !== undefined && operationId !== hint)) return invalid();
      return operationId;
    },
    async submit(input: {
      courseId: number;
      homeworkId: number;
      revision: string;
      operationId: string;
      content: string;
      attachments: string[];
      confirmed: true;
    }) {
      if (
        !id(input.courseId) ||
        !id(input.homeworkId) ||
        !revision(input.revision) ||
        !isTronClassOperationId(input.operationId) ||
        input.confirmed !== true ||
        typeof input.content !== 'string' ||
        input.content.length > 20000 ||
        !array(input.attachments, isTronClassOperationId, 4) ||
        new Set(input.attachments).size !== input.attachments.length
      )
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      return parseNativeTronClassResult(await request('submit', input), input);
    },
    async reconcile(scope: {
      operationId: string;
      revision: string;
      courseId: number;
      homeworkId: number;
    }) {
      if (!isTronClassOperationId(scope.operationId) || !revision(scope.revision))
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      return parseNativeTronClassResult(
        await request('reconcile', { operationId: scope.operationId, revision: scope.revision }),
        scope,
      );
    },
    async cancelPreparation(scope: {
      operationId: string;
      revision: string;
      courseId: number;
      homeworkId: number;
    }): Promise<TronClassPreparationCancellation> {
      if (
        !record(scope) ||
        !only(scope, ['operationId', 'revision', 'courseId', 'homeworkId']) ||
        !isTronClassOperationId(scope.operationId) ||
        !revision(scope.revision) ||
        !id(scope.courseId) ||
        !id(scope.homeworkId)
      )
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      // Preserve this exact operation while the native transport obtains a token.
      // A caller mutation cannot change either the destination or response scope.
      const target = Object.freeze({
        operationId: scope.operationId,
        revision: scope.revision,
        courseId: scope.courseId,
        homeworkId: scope.homeworkId,
      });
      return parseNativeTronClassPreparationCancellation(
        await request('cancel-preparation', target),
        target,
      );
    },
    async upload(
      scope: TronClassUploadScope,
      bytes: Uint8Array,
      contentType: string,
      sha256: string,
    ): Promise<TronClassUpload> {
      assertCurrent();
      if (
        !id(scope.courseId) ||
        !id(scope.homeworkId) ||
        !revision(scope.revision) ||
        !isTronClassOperationId(scope.operationId) ||
        !isTronClassOperationId(scope.fileId) ||
        !scope.name ||
        scope.name.length > 200 ||
        /[\\/]/.test(scope.name) ||
        Array.from(scope.name).some(
          (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        ) ||
        !(bytes instanceof Uint8Array) ||
        bytes.byteLength <= 0 ||
        bytes.byteLength > 10 * 1024 * 1024 ||
        !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(contentType) ||
        !/^[a-f0-9]{64}$/.test(sha256)
      )
        throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
      const result = await access.upload(scope, bytes, contentType);
      assertCurrent();
      if (
        !record(result) ||
        result.status !== 'uploaded' ||
        result.fileId !== scope.fileId ||
        result.name !== scope.name ||
        result.size !== bytes.byteLength ||
        result.contentType !== contentType ||
        result.sha256 !== sha256 ||
        !/^[a-f0-9]{64}$/.test(sha256)
      )
        return invalid();
      return result as TronClassUpload;
    },
  };
}
export type NativeTronClassClient = ReturnType<typeof createNativeTronClassClient>;

export function tronClassConnectionLost(error: unknown): boolean {
  return error instanceof NuniError &&
    (isTronClassActorRevoked(error.code) || error.code === 'TRONCLASS_NOT_CONNECTED');
}
export function nativeTronClassError(error: unknown): string {
  const code = error instanceof NuniError ? error.code : '';
  const messages: Record<string, string> = {
    SESSION_CHANGED: '登入帳號已變更，請重新開啟這個頁面。',
    SESSION_EXPIRED: 'nuni 登入已到期，請重新登入。',
    SIGN_IN_REQUIRED: '請先登入 nuni 再連接 TronClass。',
    TRONCLASS_BINDING_CHANGED: 'TronClass 連接已變更，請重新讀取狀態。',
    TRONCLASS_RECONNECT_REQUIRED: 'TronClass 登入已到期，請重新連接。',
    TRONCLASS_NOT_CONNECTED: '請先連接 TronClass 帳號。',
    TRONCLASS_LOGIN_FAILED: '無法登入 TronClass，請確認學校帳號與密碼。',
    TRONCLASS_LOGIN_CANCELLED: '連接已中止，請重新確認目前的連接狀態。',
    REQUEST_CANCELLED: '已停止等待，請重新確認目前的連接狀態。',
    TRONCLASS_INVALID_CREDENTIALS: '無法登入 TronClass，請確認學校帳號與密碼。',
    TRONCLASS_LOGIN_RATE_LIMITED: '登入嘗試過於頻繁，請於 15 分鐘後再試。',
    TRONCLASS_RATE_LIMITED: '操作較頻繁，請稍候再試。',
    TRONCLASS_IDENTITY_UNVERIFIED: '尚未確認校方帳號身分，請重新連接。',
    TRONCLASS_CONFIGURATION_REQUIRED: 'TronClass 連接服務尚未完成設定。',
    TRONCLASS_WRITE_DISABLED: '目前可以整理與預覽作業，正式繳交請使用校方原頁。',
    TRONCLASS_WRITES_DISABLED: '目前可以整理與預覽作業，正式繳交請使用校方原頁。',
    TRONCLASS_SUBMISSION_BLOCKED: '最新規則不允許繳交，請重新查看作業要求。',
    TRONCLASS_SUBMISSION_NOT_FOUND: '尚未找到這次操作的確認紀錄，請到校方原頁確認；App 不會重送。',
    TRONCLASS_READ_TIMEOUT: '校方回應較慢，請稍後重試。',
    TRONCLASS_DOWNLOAD_TOO_LARGE: '檔案超過 25 MB，請使用校方原頁下載。',
    TRONCLASS_DOWNLOAD_TIMEOUT: '檔案下載逾時，請稍後重試。',
    TRONCLASS_SUBMISSION_ATTACHMENT_DENIED: '校方尚未允許下載這份作業附件，請重新讀取作業紀錄。',
    TRONCLASS_SUBMISSION_ATTACHMENT_CHANGED: '校方附件已更新，請重新讀取作業紀錄後再下載。',
    TRONCLASS_MATERIAL_DOWNLOAD_DENIED: '校方尚未允許下載這份教材，請重新讀取課程。',
    TRONCLASS_EXAM_SCOPE_MISMATCH: '測驗資料與目前課程或連線不一致，請重新讀取。',
    INVALID_RESPONSE: '尚未收到可確認的回覆，請重新查詢。',
    NETWORK_ERROR: '目前無法連線，請確認網路後重試。',
  };
  return messages[code] ?? '目前無法完成這項操作，請稍後重試。';
}

export function safeTronClassSourceHref(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === 'https://tronclass.pu.edu.tw' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function nativeTronClassDownloadTarget(
  material: TronClassSnapshot['materials'][number],
  file: TronClassSnapshot['materials'][number]['files'][number],
  expectedRevision: string,
): NativeTronClassDownloadInput | null {
  if (!file.allowDownload || !file.downloadHref || !id(material.courseId)) return null;
  const safe = safeTronClassSourceHref(file.downloadHref);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    if (url.search || url.hash) return null;
    const match = /^\/api\/uploads\/([^/]+)\/blob$/.exec(url.pathname);
    const uploadKey = match ? decodeURIComponent(match[1]) : '';
    const activityId =
      typeof material.id === 'number'
        ? material.id
        : /^[1-9]\d*$/.test(material.id)
          ? Number(material.id)
          : 0;
    const input = {
      courseId: material.courseId,
      activityId,
      uploadKey,
      revision: expectedRevision,
    };
    return validNativeTronClassDownload(input) ? input : null;
  } catch {
    return null;
  }
}

/** Select only an attachment from the currently validated, personal history. */
export function nativeTronClassSubmissionDownloadTarget(
  preparation: TronClassPreparation,
  entry: TronClassSubmissionHistoryEntry,
  file: TronClassSubmissionHistoryEntry['attachments'][number],
  expectedRevision: string,
): NativeTronClassSubmissionDownloadInput | null {
  const history = preparation.history;
  // The full history was validated once by parseNativeTronClassPreparation.
  // Avoid rescanning every entry for each rendered attachment.
  if (preparation.revision !== expectedRevision || !history || history.state !== 'available' ||
    history.courseId !== preparation.courseId || history.homeworkId !== preparation.homeworkId ||
    !history.entries.includes(entry) || !entry.attachments.includes(file) || !file.download ||
    Object.keys(file.download).join(',') !== 'uploadId' ||
    !['submitted', 'draft', 'returned'].includes(entry.state)) return null;
  const input = {
    courseId: preparation.courseId,
    homeworkId: preparation.homeworkId,
    submissionId: entry.id,
    uploadId: file.download.uploadId,
    revision: expectedRevision,
  };
  return validNativeTronClassSubmissionDownload(input) ? input : null;
}
