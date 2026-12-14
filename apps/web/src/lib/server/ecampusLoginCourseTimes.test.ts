// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { matchTimetableCourse } from '@campus/shared/src/courseScheduleMatch';
import {
  createEcampusLoginCourseRead, ecampusCourseName, parseEcampusCourseTable, parseEcampusMeetings,
} from './ecampusLoginCourseTimes';

const COURSE_PAGE = `
<html><body>
<div>班級(Class)：資管三A&#12288;學號(Student No.)：411012345&#12288;姓名(Student Name)：王小明</div>
<div>114學年度 第1學期 選課資料</div>
<table><tr><td>導覽</td></tr></table>
<table>
  <tr><th>選課代號<br>Course Code</th><th>開課班級</th><th>科目名稱 Course</th><th>選別</th><th>學分 Credits</th><th>上課時間/地點</th><th>授課教師</th></tr>
  <tr><td>1234</td><td>資管三A</td><td>資料庫系統Database Systems</td><td>必</td><td>3</td><td>五(Fri)3,4:主顧樓306</td><td>wang@pu.edu.tw</td></tr>
  <tr><td>2345</td><td>資管三A</td><td>統計學Statistics</td><td>必</td><td>3</td><td>一(Mon)2:伯鐸樓101<br>三(Wed)5,6:伯鐸樓101</td><td>lee@pu.edu.tw</td></tr>
  <tr><td>3456</td><td>通識</td><td>服務學習Service Learning</td><td>必</td><td>0</td><td></td><td>chen@pu.edu.tw</td></tr>
  <tr><td>4567</td><td>資管三A</td><td>專題Project</td><td>必</td><td>2</td><td>二(Tue)1,3:主顧樓201</td><td>lin@pu.edu.tw</td></tr>
</table>
<script>document.write('115學年度 第2學期')</script>
</body></html>`;

it('reads one or more meetings in the e-campus format', () => {
  expect(parseEcampusMeetings('五(Fri)3,4:主顧樓306')).toEqual([
    { dayOfWeek: 5, startTime: '10:10', endTime: '12:00', location: '主顧樓306' },
  ]);
  expect(parseEcampusMeetings('一(Mon)2:伯鐸樓101 三（Wed）5，6：伯鐸樓101')).toEqual([
    { dayOfWeek: 1, startTime: '09:10', endTime: '10:00', location: '伯鐸樓101' },
    { dayOfWeek: 3, startTime: '13:10', endTime: '15:00', location: '伯鐸樓101' },
  ]);
  expect(parseEcampusMeetings('日(Sun)1')).toEqual([{ dayOfWeek: 0, startTime: '08:10', endTime: '09:00' }]);
  // Periods with a gap are two slots, not one long block.
  expect(parseEcampusMeetings('二(Tue)1,3')).toEqual([
    { dayOfWeek: 2, startTime: '08:10', endTime: '09:00' },
    { dayOfWeek: 2, startTime: '10:10', endTime: '11:00' },
  ]);
});

it('gives no time when any part of the text is unclear', () => {
  for (const raw of ['', '另訂', '五(Mon)3:主顧樓', '五(Fri)14:主顧樓', '見公告 五(Fri)3', '五(Fri)3:A;B']) {
    expect(parseEcampusMeetings(raw)).toBeNull();
  }
});

