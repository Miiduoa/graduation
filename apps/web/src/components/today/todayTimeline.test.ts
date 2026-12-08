import { expect, it } from 'vitest';
import { TODAY_COPY, type TodayClass, type TodayTodo } from '@campus/shared/src/pickNextAction';
import { pickTodayFocus, todayGreeting, todoViewKey } from './todayTimeline';

const at = (time: string) => new Date(`2026-10-25T${time}:00+08:00`);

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
