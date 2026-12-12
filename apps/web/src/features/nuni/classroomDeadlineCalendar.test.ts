import { describe, expect, it } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { classroomTasks } from './unifiedCoursework';
import { buildClassroomCalendar, classroomCalendarCandidates } from './classroomDeadlineCalendar';

const localTask = (overrides: Partial<NuniStudyTask> = {}): NuniStudyTask => ({
  id: '1', courseId: '41', courseTitle: '資料庫', kind: 'assignment', title: '報告',
  dueAt: '2026-11-02T00:30:00+08:00', state: 'open', submittedAt: null, reviewedAt: null,
  feedback: null, ...overrides,
});
const homework = (overrides: Partial<TronClassHomeworkItem> = {}): TronClassHomeworkItem => ({
  id: 1, courseId: 41, courseName: '資料庫', title: '報告',
  deadline: '2026-11-02T00:30:00+08:00', submitted: false,
  deadlineLabel: '', description: '', href: '', ...overrides,
});
const schoolSnapshot = (items: TronClassHomeworkItem[], overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot => ({
  revision: 'a'.repeat(32), fetchedAt: '2026-11-01T00:00:00Z',
  courses: [{ id: 41, name: '資料庫', code: 'DB', teachers: [], semester: '115-1', status: 'ongoing', href: '', courseRole: 'student' }],
  homework: items, announcements: [], materials: [], errors: [], partial: false, ...overrides,
});
const now = new Date('2026-11-01T00:00:00Z');

describe('unified coursework deadline export', () => {
  it('keeps stable nuni UIDs and distinct school identities even when IDs and titles match', () => {
    const tasks = classroomTasks([localTask()], schoolSnapshot([homework(), homework()]));
    const candidates = classroomCalendarCandidates([...tasks, ...tasks]);
    expect(candidates).toHaveLength(2);
    expect(new Set(candidates.map(item => item.selectionKey)).size).toBe(2);
    const content = buildClassroomCalendar(tasks, candidates.map(item => item.selectionKey), now).replace(/\r\n /g, '');
    expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(content).toContain('UID:study-41:assignment:1@nuni.tw');
    expect(content).toContain('UID:study-school:pu:41:homework:1@nuni.tw');
    expect(content).not.toMatch(/UID:study-school:pu:[a-f0-9]{32}:/);
    expect(content).toContain('來源：nuni');
    expect(content).toContain('來源：靜宜大學 TronClass');
    expect(content).toContain('URL:https://nuni.tw/classroom/course/41?view=assignments#assignment-1');
    expect(content).toContain('URL:https://nuni.tw/classroom/school/41?campus=pu&homework=1&revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    const later = buildClassroomCalendar(tasks, candidates.map(item => item.selectionKey), new Date('2026-12-01T00:00:00Z'));
    expect(later).toContain('UID:study-school:pu:41:homework:1@nuni.tw');
    expect(later.match(/^UID:.+$/gm)).toEqual(content.match(/^UID:.+$/gm));
  });

  it('keeps shipped school UIDs across re-export of the same binding and does not emit duplicates', () => {
    const tasks = classroomTasks([], schoolSnapshot([homework(), homework({ id: 2, title: '另一份' })]));
    const selected = classroomCalendarCandidates(tasks).map(item => item.selectionKey);
    expect(selected).toEqual([
      'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41:homework:1',
      'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41:homework:2',
    ]);
    const first = buildClassroomCalendar(tasks, selected, now);
    const second = buildClassroomCalendar(tasks, selected, new Date('2026-12-01T00:00:00Z'));
    const uids = (content: string) => content.match(/^UID:.+$/gm);
    expect(uids(first)).toEqual([
      'UID:study-school:pu:41:homework:1@nuni.tw',
      'UID:study-school:pu:41:homework:2@nuni.tw',
    ]);
    expect(uids(second)).toEqual(uids(first));
    expect(new Set(uids(first)).size).toBe(2);
    expect(first).not.toMatch(/UID:study-school:pu:[a-f0-9]{32}:/);
  });

  it('treats a rebind as a new selection identity while mapping ICS UIDs to the shipped format', () => {
    const reboundRevision = 'b'.repeat(32);
    const original = classroomTasks([], schoolSnapshot([homework()]));
    const rebound = classroomTasks([], schoolSnapshot([homework()], { revision: reboundRevision }));
    const [originalCandidate] = classroomCalendarCandidates(original);
    const [reboundCandidate] = classroomCalendarCandidates(rebound);
    expect(originalCandidate.selectionKey).toBe('school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41:homework:1');
    expect(reboundCandidate.selectionKey).toBe(`school:pu:${reboundRevision}:41:homework:1`);
    expect(originalCandidate.key).toBe('school:pu:41:homework:1');
    expect(reboundCandidate.key).toBe(originalCandidate.key);
    expect(() => buildClassroomCalendar(rebound, [originalCandidate.selectionKey], now)).toThrow();
    const originalUids = buildClassroomCalendar(original, [originalCandidate.selectionKey], now).match(/^UID:.+$/gm);
    const reboundUids = buildClassroomCalendar(rebound, [reboundCandidate.selectionKey], now).match(/^UID:.+$/gm);
    expect(originalUids).toEqual(['UID:study-school:pu:41:homework:1@nuni.tw']);
    expect(reboundUids).toEqual(originalUids);
    const mixed = buildClassroomCalendar(
      [...original, ...rebound],
      [originalCandidate.selectionKey, reboundCandidate.selectionKey],
      now,
    );
    expect(mixed.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(mixed.match(/^UID:.+$/gm)).toEqual(originalUids);
  });

  it('exports only known pending student work with precise deadlines', () => {
    const snapshot = schoolSnapshot([
      homework(),
      homework({ id: 2, submitted: true }),
      homework({ id: 3, submitted: null }),
      homework({ id: 4, deadline: null, deadlineLabel: '2026/11/02 00:30' }),
      homework({ id: 5, deadline: '2026-11-02' }),
      homework({ id: 6, deadline: '2026-02-30T12:00:00+08:00' }),
      homework({ id: 7, deadline: '明天下午' }),
      homework({ id: 8, courseId: 42 }),
      homework({ id: 9, courseId: 43 }),
      homework({ id: 0 }),
    ]);
    snapshot.courses.push(
      { ...snapshot.courses[0], id: 42, courseRole: 'teacher' },
      { ...snapshot.courses[0], id: 43, courseRole: 'unknown' },
    );
    const tasks = classroomTasks([
      localTask(),
      localTask({ id: 'submitted', submittedAt: '2026-11-01T00:00:00Z' }),
      localTask({ id: 'uncertain', submittedAt: 'invalid-receipt' }),
      localTask({ id: 'closed', state: 'closed' }),
      localTask({ id: 'undated', dueAt: null }),
    ], snapshot);
    expect(classroomCalendarCandidates(tasks).map(item => item.selectionKey)).toEqual([
      'nuni:41:assignment:1', 'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41:homework:1',
    ]);
  });

  it('preserves exact Taiwan instants and past reference deadlines without inventing closing state or duration', () => {
    const tasks = classroomTasks([], schoolSnapshot([
      homework({ deadline: '2026-11-02T00:30' }),
      homework({ id: 2, deadline: '2026-11-01T16:30:00Z' }),
    ]));
    const selected = classroomCalendarCandidates(tasks).map(item => item.selectionKey);
    const content = buildClassroomCalendar(tasks, selected, new Date('2026-12-01T00:00:00Z'));
    expect(content.match(/DTSTART:20261101T163000Z/g)).toHaveLength(2);
    expect(content.match(/DTEND:20261101T163000Z/g)).toHaveLength(2);
    expect(content).not.toMatch(/STATUS:COMPLETED|STATUS:CANCELLED|DURATION:|COMPLETED:/);
  });

  it('rechecks school status and deadline at download time and ignores stale or unselected IDs', () => {
    const initial = classroomTasks([], schoolSnapshot([homework()]));
    const [selected] = classroomCalendarCandidates(initial);
    for (const changed of [homework({ submitted: true }), homework({ submitted: null }), homework({ deadline: null })]) {
      expect(() => buildClassroomCalendar(classroomTasks([], schoolSnapshot([changed])), [selected.selectionKey], now)).toThrow();
    }
    expect(() => buildClassroomCalendar(initial, ['nuni:41:assignment:1'], now)).toThrow();
    const withAnother = classroomTasks([], schoolSnapshot([homework(), homework({ id: 2 })]));
    const content = buildClassroomCalendar(withAnother, [selected.selectionKey], now);
    expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(content).not.toContain('UID:study-school:pu:41:homework:2@nuni.tw');
  });

  it('does not export upstream links, description, credentials or submission data, and escapes task text', () => {
    const tasks = classroomTasks([], schoolSnapshot([homework({
      title: '報告,測驗;\\\r\nURL:secret' + '中文'.repeat(50),
      description: '學號A12345678 grade=99',
      href: 'https://tronclass.example/course/41?token=secret',
    })]));
    const content = buildClassroomCalendar(tasks, classroomCalendarCandidates(tasks).map(item => item.selectionKey), now);
    expect(content).not.toMatch(/學號A12345678|grade=99|token=secret|tronclass\.example|\r\nURL:secret/);
    expect(content.replace(/\r\n /g, '')).toContain('報告\\,測驗\\;\\\\\\nURL:secret');
    for (const line of content.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