it('reads the term and each course with a time from the course page', () => {
  expect(parseEcampusCourseTable(COURSE_PAGE)).toEqual({
    academicYear: 114,
    semester: 1,
    courses: [
      { name: '資料庫系統', code: '1234', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00', location: '主顧樓306' }] },
      { name: '統計學', code: '2345', slots: [
        { dayOfWeek: 1, startTime: '09:10', endTime: '10:00', location: '伯鐸樓101' },
        { dayOfWeek: 3, startTime: '13:10', endTime: '15:00', location: '伯鐸樓101' },
      ] },
      { name: '專題', code: '4567', slots: [
        { dayOfWeek: 2, startTime: '08:10', endTime: '09:00', location: '主顧樓201' },
        { dayOfWeek: 2, startTime: '10:10', endTime: '11:00', location: '主顧樓201' },
      ] },
    ],
  });
});

it('keeps the English letters inside a Chinese course name and drops only the English name after it', () => {
  expect(ecampusCourseName('資料結構Data Structures')).toBe('資料結構');
  expect(ecampusCourseName('生成式AI應用Applications of Generative AI')).toBe('生成式AI應用');
  expect(ecampusCourseName('進階Python程式設計Advanced Python Programming')).toBe('進階Python程式設計');
  expect(ecampusCourseName('企業ERP管理Enterprise Resource Planning')).toBe('企業ERP管理');
  expect(ecampusCourseName('AI導論Introduction to AI')).toBe('AI導論');
  expect(ecampusCourseName('會計學(I)Accounting (I)')).toBe('會計學(I)');
  expect(ecampusCourseName('微積分（二）Calculus (II)')).toBe('微積分（二）');
  expect(ecampusCourseName('生成式AI應用')).toBe('生成式AI應用');
  expect(ecampusCourseName('English Conversation')).toBe('English Conversation');
});

it('keeps letters that end a Chinese course name, with or without an English name after them', () => {
  expect(ecampusCourseName('會計學II')).toBe('會計學II');
  expect(ecampusCourseName('資料分析SQL')).toBe('資料分析SQL');
  expect(ecampusCourseName('英文A')).toBe('英文A');
  expect(ecampusCourseName('程式設計C++')).toBe('程式設計C++');
  expect(ecampusCourseName('會計學IIAccounting II')).toBe('會計學II');
  expect(ecampusCourseName('資料分析SQLData Analysis with SQL')).toBe('資料分析SQL');
  expect(ecampusCourseName('英文AEnglish A')).toBe('英文A');
  expect(ecampusCourseName('程式設計C++Programming in C++')).toBe('程式設計C++');
});

it('matches a mixed Chinese and English course by its whole name, not by a cut-off part', () => {
  const page = COURSE_PAGE.replace('資料庫系統Database Systems', '生成式AI應用Applications of Generative AI');
  const timetable = parseEcampusCourseTable(page)!.courses;
  expect(timetable.map(course => course.name)).toContain('生成式AI應用');
  expect(matchTimetableCourse({ name: '生成式AI應用' }, timetable)?.code).toBe('1234');
  expect(matchTimetableCourse({ name: '生成式', code: '9999' }, timetable)).toBeNull();
});

it('returns nothing for a page without a term or a course table', () => {
  expect(parseEcampusCourseTable(COURSE_PAGE.replace('114學年度 第1學期', ''))).toBeNull();
  expect(parseEcampusCourseTable('<div>114學年度 第1學期</div><table><tr><td>x</td></tr></table>')).toBeNull();
});

function gateway(result: { studentId?: string; coursePage?: string } | Error) {
  return {
    loginStudent: vi.fn(async (...args: unknown[]) => {
      void args;
      if (result instanceof Error) throw result;
      return { cookies: { PHPSESSID: 'never-kept' }, ...result };
    }),
    loginStudentTimetable: vi.fn(async () => {
      throw new Error('login must not open the timetable connection');
    }),
  };
}

const input = () => ({
  account: 's411012345', password: 'typed-password', profileUserNo: '411012345',
  signal: new AbortController().signal,
});

it('reads the course page once with the typed account and keeps only the times', async () => {
  const campus = gateway({ studentId: '411012345', coursePage: COURSE_PAGE });
  const result = await createEcampusLoginCourseRead({ gateway: campus })(input());
  expect(result?.courses.map(course => course.code)).toEqual(['1234', '2345', '4567']);
  expect(campus.loginStudent).toHaveBeenCalledTimes(1);
  expect(campus.loginStudent.mock.calls[0]?.slice(0, 2)).toEqual(['s411012345', 'typed-password']);
  expect(campus.loginStudent.mock.calls[0]?.[2]).toMatchObject({ coursePage: true });
  expect(campus.loginStudentTimetable).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toMatch(/typed-password|never-kept|411012345|s411012345/);
});

it('drops the times when the course page belongs to someone other than the TronClass profile', async () => {
  const read = createEcampusLoginCourseRead({ gateway: gateway({ studentId: '411099999', coursePage: COURSE_PAGE }) });
  await expect(read(input())).resolves.toBeNull();
  const noNumber = createEcampusLoginCourseRead({ gateway: gateway({ coursePage: COURSE_PAGE }) });
  await expect(noNumber(input())).resolves.toBeNull();
});

it('never throws: a failed e-campus login only means no times', async () => {
  const read = createEcampusLoginCourseRead({ gateway: gateway(new Error('學號或密碼錯誤')) });
  await expect(read(input())).resolves.toBeNull();
  const campus = gateway({ studentId: '411012345', coursePage: COURSE_PAGE });
  const teacher = createEcampusLoginCourseRead({ gateway: campus });
  await expect(teacher({ ...input(), profileUserNo: 'changyi' })).resolves.toBeNull();
  expect(campus.loginStudent).not.toHaveBeenCalled();
  const stopped = new AbortController();
  stopped.abort();
  await expect(teacher({ ...input(), signal: stopped.signal })).resolves.toBeNull();
  expect(campus.loginStudent).not.toHaveBeenCalled();
});
