import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StudyWeek } from './StudyWeek';

const scope = { accountId: 'test', schoolId: 'pu', context: 'test' };
const records = ['2026-12-11', '2026-12-13', '2026-12-14'].map((date, i) => ({
  kind: 'events',
  schoolId: 'pu',
  id: 'session' + i,
  batchId: 'session' + i,
  title: '讀書時段' + i,
  date,
  startTime: '14:00',
  endTime: i === 0 ? '15:45' : '15:30',
  allDay: false,
}));
const data = {
  context: { scope: { owner: 'platform:test' }, canPrepareSchoolDraft: true },
  imported: {
    ready: true,
    records: [
      ...records,
      { ...records[0], id: 'other', title: '午餐' },
      {
        kind: 'timetable',
        id: 'class',
        schoolId: 'pu',
        title: '管理資訊系統',
        dayOfWeek: 1,
        startTime: '10:00',
        endTime: '12:00',
        academicYear: '115',
        semester: '1',
        location: '主顧樓',
      },
    ],
  },
  loaded: true,
  schoolId: 'pu',
};
vi.mock('@/lib/usePersonalTodayRecords', () => ({ usePersonalTodayRecords: () => data }));
vi.mock('@/lib/todayAgentFollowups', () => ({
  readTodayAgentFollowups: () =>
    records.map((args) => ({ card: { mutationId: args.id, schoolId: 'pu', args } })),
  subscribeTodayAgentFollowups: () => () => {},
}));
const now = Date.parse('2026-12-11T14:30:00+08:00');
it('starts on Monday in Taipei, switches weeks, and only sums tracked study time', () => {
  render(<StudyWeek scope={scope} now={now} />);
  const plan = within(screen.getByRole('region', { name: '讀書計畫' }));
  expect(plan.getByText('12 月 7 日–12 月 13 日')).toBeTruthy();
  expect(plan.getByText('管理資訊系統')).toBeTruthy();
  expect(plan.getByText('3 小時 15 分鐘')).toBeTruthy();
  expect(plan.getByText('進行中')).toBeTruthy();
  expect(plan.queryByText('午餐')).toBeNull();
  expect(plan.getByRole('link', { name: /今天 14:00・105 分鐘/ }).getAttribute('href')).toBe(
    '/calendar?campus=pu&eventId=session0',
  );
  fireEvent.click(plan.getByRole('button', { name: '下週' }));
  expect(plan.getByText('1 小時 30 分鐘')).toBeTruthy();
  expect(plan.queryByText('進行中')).toBeNull();
  fireEvent.click(plan.getByRole('button', { name: '上週' }));
  expect(plan.getByText('3 小時 15 分鐘')).toBeTruthy();
  fireEvent.click(plan.getByRole('button', { name: '全部' }));
  expect(plan.getByText('4 小時 45 分鐘')).toBeTruthy();
  fireEvent.click(plan.getByRole('button', { name: '本週' }));
  expect(plan.getByText('3 小時 15 分鐘')).toBeTruthy();
});
it('hides the old schedule during account or school changes', () => {
  const view = render(<StudyWeek scope={scope} now={now} />);
  view.rerender(<StudyWeek scope={{ ...scope, accountId: 'other' }} now={now} />);
  expect(screen.queryByText('進行中')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
  view.rerender(<StudyWeek scope={{ ...scope, schoolId: 'ntu' }} now={now} />);
  expect(screen.queryByText('管理資訊系統')).toBeNull();
});
