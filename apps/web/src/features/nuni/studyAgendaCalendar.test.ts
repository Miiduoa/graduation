import { describe, expect, it } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import {
  buildStudyCalendar,
  studyCalendarCandidates,
  studyCalendarKey,
  studyCalendarTaskUrl,
  studyDeadline,
  serializeStudyCalendar,
} from '@campus/shared/src/studyAgendaCalendar';

const task = (overrides: Partial<NuniStudyTask> = {}): NuniStudyTask => ({
  id: 'a',
  courseId: 'c',
  courseTitle: '中文課程',
  title: '期末報告',
  kind: 'assignment',
  state: 'open',
  dueAt: '2026-11-02T00:30:00+08:00',
  submittedAt: null,
  feedback: null,
  reviewedAt: null,
  ...overrides,
});

it('exports only exact revision-bound school homework URLs and rejects credentials or ambiguous selectors', () => {
  const allowed = `https://nuni.tw/tronclass?campus=pu&courseId=41&homeworkId=1&revision=${'a'.repeat(32)}`;
  const event = { key: 'school-task', kind: 'assignment' as const, title: '報告', courseTitle: '資料庫',
    dueAt: '2026-11-02T00:30:00+08:00', taskUrl: allowed };
  expect(serializeStudyCalendar([event]).replace(/\r\n /g, '')).toContain(`URL:${allowed}`);
  for (const taskUrl of [
    allowed.replace('https://nuni.tw', 'https://other.example'),
    allowed.replace('https://nuni.tw', 'https://user:secret@nuni.tw'),
    allowed.replace(`&revision=${'a'.repeat(32)}`, ''),
    `${allowed}&courseId=42`, `${allowed}&token=secret`, `${allowed}#work`,
    allowed.replace('courseId=41', 'courseId=0'),
    allowed.replace('homeworkId=1', 'homeworkId=9007199254740993'),
    'https://nuni.tw/classroom?campus=pu',
  ]) expect(() => serializeStudyCalendar([{ ...event, taskUrl }])).toThrow('課程連結無法匯出');
});

describe('未繳期限快照', () => {
  it('excludes submitted, uncertain receipts, closed, missing and invalid deadlines; deduplicates identities', () => {
    const valid = task();
    expect(
      studyCalendarCandidates([
        valid,
        valid,
        task({ submittedAt: 'bad' }),
        task({ submittedAt: '2026-11-01T00:00:00Z' }),
        task({ state: 'closed' }),
        task({ dueAt: null }),
        task({ dueAt: '2026-11-02' }),
        task({ dueAt: '2026-02-30T12:00:00Z' }),
      ]),
    ).toEqual([valid]);
  });
  it('interprets explicit offsets and Taiwan wall times independently of host timezone', () => {
    const expected = Date.parse('2026-11-01T16:30:00Z');
    expect(studyDeadline(task())).toBe(expected);
    expect(studyDeadline(task({ dueAt: '2026-11-02T00:30' }))).toBe(expected);
    expect(studyDeadline(task({ dueAt: '2026-11-01T16:30:00Z' }))).toBe(expected);
    expect(studyDeadline(task({ dueAt: 'next Monday' }))).toBeNull();
  });
  it('exports only chosen eligible tasks with stable distinct identities and exact UTC times', () => {
    const assignment = task();
    const quiz = task({ kind: 'quiz' });
    const selected = [studyCalendarKey(assignment), studyCalendarKey(quiz)];
    const content = buildStudyCalendar(
      [assignment, quiz],
      selected,
      new Date('2026-11-01T00:00:00Z'),
    );
    expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(content).toContain('DTSTART:20261101T163000Z');
    expect(content).toContain('DTEND:20261101T163000Z');
    expect(content).toContain('UID:study-c:assignment:a@nuni.tw');
    expect(content).toContain('UID:study-c:quiz:a@nuni.tw');
    expect(content).toContain('URL:https://nuni.tw/classroom/course/c?view=quizzes#quiz-a');
    expect(buildStudyCalendar([assignment], selected, new Date('2026-12-01T00:00:00Z'))).toContain(
      'UID:study-c:assignment:a@nuni.tw',
    );
    expect(() => buildStudyCalendar([task({ submittedAt: 'now' })], selected)).toThrow();
    expect(() => buildStudyCalendar([assignment], [])).toThrow();
  });
  it('escapes text and folds Chinese without breaking UTF-8 or injecting properties', () => {
    const item = task({ title: '報告,測驗;\\\r\nURL:secret' + '中文'.repeat(50) });
    const content = buildStudyCalendar([item], [studyCalendarKey(item)]);
    expect(content.replace(/\r\n /g, '')).toContain('報告\\,測驗\\;\\\\\\nURL:secret');
    expect(content).not.toContain('\r\nURL:secret');
    for (const line of content.split('\r\n'))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const url = new URL(studyCalendarTaskUrl(task({ courseId: 'c?token=secret', id: 'a\r\nX:1' })));
    expect([...url.searchParams.keys()]).toEqual(['view']);
    expect(url.hash).toContain('%0D%0A');
  });

  it('refuses an inexact deadline or non-classroom destination in a read-only export event', () => {
    const event = { key: 'school:pu:41:homework:1', title: '報告', courseTitle: '資料庫', kind: 'assignment' as const,
      dueAt: '2026-11-02T00:30:00+08:00', taskUrl: 'https://nuni.tw/classroom/school/41?campus=pu&homework=1' };
    expect(() => serializeStudyCalendar([{ ...event, dueAt: '2026-11-02' }])).toThrow();
    for (const taskUrl of ['https://outside.example/classroom/school/41', 'https://nuni.tw@outside.example/classroom/', 'https://token@ nuni.tw/classroom/', 'https://nuni.tw/auth/platform/campus']) {
      expect(() => serializeStudyCalendar([{ ...event, taskUrl }])).toThrow();
    }
  });
});
