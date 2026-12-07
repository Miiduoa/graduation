import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTronClassSnapshotContinuity } from '@/lib/tronClassSnapshotContinuity';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { parseTronClassHomeworkLink } from './tronClassHomeworkLink';
import { TronClassWorkspace } from './TronClassWorkspace';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  platform: {
    session: { platformAccountId: 'account-a', context: 'context-a' },
    loading: false, error: '', pendingLogout: false, refresh: vi.fn(), logout: vi.fn(),
  },
  firebase: { user: null, loading: false, error: null },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.platform }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.firebase }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

const MISSING = '找不到這份作業，可能已移除或不在目前的課程中。';
const revision = 'a'.repeat(32);
const connection: TronClassConnection = {
  schoolId: 'pu', connected: true, revision, account: 'student-a', userName: '同學甲',
  expiresAt: '2026-11-14T01:00:00.000Z', studentKey: 'd'.repeat(64),
};
const unconnected = { schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null };
const courses = [12, 13].map((id) => ({
  id, name: id === 12 ? '資訊管理' : '資料庫', code: `C${id}`, teachers: [], semester: '115-1',
  status: 'ongoing', href: `https://tronclass.pu.edu.tw/course/${id}/content`,
}));
const homework = [
  { id: 51, courseId: 12, title: '期中報告' },
  { id: 52, courseId: 12, title: '課堂練習' },
  { id: 61, courseId: 13, title: '資料表設計' },
].map((item) => ({
  ...item, courseName: item.courseId === 12 ? '資訊管理' : '資料庫', deadline: null,
  deadlineLabel: '未提供截止時間', submitted: false, description: `${item.title}說明`,
  href: `https://tronclass.pu.edu.tw/course/${item.courseId}/learning-activity#/${item.id}`,
}));
const snapshot: TronClassSnapshot = {
  revision, fetchedAt: '2026-11-13T01:00:00.000Z', courses, homework,
  announcements: [], materials: [], errors: [], partial: false,
};

const fetchMock = vi.fn<typeof fetch>();
let status: unknown = connection;
const json = (value: unknown, code = 200) => new Response(JSON.stringify(value), {
  status: code, headers: { 'Content-Type': 'application/json' },
});
const body = (init?: RequestInit): Record<string, unknown> =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : {};
const calls = (action: string) => fetchMock.mock.calls.filter(([url, init]) =>
  String(url) === '/api/tronclass' && body(init).action === action);

async function respond(url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  if (String(url) === '/api/tronclass/agent-permissions') return json({
    revision, version: null, updatedAt: null,
    permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false },
  });
  const input = body(init);
  if (input.action === 'status') return json(status);
  if (input.action === 'connect') return json(connection);
  if (input.action === 'courses') return json({ kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt,
    courses, errors: [], partial: false });
  if (input.action === 'sync') return json(input.courseId === undefined ? snapshot : {
    ...snapshot, homework: homework.filter((item) => item.courseId === input.courseId),
  });
  if (input.action === 'prepare') {
    const item = homework.find((row) => row.courseId === input.courseId && row.id === input.homeworkId)!;
    return json({
      source: 'tronclass', schoolId: 'pu', courseId: item.courseId, homeworkId: item.id, revision,
      title: item.title, description: item.description, deadline: null, canSubmit: true, blockedReason: null,
      maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: ['text/plain'],
      rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 },
      receipt: null,
    });
  }
  throw new Error(`Unexpected request: ${String(input.action)}`);
}

