import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NuniStudyAgenda, NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { AssignmentsPage } from './AssignmentsPage';

const NOW = Date.parse('2026-12-14T10:00:00+08:00');
const state = vi.hoisted(() => ({
  session: { context: 'ctx', platformAccountId: 'pa_1' } as null | { context: string; platformAccountId: string },
  loading: false,
  pendingLogout: false,
  load: vi.fn(),
  tronClass: false,
}));

vi.mock('@campus/shared/src/nuniStudyAgenda', async (original) => ({
  ...(await original<typeof import('@campus/shared/src/nuniStudyAgenda')>()),
  loadNuniStudyAgenda: (...args: unknown[]) => state.load(...args),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ ...state, refresh: vi.fn() }),
}));
vi.mock('@/features/nuni/CourseUI', () => ({ useClasses: () => ({}) }));
vi.mock('@/lib/useMaterialClientState', () => ({ useClientNow: () => NOW }));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => state.tronClass }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function task(patch: Partial<NuniStudyTask>): NuniStudyTask {
  return {
    id: 'a1',
    kind: 'assignment',
    courseId: 'c1',
    courseTitle: '資料庫系統',
    title: '正規化練習',
    dueAt: '2026-12-14T23:59:00+08:00',
    state: 'open',
    submittedAt: null,
    feedback: null,
    reviewedAt: null,
    ...patch,
  };
}

function agenda(tasks: NuniStudyTask[], patch: Partial<NuniStudyAgenda> = {}): NuniStudyAgenda {
  return { tasks, workspaces: [], studiedCourseCount: 1, failedCourseIds: [], limitedCourseIds: [], ...patch };
}

beforeEach(() => {
  state.session = { context: 'ctx', platformAccountId: 'pa_1' };
  state.loading = false;
  state.tronClass = false;
});
afterEach(() => {
  state.load.mockReset();
});

it('lists 待完成 by deadline and opens a desktop detail with the real course link', async () => {
  state.load.mockResolvedValue(
    agenda([
      task({}),
      task({ id: 'a2', title: '介面原型', dueAt: '2026-12-22T09:00:00+08:00' }),
      task({ id: 'a3', title: '已交報告', submittedAt: '2026-12-13T10:00:00+08:00' }),
      task({ id: 'q1', kind: 'quiz', title: '小考' }),
    ]),
  );
  render(<AssignmentsPage />);
  expect(await screen.findByRole('heading', { name: '今天' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '下週' })).toBeTruthy();
  expect(screen.getByText('資料庫系統・23:59 截止')).toBeTruthy();
  expect(screen.queryByText('已交報告')).toBeNull();
  expect(screen.queryByText('小考')).toBeNull();
  expect(screen.queryByText(/參考期限|為準|不代表/)).toBeNull();
  expect(screen.getByRole('link', { name: '安排讀書時間' }).getAttribute('href')).toContain('/ai-assistant?q=');

  fireEvent.click(screen.getByRole('button', { name: /正規化練習/ }));
  expect(screen.getByRole('heading', { name: '正規化練習', level: 2 })).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟作業' }).getAttribute('href')).toContain('/classroom/course/c1');

  fireEvent.click(screen.getByRole('tab', { name: '已繳交' }));
  expect(screen.getByText('已交報告')).toBeTruthy();
});

it('searches with a count and filters by status', async () => {
  state.load.mockResolvedValue(
    agenda([task({}), task({ id: 'a2', title: '介面原型', courseTitle: '人機互動' })]),
  );
  render(<AssignmentsPage />);
  await screen.findByText('正規化練習');
  fireEvent.change(screen.getByLabelText('搜尋作業'), { target: { value: '人機' } });
  expect(screen.getByRole('status').textContent).toBe('找到 1 項');
  expect(screen.queryByText('正規化練習')).toBeNull();
  fireEvent.change(screen.getByLabelText('搜尋作業'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '篩選' }));
  fireEvent.click(screen.getByRole('button', { name: '已繳交' }));
  fireEvent.click(screen.getByRole('button', { name: '套用' }));
  expect(screen.getByText('沒有符合條件的作業')).toBeTruthy();
});

it('keeps signed-out, failed, partial and empty states distinct', async () => {
  state.session = null;
  const { unmount } = render(<AssignmentsPage />);
  expect(screen.getByText('登入後查看作業')).toBeTruthy();
  expect(state.load).not.toHaveBeenCalled();
  unmount();

  state.session = { context: 'ctx', platformAccountId: 'pa_1' };
  state.load.mockRejectedValueOnce(new Error('offline'));
  const failed = render(<AssignmentsPage />);
  expect(await screen.findByText('無法讀取作業')).toBeTruthy();
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  state.load.mockResolvedValueOnce(agenda([task({})], { failedCourseIds: ['c2'], studiedCourseCount: 2 }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('部分課程未讀取')).toBeTruthy();
  expect(screen.getByText('正規化練習')).toBeTruthy();
  failed.unmount();

  state.load.mockResolvedValue(agenda([]));
  render(<AssignmentsPage />);
  await waitFor(() => expect(screen.getByText('目前沒有待完成的作業')).toBeTruthy());
  expect(screen.queryByRole('link', { name: '安排讀書時間' })).toBeNull();
  expect(screen.queryByRole('link', { name: /靜宜玩課雲作業/ })).toBeNull();
});
