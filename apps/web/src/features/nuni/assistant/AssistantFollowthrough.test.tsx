import { fireEvent, render, screen, within, act } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { AssistantFollowthrough, followthroughNeedsAttention, type AssistantFollowthroughProps } from './AssistantFollowthrough';

const NOW = new Date('2026-12-05T04:00:00.000Z');
const WORKSPACE = 'cw_11111111-2222-4333-8444-555555555555';

function item(status: AssistantCourseworkFollowup['status'] = 'elapsed',
  change: Partial<AssistantCourseworkFollowup> = {}): AssistantCourseworkFollowup {
  return {
    version: 1, operation: 'coursework.followup', schoolId: 'pu', mutationId: 'original-arrangement',
    checkedAt: NOW.toISOString(), status,
    task: { workspaceId: WORKSPACE, taskId: 'original-assignment', kind: 'assignment' },
    source: { title: '資料庫期末報告', courseName: '資料庫管理', dueAt: '2026-12-06T23:59:00+08:00',
      state: status === 'closed' ? 'closed' : 'open', submitted: status === 'submitted' },
    calendar: status === 'event_missing' ? 'missing' : status === 'event_changed' ? 'changed'
      : status === 'unavailable' ? 'unavailable' : 'matching',
    event: { title: '準備資料庫期末報告', date: '2026-12-05', allDay: false, startTime: '10:00', endTime: '10:30' },
    ...change,
  };
}

function props(change: Partial<AssistantFollowthroughProps> = {}): AssistantFollowthroughProps {
  return { items: [item()], loading: false, checkedAt: NOW.toISOString(), error: '', paused: false, blocked: false,
    onRefresh: vi.fn(), onPause: vi.fn(), ...change };
}