async function openedAssignment(title: string) {
  await screen.findByLabelText('作業內容');
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
  expect(calls('prepare').at(-1)?.[1] && body(calls('prepare').at(-1)![1])).toMatchObject({
    courseId: homework.find((item) => item.title === title)!.courseId,
    homeworkId: homework.find((item) => item.title === title)!.id,
  });
}

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-13T01:00:00.000Z'));
  state.params = new URLSearchParams();
  status = connection;
  fetchMock.mockReset();
  fetchMock.mockImplementation(respond);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TronClass homework links', () => {
  it('parses only two positive safe integers', () => {
    expect(parseTronClassHomeworkLink('12', '51')).toEqual({ courseId: 12, homeworkId: 51, key: '12:51' });
    for (const [course, homeworkId] of [['12', null], [null, '51'], ['abc', '51'], ['12', '5x'], ['0', '51'],
      ['12', '-1'], ['1.5', '51'], [' 12', '51'], ['012', '51'], ['99999999999999999', '51']] as const) {
      expect(parseTronClassHomeworkLink(course, homeworkId)).toBeNull();
    }
  });

  it('selects the course and opens the homework once, without reopening after it is closed', async () => {
    state.params = new URLSearchParams('campus=pu&course=12&homework=51');
    const view = render(<TronClassWorkspace />);
    await openedAssignment('期中報告');
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('12');
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12]);
    expect(screen.queryByText(MISSING)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    await waitFor(() => expect(screen.queryByLabelText('作業內容')).toBeNull());
    view.rerender(<TronClassWorkspace />);
    state.params = new URLSearchParams('campus=pu&course=12&homework=51');
    view.rerender(<TronClassWorkspace />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('sync')).toHaveLength(1);
    expect(calls('prepare')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '準備作業' })).toHaveLength(2);
  });

  it('does not reapply the link when the coursework view is rebuilt after reconnecting', async () => {
    state.params = new URLSearchParams('course=12&homework=51');
    render(<TronClassWorkspace />);
    await openedAssignment('期中報告');
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    fireEvent.click(screen.getByRole('button', { name: '重新連接／更換帳號' }));
    fireEvent.change(screen.getByLabelText('學校密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '更新連接' }));
    await waitFor(() => expect(calls('courses')).toHaveLength(2));
    await screen.findByRole('list', { name: '課程清單' });
    expect(calls('sync')).toHaveLength(1);
    expect(calls('prepare')).toHaveLength(1);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('applies a later link to a different homework', async () => {
    state.params = new URLSearchParams('course=12&homework=51');
    const view = render(<TronClassWorkspace />);
    await openedAssignment('期中報告');
    state.params = new URLSearchParams('course=13&homework=61');
    view.rerender(<TronClassWorkspace />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(2));
    await openedAssignment('資料表設計');
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('13');
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12, 13]);
  });

  it.each(['course=abc&homework=51', 'course=12&homework=0', 'course=12&homework=-3', 'course=12',
    'course=1.5&homework=51'])('ignores the invalid link %s', async (query) => {
    state.params = new URLSearchParams(query);
    render(<TronClassWorkspace />);
    await screen.findByRole('list', { name: '課程清單' });
    await act(async () => { await Promise.resolve(); });
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByText(MISSING)).toBeNull();
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('all');
  });

  it('notes a course outside the list and keeps the course directory', async () => {
    state.params = new URLSearchParams('course=99&homework=51');
    render(<TronClassWorkspace />);
    expect((await screen.findByText(MISSING)).getAttribute('role')).toBe('status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('list', { name: '課程清單' })).toBeTruthy();
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
  });

  it('notes a homework missing from the course read and keeps that course open', async () => {
    state.params = new URLSearchParams('course=12&homework=999');
    render(<TronClassWorkspace />);
    await screen.findByText(MISSING);
    expect(screen.getAllByRole('button', { name: '準備作業' })).toHaveLength(2);
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('12');
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('prepare')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
    await waitFor(() => expect(screen.queryByText(MISSING)).toBeNull());
  });

  it('keeps only a valid homework link in the nuni sign-in return path', () => {
    state.platform.session = null as never;
    try {
      state.params = new URLSearchParams('campus=pu&course=12&homework=51&next=https://example.com');
      const view = render(<TronClassWorkspace />);
      expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href'))
        .toBe(`/classroom/login?returnUrl=${encodeURIComponent('/tronclass?course=12&homework=51')}`);
      view.unmount();
      state.params = new URLSearchParams('course=x&homework=51');
      render(<TronClassWorkspace />);
      expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href'))
        .toBe('/classroom/login?returnUrl=%2Ftronclass');
    } finally {
      state.platform.session = { platformAccountId: 'account-a', context: 'context-a' };
    }
  });

  it('waits for the student to connect on this page, then opens the homework', async () => {
    status = unconnected;
    state.params = new URLSearchParams('course=12&homework=52');
    render(<TronClassWorkspace />);
    await screen.findByText('連接後會直接開啟你要查看的作業。');
    expect(calls('courses')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('學校帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('學校密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await openedAssignment('課堂練習');
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12]);
    expect(screen.queryByText('連接後會直接開啟你要查看的作業。')).toBeNull();
  });
});
