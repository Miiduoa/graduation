import { sha256 } from 'js-sha256';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { periodSlots } from '@campus/shared/src/timetable/schoolPeriods';
import { isCourseCredit } from '@campus/shared/src/courseCredits';

export type PuTimetableMeeting = {
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  startTime: string;
  endTime: string;
  location: string;
};
export type PuTimetableCourse = { code: string; name: string; credit?: number; meetings: PuTimetableMeeting[] };
export type PuTimetableConnection = {
  kind: 'pu-timetable-connection';
  ownerUid: string;
  schoolId: 'pu';
  connected: boolean;
  revision: string | null;
  expiresAt: string | null;
};
export type PuTimetableSnapshot = {
  kind: 'pu-timetable';
  ownerUid: string;
  schoolId: 'pu';
  revision: string;
  expiresAt: string;
  fetchedAt: string;
  semester: string | null;
  courses: PuTimetableCourse[];
  partial: boolean;
};
export type PuTimetableLoginReceipt = {
  kind: 'pu-timetable-login'; token: string; accountId: string;
  bindingRevision: string; expiresAt: string;
};
/** What one login read actually stored for this account. Counts only, never content. */
export type PuLoginImportSummary = {
  timetable: 'saved' | 'missing';
  courseCount: number;
  creditAudit: 'saved' | 'missing';
  gradeHistory: 'saved' | 'missing';
  gradeCount: number;
};
export type PuTimetableLoginClaimResult = {
  kind: 'pu-timetable-login-result'; ownerUid: string; schoolId: 'pu';
  connection: PuTimetableConnection; snapshot: PuTimetableSnapshot | null;
  /** Older servers omit this; it is never required to use the snapshot. */
  imported?: PuLoginImportSummary;
};
export const PU_TIMETABLE_REVISION = /^[a-f0-9]{32}$/;
export const PU_TIMETABLE_MAX_ROWS = 500;
export const PU_LOGIN_IMPORT_MAX_GRADES = 10_000;
export const PU_TIMETABLE_UNKNOWN_TERM = '校方尚未提供可確認的學年度與學期，已保留課程時間。';
export const PU_TIMETABLE_PARTIAL = '部分課程的上課時間尚未取得，請手動更新。';
const text = (value: unknown, limit: number, empty = false): value is string =>
  typeof value === 'string' && value.length <= limit && (empty || value.trim().length > 0) &&
  !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every(key => keys.includes(key));