function show(element: ReactElement) {
  const view = render(element);
  fireEvent.click(screen.getByText('持續留意'));
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

it.each([
  ['source_changed', '課務資料有變更，原安排需要重新核對。'],
  ['conflict', '原準備時段已不符合目前的課表或行程。'],
  ['event_changed', '原行事曆內容已變更，課務仍未完成。'],
  ['event_missing', '目前找不到原行程，課務仍未完成。'],
  ['closed', '收件已關閉，來源仍顯示未繳交。'],
  ['elapsed', '已過準備時間，來源仍顯示未繳交。'],
  ['unavailable', '最新狀態暫時無法核對，原安排仍保留。'],
] as const)('describes a verified %s state without claiming completion', (status, copy) => {
  show(<AssistantFollowthrough {...props({ items: [item(status)] })} />);
  expect(screen.getByText('持續留意')).toBeTruthy();
  expect(screen.getByText(copy)).toBeTruthy();
  expect(screen.queryByText(/已核對繳交/)).toBeNull();
  expect(screen.queryByRole('button', { name: /安排|接著處理|完成/ })).toBeNull();
});

it('shows at most three actionable items and keeps submitted evidence out of pending work', () => {
  const make = (status: AssistantCourseworkFollowup['status'], title: string) => {
    const row = item(status, { mutationId: status });
    return { ...row, source: { ...row.source!, title } };
  };
  show(<AssistantFollowthrough {...props({ items: [make('submitted', '已交的報告'),
    make('elapsed', '時段已過'), make('event_missing', '行程不見'), make('source_changed', '來源更新'),
    make('conflict', '時段衝突'), make('event_changed', '行程變更')] })} />);
  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  expect(rows.map(row => row.querySelector('strong')?.textContent)).toEqual(['來源更新', '時段衝突', '行程變更']);
  expect(screen.queryByText('已交的報告')).toBeNull();
  expect(screen.getByText('另有 2 項待核對。')).toBeTruthy();
  expect(screen.getByText('已核對繳交 1 項。')).toBeTruthy();
});

it('uses original task and event identifiers for both assignment and quiz navigation', () => {
  const quiz = item('event_changed', {
    mutationId: 'original-quiz-plan',
    task: { workspaceId: WORKSPACE, taskId: 'quiz_42', kind: 'quiz' },
    source: { ...item().source!, title: '相同的名稱', courseName: '原始課程' },
  });
  const assignment = { ...item(), source: { ...item().source!, title: '相同的名稱' } };
  show(<AssistantFollowthrough {...props({ items: [quiz, assignment] })} />);
  expect(screen.getByRole('link', { name: '查看測驗：相同的名稱' }).getAttribute('href'))
    .toBe(`/classroom/course/${WORKSPACE}?schoolId=pu#quiz-quiz_42`);
  expect(screen.getByRole('link', { name: '查看作業：相同的名稱' }).getAttribute('href'))
    .toBe(`/classroom/course/${WORKSPACE}?schoolId=pu#assignment-original-assignment`);
  expect(screen.getAllByRole('link', { name: '查看原安排：相同的名稱' }).map(link => link.getAttribute('href')))
    .toEqual(['/calendar?schoolId=pu&eventId=original-quiz-plan', '/calendar?schoolId=pu&eventId=original-arrangement']);
});

it('opens the exact school assignment from a followup and rejects another campus', () => {
  const revision = 'a'.repeat(32);
  const schoolTask = { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision, kind: 'assignment' as const };
  const view = show(<AssistantFollowthrough {...props({ items: [item('elapsed', { task: schoolTask })] })} />);
  expect(screen.getByRole('link', { name: '查看作業：資料庫期末報告' }).getAttribute('href'))
    .toBe(`/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${revision}`);
  view.rerender(<AssistantFollowthrough {...props({ items: [item('elapsed', { schoolId: 'ntu', task: schoolTask })] })} />);
  expect(screen.queryByRole('link', { name: '查看作業：資料庫期末報告' })).toBeNull();
  expect(screen.getByRole('link', { name: '查看原安排：資料庫期末報告' })).toBeTruthy();
});

it('does not turn a partial source read into completed work even when a submission field is present', () => {
  const unknown = item('unavailable', { source: { ...item().source!, submitted: true } });
  show(<AssistantFollowthrough {...props({ items: [unknown] })} />);
  expect(followthroughNeedsAttention(unknown)).toBe(true);
  expect(screen.getByText('最新狀態暫時無法核對，原安排仍保留。')).toBeTruthy();
  expect(screen.queryByText(/已核對繳交/)).toBeNull();
});

it('retains an unavailable original arrangement and avoids inventing current task titles', () => {
  show(<AssistantFollowthrough {...props({ items: [item('unavailable', { source: null })] })} />);
  expect(screen.getByText('準備資料庫期末報告')).toBeTruthy();
  expect(screen.queryByText('資料庫管理')).toBeNull();
  expect(screen.getByRole('link', { name: '查看作業：準備資料庫期末報告' }).getAttribute('href'))
    .toBe(`/classroom/course/${WORKSPACE}?schoolId=pu#assignment-original-assignment`);
});

it('keeps read-only refresh and navigation available during an unsettled operation without offering new plans', () => {
  const input = props({ blocked: true });
  show(<AssistantFollowthrough {...input} />);
  fireEvent.click(screen.getByRole('button', { name: '重新核對' }));
  expect(input.onRefresh).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: '查看作業：資料庫期末報告' })).toBeTruthy();
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['重新核對', '暫停留意']);
});

