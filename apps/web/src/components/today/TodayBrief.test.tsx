import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssistantWorkspaceContext, type AssistantWorkspace } from '@/components/AssistantWorkspaceContext';
import { TodayBrief, todayBriefFacts, todayBriefSentence } from './TodayBrief';

// 2026-12-07 09:00 in Taipei.
const now = new Date(Date.UTC(2026, 11, 7, 1, 0));
const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 7, hour - 8, minute);
const klass = (id: string, start: number, end: number) => ({ id, title: '課程 ' + id, location: 'M302', startAt: start, endAt: end });
const todo = (id: string, dueAt: number | null) => ({ id, title: '作業 ' + id, courseName: '資料庫', dueAt });

it('counts the rest of today without repeating any title', () => {
  const facts = todayBriefFacts(
    [klass('a', at(8), at(8, 50)), klass('b', at(10, 10), at(12)), klass('c', at(13), at(15))],
    [todo('soon', at(20)), todo('later', at(9) + 3 * 86400000), todo('late', at(8)), todo('none', null)],
    now,
  );
  expect(facts).toEqual({ remainingClasses: 2, nextClassAt: at(10, 10), ongoing: false, dueSoon: 1, overdue: 1 });
  expect(todayBriefSentence(facts)).toBe('今天還有 2 堂課，下一堂 10:10 開始，1 項 24 小時內截止，1 項已逾期');
  expect(todayBriefSentence(todayBriefFacts([klass('now', at(8, 30), at(10))], [], now))).toBe('正在上課，今天還有 1 堂');
  expect(todayBriefSentence(todayBriefFacts([], [], now))).toBe('');
});

it('offers a starting question only into an empty shared draft, never sending it', () => {
  const setDraft = vi.fn();
  const workspace = { paused: false, draft: '', setDraft } as unknown as AssistantWorkspace;
  const view = render(
    <AssistantWorkspaceContext.Provider value={workspace}>
      <TodayBrief classes={[]} todos={[todo('soon', at(20)), todo('late', at(8))]} now={now} />
    </AssistantWorkspaceContext.Provider>,
  );
  expect(screen.getByRole('region', { name: '今日簡報' }).textContent).toContain('1 項 24 小時內截止，1 項已逾期');
  expect(screen.queryByText(/作業 soon/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '問 nuni：今天先做什麼？' }));
  expect(setDraft).toHaveBeenCalledWith('今天先做什麼？');
  view.rerender(
    <AssistantWorkspaceContext.Provider value={{ ...workspace, draft: '我自己的草稿' }}>
      <TodayBrief classes={[]} todos={[todo('soon', at(20))]} now={now} />
    </AssistantWorkspaceContext.Provider>,
  );
  expect(screen.queryByRole('button', { name: /問 nuni/ })).toBeNull();
});