export function isPuTimetableInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return false;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day && Number.isFinite(Date.parse(value));
}
export function puTimetableTerm(value: string | null): { academicYear: string; semester: string } | null {
  const match = value?.trim().match(/^(\d{2,3})[- ]?([12])$/);
  return match ? { academicYear: match[1], semester: match[2] } : null;
}
function meeting(value: unknown): value is PuTimetableMeeting {
  if (!object(value) || !only(value, ['dayOfWeek', 'startPeriod', 'endPeriod', 'startTime', 'endTime', 'location'])) return false;
  const slots = periodSlots('pu');
  return Number.isInteger(value.dayOfWeek) && Number(value.dayOfWeek) >= 1 && Number(value.dayOfWeek) <= 7 &&
    Number.isInteger(value.startPeriod) && Number.isInteger(value.endPeriod) &&
    Number(value.startPeriod) >= 1 && Number(value.endPeriod) >= Number(value.startPeriod) &&
    Number(value.endPeriod) <= slots.length &&
    value.startTime === slots[Number(value.startPeriod) - 1]?.start &&
    value.endTime === slots[Number(value.endPeriod) - 1]?.end &&
    text(value.location, 300, true);
}
export function decodePuTimetableConnection(value: unknown): PuTimetableConnection | null {
  if (!object(value) || !only(value, ['kind', 'ownerUid', 'schoolId', 'connected', 'revision', 'expiresAt']) ||
    value.kind !== 'pu-timetable-connection' || value.schoolId !== 'pu' || !text(value.ownerUid, 128) ||
    typeof value.connected !== 'boolean' ||
    !(value.revision === null || (typeof value.revision === 'string' && PU_TIMETABLE_REVISION.test(value.revision))) ||
    !(value.expiresAt === null || isPuTimetableInstant(value.expiresAt)) ||
    (value.connected && (!value.revision || !value.expiresAt))) return null;
  return { kind: 'pu-timetable-connection', ownerUid: value.ownerUid, schoolId: 'pu',
    connected: value.connected, revision: value.revision, expiresAt: value.expiresAt };
}
export function decodePuTimetableSnapshot(value: unknown): PuTimetableSnapshot | null {
  if (!object(value) || !only(value, ['kind', 'ownerUid', 'schoolId', 'revision', 'expiresAt', 'fetchedAt', 'semester', 'courses', 'partial']) ||
    value.kind !== 'pu-timetable' || value.schoolId !== 'pu' || !text(value.ownerUid, 128) ||
    typeof value.revision !== 'string' || !PU_TIMETABLE_REVISION.test(value.revision) ||
    !isPuTimetableInstant(value.expiresAt) || !isPuTimetableInstant(value.fetchedAt) ||
    Date.parse(value.expiresAt) <= Date.parse(value.fetchedAt) ||
    !(value.semester === null || text(value.semester, 80)) || typeof value.partial !== 'boolean' ||
    !Array.isArray(value.courses) || value.courses.length > PU_TIMETABLE_MAX_ROWS) return null;
  let count = 0;
  const courses: PuTimetableCourse[] = [];
  for (const course of value.courses) {
    if (!object(course) || !only(course, ['code', 'name', 'credit', 'meetings']) ||
      !text(course.code, 100) || !text(course.name, 300) || !Array.isArray(course.meetings) ||
      (course.credit !== undefined && !isCourseCredit(course.credit)) ||
      course.meetings.some(value => !meeting(value))) return null;
    count += Math.max(1, course.meetings.length);
    if (count > PU_TIMETABLE_MAX_ROWS) return null;
    courses.push({ code: course.code, name: course.name,
      ...(isCourseCredit(course.credit) ? { credit: course.credit } : {}),
      meetings: [...new Map((course.meetings as PuTimetableMeeting[]).map(item => [JSON.stringify(item), { ...item }])).values()] });
  }
  return { kind: 'pu-timetable', ownerUid: value.ownerUid, schoolId: 'pu', revision: value.revision,
    expiresAt: value.expiresAt, fetchedAt: value.fetchedAt, semester: value.semester, courses,
    partial: value.partial || !puTimetableTerm(value.semester) || courses.some(course => !course.meetings.length) };
}

export function decodePuTimetableLoginReceipt(value: unknown): PuTimetableLoginReceipt | null {
  if (!object(value) || !only(value, ['kind', 'token', 'accountId', 'bindingRevision', 'expiresAt']) ||
    value.kind !== 'pu-timetable-login' || typeof value.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.token) ||
    typeof value.accountId !== 'string' || !/^pa_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.accountId) ||
    typeof value.bindingRevision !== 'string' || !PU_TIMETABLE_REVISION.test(value.bindingRevision) ||
    !isPuTimetableInstant(value.expiresAt)) return null;
  return { kind: 'pu-timetable-login', token: value.token, accountId: value.accountId,
    bindingRevision: value.bindingRevision, expiresAt: value.expiresAt };
}

const importState = (value: unknown): value is 'saved' | 'missing' => value === 'saved' || value === 'missing';
const importCount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function decodePuLoginImportSummary(value: unknown): PuLoginImportSummary | null {
  if (!object(value) || !only(value, ['timetable', 'courseCount', 'creditAudit', 'gradeHistory', 'gradeCount']) ||
    !importState(value.timetable) || !importState(value.creditAudit) || !importState(value.gradeHistory) ||
    !importCount(value.courseCount, PU_TIMETABLE_MAX_ROWS) || !importCount(value.gradeCount, PU_LOGIN_IMPORT_MAX_GRADES) ||
    (value.timetable === 'missing' && value.courseCount !== 0) ||
    (value.gradeHistory === 'missing' && value.gradeCount !== 0)) return null;
  return {
    timetable: value.timetable as 'saved' | 'missing', courseCount: value.courseCount as number,
    creditAudit: value.creditAudit as 'saved' | 'missing',
    gradeHistory: value.gradeHistory as 'saved' | 'missing', gradeCount: value.gradeCount as number,
  };
}