it('pauses and resumes observation without erasing retained results or claiming it still scans', () => {
  const input = props();
  const view = show(<AssistantFollowthrough {...input} />);
  fireEvent.click(screen.getByRole('button', { name: '暫停留意' }));
  expect(input.onPause).toHaveBeenCalledExactlyOnceWith(true);
  view.rerender(<AssistantFollowthrough {...input} paused />);
  expect((screen.getByRole('button', { name: '重新核對' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('已暫停自動核對，原有安排仍保留。')).toBeTruthy();
  expect(screen.getByText('資料庫期末報告')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '繼續留意' }));
  expect(input.onPause).toHaveBeenLastCalledWith(false);
  view.rerender(<AssistantFollowthrough {...input} items={[]} checkedAt={null} paused />);
  expect(screen.queryByText('尚未保留課務安排。')).toBeNull();
  expect(screen.getByText('已暫停自動核對，原有安排仍保留。')).toBeTruthy();
});

it('marks retained evidence stale after five minutes even without another prop update', () => {
  show(<AssistantFollowthrough {...props()} />);
  expect(screen.queryByText('以下是上次核對結果，最新狀態尚未確認。')).toBeNull();
  act(() => vi.advanceTimersByTime(5 * 60_000 + 1));
  expect(screen.getByText('以下是上次核對結果，最新狀態尚未確認。')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看作業：資料庫期末報告' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /接著處理|重新安排/ })).toBeNull();
});

it('preserves error and loading uncertainty without treating missing results as completed work', () => {
  const input = props({ items: [], error: '來源暫時無法核對。', checkedAt: null });
  const view = show(<AssistantFollowthrough {...input} />);
  expect(screen.getByRole('alert').textContent).toBe('來源暫時無法核對。');
  expect(screen.queryByText('尚未保留課務安排。')).toBeNull();
  expect(screen.queryByText(/已核對繳交|全部完成/)).toBeNull();
  view.rerender(<AssistantFollowthrough {...input} error="" loading />);
  expect(screen.getByRole('status').textContent).toBe('正在核對已安排的課務。');
  expect(screen.queryByText('尚未保留課務安排。')).toBeNull();
});

it('does not show routine scheduled work as attention or provide execution controls', () => {
  show(<AssistantFollowthrough {...props({ items: [item('scheduled'), item('in_progress', { mutationId: 'second-arrangement' })] })} />);
  expect(screen.getByText('2 項安排')).toBeTruthy();
  expect(screen.getByText('已保留 2 項課務安排。')).toBeTruthy();
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

it('does not build a course link for invalid or non-platform task identifiers', () => {
  show(<AssistantFollowthrough {...props({ items: [item('elapsed', {
    task: { workspaceId: '../../another-account', taskId: 'wrong-task', kind: 'assignment' },
  })] })} />);
  const row = screen.getByRole('listitem');
  expect(within(row).queryByRole('link', { name: /查看作業/ })).toBeNull();
  expect(within(row).getByRole('link', { name: /查看原安排/ }).getAttribute('href'))
    .toBe('/calendar?schoolId=pu&eventId=original-arrangement');
});

it('keeps the follow-through section collapsed until explicitly opened', () => {
  const view = render(<AssistantFollowthrough {...props({ items: [] })} />);
  const details = view.container.querySelector('details')!;
  expect(details.open).toBe(false);
  expect(screen.getByText('持續留意')).toBeTruthy();
  fireEvent.click(screen.getByText('持續留意'));
  expect(details.open).toBe(true);
  expect(screen.getByRole('button', { name: '重新核對' })).toBeTruthy();
});

it.each([0, 5_000])('accepts a verified server clock offset of %s milliseconds', offset => {
  const checkedAt = new Date(NOW.getTime() + offset).toISOString();
  show(<AssistantFollowthrough {...props({ checkedAt, items: [item('source_changed', { checkedAt })] })} />);
  expect(screen.getByText('課務資料有變更，原安排需要重新核對。')).toBeTruthy();
  expect(screen.queryByText(/上次觀察：/)).toBeNull();
  expect(screen.queryByText('以下是上次核對結果，最新狀態尚未確認。')).toBeNull();
});

it('marks each old observation as historical when a partial refresh has no overall check time', () => {
  const old = new Date(NOW.getTime() - 5 * 60_000 - 1).toISOString();
  const recent = item('event_missing', { mutationId: 'recent-item', source: { ...item().source!, title: '近期結果' } });
  show(<AssistantFollowthrough {...props({ checkedAt: null, items: [item('source_changed', { checkedAt: old }), recent],
    error: '部分來源暫時無法核對。' })} />);
  const oldRow = screen.getAllByRole('listitem')[0];
  expect(within(oldRow).getByText('上次觀察：課務資料有變更，原安排需要重新核對。')).toBeTruthy();
  expect(within(oldRow).queryByText('課務資料有變更，原安排需要重新核對。')).toBeNull();
  const recentRow = screen.getAllByRole('listitem')[1];
  expect(within(recentRow).getByText('目前找不到原行程，課務仍未完成。')).toBeTruthy();
});

it('keeps the verified original campus on task and calendar destinations without changing task identity', () => {
  show(<AssistantFollowthrough {...props({ items: [item('event_missing', { schoolId: 'nthu' })] })} />);
  expect(screen.getByRole('link', { name: '查看作業：資料庫期末報告' }).getAttribute('href'))
    .toBe(`/classroom/course/${WORKSPACE}?schoolId=nthu#assignment-original-assignment`);
  expect(screen.getByRole('link', { name: '查看原安排：資料庫期末報告' }).getAttribute('href'))
    .toBe('/calendar?schoolId=nthu&eventId=original-arrangement');
});
