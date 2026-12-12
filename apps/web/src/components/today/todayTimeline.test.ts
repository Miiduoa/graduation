import { expect, it } from 'vitest';
import { TODAY_COPY, type TodayClass, type TodayTodo } from '@campus/shared/src/pickNextAction';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { pickTodayFocus, todayEvents, todayGreeting, todoViewKey } from './todayTimeline';

const at = (time: string) => new Date(`2026-10-25T${time}:00+08:00`);

it('uses Taipei calendar boundaries, validates dates and excludes other campuses and ended events', () => {
  const make = (id: string, changes: Partial<PersonalImportRecord>): PersonalImportRecord => ({
    id,
    kind: 'events',
    schoolId: 'pu',
    title: id,
    date: '2026-10-24',
    endDate: '2026-10-25',
    startTime: '23:00',
    endTime: '02:00',
    academicYear: '',
    semester: '',
    batchId: 'test',
    importedAt: at('00:00').toISOString(),
    source: { type: 'paste', line: 1, rawText: '' },
    ...changes,
  });
  const allDay = { allDay: true, startTime: undefined, endTime: undefined };
  const records = [
    make('overnight', {}),
    make('past', { endTime: '01:00' }),
    make('midnight', { endTime: '00:00' }),
    make('exclusive', allDay),
    make('multi', { ...allDay, endDate: '2026-10-26' }),
    make('day', { ...allDay, date: '2026-10-25', endDate: undefined }),
    make('other', { schoolId: 'ntu' }),
    make('bad', { startTime: '29:00' }),
    make('tomorrow', { date: '2026-10-26', endDate: '2026-10-27' }),
  ];
  const events = todayEvents(records, 'pu', new Date('2026-10-24T17:00:00Z'));
  expect(events.map((event) => event.id)).toEqual(['multi', 'overnight', 'day']);
  expect(events[1].endAt).toBe(at('02:00').getTime());
  expect(events[0].endAt).toBe(events[2].endAt);
  expect(todayEvents(records, 'pu', new Date(NaN))).toEqual([]);
});

const lesson: TodayClass = {
  id: 'class-db',
  title: '資料庫系統',
  location: '管理大樓 M302',
  courseId: 'cs-db',
  startAt: at('10:10').getTime(),
  endAt: at('12:00').getTime(),
};

const work: TodayTodo = {
  id: 'hw-3',
  title: '作業三',
  courseName: '資料庫系統',
  courseId: 'cs-db',
  dueAt: at('23:59').getTime(),
  href: '/course/cs-db#assignment-hw-3',
};

it('greets by the Taipei wall clock', () => {
  expect(todayGreeting(at('05:00'))).toBe('早安');
  expect(todayGreeting(at('10:59'))).toBe('早安');
  expect(todayGreeting(at('11:00'))).toBe('午安');
  expect(todayGreeting(at('17:59'))).toBe('午安');
  expect(todayGreeting(at('18:00'))).toBe('晚安');
  expect(todayGreeting(at('02:00'))).toBe('晚安');
  // The same instant read from a UTC server is still evening in Taipei.
  expect(todayGreeting(new Date('2026-10-25T11:00:00Z'))).toBe('晚安');
});

it('focuses an imminent class with its state', () => {
  const focus = pickTodayFocus([lesson], [work], at('09:50'), { includeWork: true });
  expect(focus).toMatchObject({ kind: 'class', label: TODAY_COPY.nextClass, state: 'next' });
  const ongoing = pickTodayFocus([lesson], [work], at('10:30'), { includeWork: true });
  expect(ongoing).toMatchObject({ kind: 'class', label: '上課中', state: 'ongoing' });
});

it('focuses due work by its deadline and keeps the original identity', () => {
  const focus = pickTodayFocus([], [work], at('09:00'), { includeWork: true });
  expect(focus).toMatchObject({ kind: 'todo', label: TODAY_COPY.dueToday, key: todoViewKey(work) });
  const overdue = pickTodayFocus([], [{ ...work, dueAt: at('08:00').getTime() }], at('09:00'), {
    includeWork: true,
  });
  expect(overdue).toMatchObject({ kind: 'todo', label: TODAY_COPY.overdue, overdue: true });
});

it('never offers work to a guest and reports a finished day honestly', () => {
  expect(pickTodayFocus([], [work], at('09:00'), { includeWork: false })).toEqual({
    kind: 'none',
    finished: false,
  });
  expect(pickTodayFocus([lesson], [], at('13:00'), { includeWork: true })).toEqual({
    kind: 'none',
    finished: true,
  });
});