export function decodePuTimetableLoginClaimResult(value: unknown): PuTimetableLoginClaimResult | null {
  if (!object(value) || !only(value, ['kind', 'ownerUid', 'schoolId', 'connection', 'snapshot', 'imported']) ||
    value.kind !== 'pu-timetable-login-result' || value.schoolId !== 'pu' || !text(value.ownerUid, 128)) return null;
  const connection = decodePuTimetableConnection(value.connection);
  const snapshot = value.snapshot === null ? null : decodePuTimetableSnapshot(value.snapshot);
  if (!connection || connection.ownerUid !== value.ownerUid ||
    (value.snapshot !== null && (!snapshot || snapshot.ownerUid !== value.ownerUid || !connection.connected ||
      snapshot.revision !== connection.revision || snapshot.expiresAt !== connection.expiresAt))) return null;
  const imported = value.imported === undefined ? undefined : decodePuLoginImportSummary(value.imported);
  if (imported === null) return null;
  // The summary must describe this exact response, not a different read.
  if (imported && ((imported.timetable === 'saved') !== (snapshot !== null) ||
    imported.courseCount !== (snapshot?.courses.length ?? 0))) return null;
  return { kind: 'pu-timetable-login-result', ownerUid: value.ownerUid, schoolId: 'pu', connection, snapshot,
    ...(imported ? { imported } : {}) };
}

/** Display only: these records never carry school memberships, grants or action targets. */
export function puTimetableToRecords(snapshot: PuTimetableSnapshot): PersonalImportRecord[] {
  const term = puTimetableTerm(snapshot.semester) ?? { academicYear: '', semester: '' };
  const records = new Map<string, PersonalImportRecord>();
  for (const course of snapshot.courses) {
    for (const time of course.meetings.length ? course.meetings : [null]) {
      const id = `auto-pu-ecampus-${sha256(JSON.stringify([snapshot.semester, course.code, course.name, time]))}`;
      records.set(id, { id, kind: 'timetable', title: course.name, schoolId: 'pu', ...term,
        courseCode: course.code, ...(isCourseCredit(course.credit) ? { credits: course.credit } : {}),
        ...(time ?? {}), source: { type: 'file', name: 'E 校園', line: 1, rawText: '' },
        batchId: 'pu-ecampus', importedAt: snapshot.fetchedAt });
    }
  }
  return [...records.values()];
}

/** Persisted rows are untrusted input and accept only this display projection. */
export function decodePuTimetableRecords(value: unknown, semester: string | null): PersonalImportRecord[] | null {
  if (!Array.isArray(value) || value.length > PU_TIMETABLE_MAX_ROWS) return null;
  const term = puTimetableTerm(semester) ?? { academicYear: '', semester: '' };
  const result: PersonalImportRecord[] = [];
  for (const row of value) {
    if (!object(row) || !only(row, ['id', 'kind', 'title', 'schoolId', 'academicYear', 'semester', 'courseCode', 'credits',
      'dayOfWeek', 'startPeriod', 'endPeriod', 'startTime', 'endTime', 'location', 'source', 'batchId', 'importedAt']) ||
      typeof row.id !== 'string' || !/^auto-pu-ecampus-[a-f0-9]{64}$/.test(row.id) ||
      row.kind !== 'timetable' || row.schoolId !== 'pu' || row.academicYear !== term.academicYear || row.semester !== term.semester ||
      !text(row.title, 300) || !text(row.courseCode, 100) || row.batchId !== 'pu-ecampus' || !isPuTimetableInstant(row.importedAt) ||
      (row.credits !== undefined && !isCourseCredit(row.credits)) ||
      !object(row.source) || !only(row.source, ['type', 'name', 'line', 'rawText']) ||
      row.source.type !== 'file' || row.source.name !== 'E 校園' || row.source.line !== 1 || row.source.rawText !== '') return null;
    const keys = ['dayOfWeek', 'startPeriod', 'endPeriod', 'startTime', 'endTime', 'location'];
    if (keys.some(key => key in row) && !meeting(Object.fromEntries(keys.map(key => [key, row[key]])))) return null;
    result.push({ ...row, source: { ...row.source } } as PersonalImportRecord);
  }
  return result;
}
