import { describe, expect, it } from 'vitest';
import { decodeTronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { decodeTronClassCourseExams } from '@campus/shared/src/tronClassCourseExams';
import { decodeTronClassOtherActivities } from '@campus/shared/src/tronClassOtherActivities';
import { tcBuildExamViewUrl, tcBuildScoreUrl } from '@campus/shared/src/tronClassCourseLinks';
import { isTronClassLoginSchoolOrigin, tronClassListedOriginOf } from '@campus/shared/src/tronClassLoginSchools';
import { safeTronClassHref, tronClassUploadKey } from './tronClassIntegrationClient';

const PU = 'https://tronclass.pu.edu.tw';
const THU = 'https://ilearn.thu.edu.tw';

describe('各校 TronClass 連結', () => {
  it('只認清單上學校的 TronClass 網址，而且要完全一致', () => {
    expect(isTronClassLoginSchoolOrigin(PU)).toBe(true);
    expect(isTronClassLoginSchoolOrigin(THU)).toBe(true);
    for (const origin of ['https://example.edu.tw', `${THU}/`, 'http://ilearn.thu.edu.tw', 'https://ILEARN.thu.edu.tw', '', null, 1]) {
      expect(isTronClassLoginSchoolOrigin(origin)).toBe(false);
    }
    expect(tronClassListedOriginOf(`${THU}/course/7/content`, '/course/7/content')).toBe(THU);
    for (const href of [`${THU}/course/8/content`, `${THU}/course/7/content?x=1`, `https://user@ilearn.thu.edu.tw/course/7/content`,
      `${THU}:444/course/7/content`, 'https://example.edu.tw/course/7/content', null]) {
      expect(tronClassListedOriginOf(href, '/course/7/content')).toBeNull();
    }
    expect(tronClassListedOriginOf(`${THU}course/7/content`, 'course/7/content')).toBeNull();
  });

  it('網站只開清單上學校的 TronClass 連結', () => {
    expect(safeTronClassHref(`${THU}/course/7/content`)).toBe(`${THU}/course/7/content`);
    expect(safeTronClassHref(`${PU}/course/7/content`)).toBe(`${PU}/course/7/content`);
    expect(safeTronClassHref('https://example.edu.tw/course/7/content')).toBeNull();
    expect(safeTronClassHref('https://user:pw@ilearn.thu.edu.tw/course/7/content')).toBeNull();
  });

  it('只有靜宜的附件交給網站下載，別校附件留在原校頁面', () => {
    expect(tronClassUploadKey(`${PU}/api/uploads/material-key/blob`)).toBe('material-key');
    expect(tronClassUploadKey(`${THU}/api/uploads/material-key/blob`)).toBeNull();
    expect(safeTronClassHref(`${THU}/api/uploads/material-key/blob`)).toBe(`${THU}/api/uploads/material-key/blob`);
    for (const href of [
      `${PU}/api/uploads/material-key/blob?x=1`, `${PU}/api/uploads/material-key/blob#a`,
      `${PU}/api/uploads/a%2Fb/blob`, `${PU}/api/uploads/material-key`, `${PU}/course/1/content`,
      'https://evil.example/api/uploads/material-key/blob', `${PU}.evil.example/api/uploads/material-key/blob`,
      '', null, undefined,
    ]) expect(tronClassUploadKey(href)).toBeNull();
  });

  it('成績、測驗連結用連線學校的網址，舊呼叫維持靜宜', () => {
    expect(tcBuildScoreUrl(7)).toBe(`${PU}/course/7/score#/`);
    expect(tcBuildScoreUrl(7, THU)).toBe(`${THU}/course/7/score#/`);
    expect(tcBuildExamViewUrl(7, 9, THU)).toBe(`${THU}/course/7/content#/exam/9`);
  });

  const course = (id: number, origin: string) => ({ id, name: '資料庫', code: 'CS01', teachers: ['王老師'], semester: '115-1',
    status: 'ongoing', href: `${origin}/course/${id}/content` });
  const index = (courses: unknown[]) => ({ kind: 'course-index', revision: 'a'.repeat(32), fetchedAt: '2026-12-04T00:00:00.000Z',
    courses, errors: [], partial: false });

  it('課程清單接受別校連結，但一份清單只能來自同一間學校', () => {
    const thu = index([course(1, THU), course(2, THU)]);
    expect(decodeTronClassCourseIndex(thu)).toEqual(thu);
    expect(decodeTronClassCourseIndex(index([course(1, PU), course(2, PU)]))).not.toBeNull();
    expect(decodeTronClassCourseIndex(index([course(1, THU), course(2, PU)]))).toBeNull();
    expect(decodeTronClassCourseIndex(index([course(1, 'https://example.edu.tw')]))).toBeNull();
    expect(decodeTronClassCourseIndex(index([{ ...course(1, THU), href: `${THU}/course/2/content` }]))).toBeNull();
  });

  it.each([PU, THU])('保留已開放學校 %s 的週末日期課，仍檢查日期與已讀範圍', (origin) => {
    const meeting = { date: '2026-12-20', startTime: '09:10', endTime: '12:00', location: '教室 A' };
    const row = { ...course(1, origin), datedMeetings: [meeting],
      scheduleWindow: { startDate: '2026-12-14', endDate: '2026-12-27' } };
    const valid = index([row]);
    expect(decodeTronClassCourseIndex(valid)).toEqual(valid);
    for (const date of ['2026-12-28', '2026-02-30']) {
      expect(decodeTronClassCourseIndex(index([{ ...row, datedMeetings: [{ ...meeting, date }] }]))).toBeNull();
    }
  });

  const exam = (id: number, origin: string) => ({ id, courseId: 7, courseName: '資料庫', title: `小考 ${id}`, kind: 'exam',
    opensAt: null, closesAt: null, window: 'unknown', attempted: null, attempts: null, score: null,
    scoreStatus: 'unread', href: `${origin}/course/7/content` });
  const exams = (rows: unknown[]) => ({ kind: 'course-exams', revision: 'b'.repeat(32), fetchedAt: '2026-12-04T00:00:00.000Z',
    courseId: 7, exams: rows, partial: false });

  it('測驗清單接受別校連結，但不接受混了兩間學校或不在清單上的網址', () => {
    expect(decodeTronClassCourseExams(exams([exam(1, THU), exam(2, THU)]), 7)?.exams.map(row => row.href))
      .toEqual([`${THU}/course/7/content`, `${THU}/course/7/content`]);
    expect(decodeTronClassCourseExams(exams([exam(1, THU), exam(2, PU)]), 7)).toBeNull();
    expect(decodeTronClassCourseExams(exams([exam(1, 'https://example.edu.tw')]), 7)).toBeNull();
  });

  it('其他活動接受別校連結，但不接受混了兩間學校或不在清單上的網址', () => {
    const row = (id: number, origin: string) => ({ id, courseId: 7, title: '討論區', type: 'forum', href: `${origin}/course/7/content` });
    expect(decodeTronClassOtherActivities([row(1, THU), row(2, THU)], { courseIds: [7] })).toHaveLength(2);
    expect(decodeTronClassOtherActivities([row(1, THU), row(2, PU)], { courseIds: [7] })).toBeNull();
    expect(decodeTronClassOtherActivities([row(1, 'https://example.edu.tw')], { courseIds: [7] })).toBeNull();
  });
});
