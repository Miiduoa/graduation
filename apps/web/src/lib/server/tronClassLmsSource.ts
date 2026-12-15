import * as tronClassScraper from '../../../../../backend/functions/tronClassScraper.js';
import {
  classifySchoolReadError,
  schoolHttpStatus,
  type SchoolReadErrorKind,
} from '@campus/shared/src/puLmsReadonly';
import { getTronClassLoginSchool, isTronClassLoginSchoolId, PU_TRONCLASS_LOGIN_SCHOOL } from '@campus/shared/src/tronClassLoginSchools';
import { createPuRelayFetch } from './puEdgeRelay';
import { installCampusRelayFetch, readCampusHttpSetter } from './puCampusRelayInstall';

installCampusRelayFetch(readCampusHttpSetter(tronClassScraper), createPuRelayFetch());

export type LmsReadOk<T> = { ok: true; value: T };
export type LmsReadFail = { ok: false; status: number | null };
export type LmsReadResult<T> = LmsReadOk<T> | LmsReadFail;

export type LmsReadOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type LmsHomeworkPage = {
  homework_activities: unknown[];
  total: number | null;
  page?: number | string | null;
  page_size?: number | string | null;
};

export type LmsReadonlySource = {
  fetchCourses: (
    cookies: Record<string, string>,
    options: { userId?: number; status: 'ongoing' | 'upcoming' | 'ended'; includeSchedule?: boolean },
    readOptions?: LmsReadOptions,
  ) => Promise<unknown>;
  fetchHomeworkPage: (
    cookies: Record<string, string>,
    courseId: number,
    page: number,
    pageSize: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<LmsHomeworkPage>>;
  fetchHomeworkActivity?: (
    cookies: Record<string, string>,
    activityId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  /** Fixed course HTML, for positive server-rendered enrollment evidence only. */
  fetchCoursePage?: (
    cookies: Record<string, string>,
    courseId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<string>>;
  fetchStudentSubmissionList?: (
    cookies: Record<string, string>,
    activityId: number,
    studentId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  /** The school derives group membership from the current session. */
  fetchMyHomeworkGroup?: (
    cookies: Record<string, string>, groupSetId: number, readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  fetchGroupSubmissionList?: (
    cookies: Record<string, string>, activityId: number, groupId: number, readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  /** Individual student permission records, read only from the bound identity. */
  fetchStudentMakeUpRecord?: (
    cookies: Record<string, string>,
    activityId: number,
    studentId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  fetchStudentResubmitRecord?: (
    cookies: Record<string, string>,
    activityId: number,
    studentId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  /** The school session selects the student; publication is checked by the reader. */
  fetchCourseSelfScore?: (
    cookies: Record<string, string>, courseId: number, readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  fetchCourseScoreSettings?: (
    cookies: Record<string, string>, courseId: number, readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
  fetchActivities: (
    cookies: Record<string, string>,
    courseId: number,
    query: '' | 'sub_course_id=0' | 'type=courseware_activity',
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown[]>>;
  fetchCourseAnnouncements: (
    cookies: Record<string, string>,
    courseId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown[]>>;
  fetchSiteAnnouncements: (cookies: Record<string, string>, readOptions?: LmsReadOptions) => Promise<LmsReadResult<unknown[]>>;
  /** Course exam list. Read-only: never starts, saves or submits an attempt. */
  fetchExams?: (
    cookies: Record<string, string>,
    courseId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown[]>>;
  /** The bound student's own attempts and score for one exam. */
  fetchExamSubmissions?: (
    cookies: Record<string, string>,
    examId: number,
    readOptions?: LmsReadOptions,
  ) => Promise<LmsReadResult<unknown>>;
};

async function wrapRead<T>(run: () => Promise<T>): Promise<LmsReadResult<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (classifySchoolReadError(error) === 'session') throw error;
    return { ok: false, status: schoolHttpStatus(error) };
  }
}

export function sessionKind(error: unknown): SchoolReadErrorKind {
  return classifySchoolReadError(error);
}

export const tronClassLmsReadonlySource: LmsReadonlySource = {
  fetchCourses: (cookies, options, readOptions) =>
    tronClassScraper.tcFetchCourses(cookies, {
      ...options,
      status: options.status,
    }, readOptions),
  fetchHomeworkPage: (cookies, courseId, page, pageSize, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchHomeworkActivitiesPage(cookies, courseId, page, pageSize, readOptions)),
  fetchHomeworkActivity: (cookies, activityId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchHomeworkActivityStrict(cookies, activityId, readOptions)),
  fetchCoursePage: (cookies, courseId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchCoursePageForAuthorization(cookies, courseId, readOptions)),
  fetchStudentSubmissionList: (cookies, activityId, studentId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchStudentHomeworkSubmissionList(cookies, activityId, studentId, readOptions)),
  fetchMyHomeworkGroup: (cookies, groupSetId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchMyHomeworkGroup(cookies, groupSetId, readOptions)),
  fetchGroupSubmissionList: (cookies, activityId, groupId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchGroupHomeworkSubmissionList(cookies, activityId, groupId, readOptions)),
  fetchStudentMakeUpRecord: (cookies, activityId, studentId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchStudentMakeUpHomeworkRecord(cookies, activityId, studentId, readOptions)),
  fetchStudentResubmitRecord: (cookies, activityId, studentId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchStudentResubmitHomeworkRecord(cookies, activityId, studentId, readOptions)),
  fetchCourseSelfScore: (cookies, courseId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchSelfScoreStrict(cookies, courseId, readOptions)),
  fetchCourseScoreSettings: (cookies, courseId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchAnnounceScoreSettingsStrict(cookies, courseId, readOptions)),
  fetchActivities: (cookies, courseId, query, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchActivitiesRaw(cookies, courseId, query, readOptions)),
  fetchCourseAnnouncements: (cookies, courseId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchCourseAnnouncementsStrict(cookies, courseId, readOptions)),
  fetchSiteAnnouncements: (cookies, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchAnnouncementsStrict(cookies, readOptions)),
  fetchExams: (cookies, courseId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchExamsStrict(cookies, courseId, readOptions)),
  fetchExamSubmissions: (cookies, examId, readOptions) =>
    wrapRead(() => tronClassScraper.tcFetchExamSubmissionsStrict(cookies, examId, readOptions)),
};

const schoolSources = new Map<string, LmsReadonlySource>([[PU_TRONCLASS_LOGIN_SCHOOL.schoolId, tronClassLmsReadonlySource]]);

/**
 * 依連線的學校讀該校 TronClass。網址只從學校清單來，不收外部傳入的網址；
 * 每次讀取都在該校網址下跑完（含 await 之後），靜宜沿用原本的來源。
 */
export function tronClassLmsReadonlySourceFor(schoolId: string): LmsReadonlySource {
  if (!isTronClassLoginSchoolId(schoolId)) throw new Error('TronClass school is not listed');
  const cached = schoolSources.get(schoolId);
  if (cached) return cached;
  const origin = getTronClassLoginSchool(schoolId)!.lmsOrigin;
  const source = Object.fromEntries(Object.entries(tronClassLmsReadonlySource).map(([name, read]) => [
    name,
    (...args: unknown[]) => tronClassScraper.runWithTronClassOrigin(origin,
      () => (read as (...input: unknown[]) => unknown)(...args)),
  ])) as LmsReadonlySource;
  schoolSources.set(schoolId, Object.freeze(source));
  return source;
}
