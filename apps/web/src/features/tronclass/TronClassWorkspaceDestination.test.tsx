import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TronClassPage from '@/app/tronclass/page';
import { platformDestination } from '@/lib/accountDestination';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { parseTronClassWorkspaceDestination, tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';

const account = vi.hoisted(() => ({ signedIn: true, owner: 'synthetic' }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => ({
  session: account.signedIn ? { platformAccountId: account.owner, context: 'synthetic-context' } : null,
}) }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const revision = 'd'.repeat(32);
const course = { id: 12, name: '資訊管理', code: 'IM101', teachers: [], semester: '115-1',
  status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12/content' };
const homework = { id: 51, courseId: 12, courseName: course.name, title: '期末作業', deadline: null,
  deadlineLabel: '', submitted: false, description: '作業說明', href: 'https://tronclass.pu.edu.tw/course/12/content#/activity/51' };
const snapshot: TronClassSnapshot = { revision, fetchedAt: '2026-12-04T01:00:00.000Z', courses: [course], homework: [homework],
  announcements: [], materials: [], errors: [], partial: false };
const preparation = { revision, source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  title: homework.title, description: homework.description, deadline: null, canSubmit: true, blockedReason: null,
  maxFiles: 1, maxFileBytes: 1024, allowedContentTypes: ['text/plain'], receipt: null,
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 1024 } };
const path = { campus: 'pu', courseId: '12', homeworkId: '51' };
const page = (query: Record<string, string | string[] | undefined> = path) =>
  TronClassPage({ searchParams: Promise.resolve(query) });

function school() {
  const index = { kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt, courses: [course], errors: [], partial: false };
  const directory = vi.fn(async () => index);
  const read = vi.fn(async () => snapshot);
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/agent-permissions')) return Response.json({ revision, version: null, updatedAt: null,
      permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } });
    const input = JSON.parse(String(init?.body));
    calls.push(input);
    switch (input.action) {
      case 'status': return Response.json({ schoolId: 'pu', connected: true, revision, account: 'fixture',
        userName: '測試學生', studentKey: 'c'.repeat(64), expiresAt: '2099-12-05T02:00:00.000Z' });
      case 'courses': return Response.json(await directory());
      case 'sync': return Response.json(await read());
      case 'prepare': return Response.json(preparation);
      default: throw Error('Unexpected action ' + input.action);
    }
  }));
  return { calls, read, directory, index };
}

beforeEach(() => { account.signedIn = true; account.owner = 'synthetic'; clearTronClassSnapshotContinuity(); });
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('opens only the requested assignment using current school membership and scoped reads', async () => {
  const { calls } = school();
  render(await page());
  await screen.findByLabelText('作業內容');
  await waitFor(() => expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'sync', 'prepare']));
  expect(calls[2]).toMatchObject({ courseId: 12, revision });
  expect(calls[3]).toMatchObject({ courseId: 12, homeworkId: 51, revision });
});

it('keeps the exact destination through the existing sign-in return validator', async () => {
  account.signedIn = false;
  const { calls } = school();
  render(await page());
  const url = new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '登入 nuni' }).href);
  expect(platformDestination(url.searchParams.get('returnUrl'))).toBe(tronClassWorkspaceHref(12, 51));
  expect(calls).toEqual([]);
});

it('waits for the requested course to appear on a retried directory read', async () => {
  const { calls, directory, index } = school();
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的課程/);
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByLabelText('作業內容');
});

it('retires a remembered overview when the current directory no longer includes the linked course', async () => {
  const { calls, directory, index } = school();
  const scope = { kind: 'platform' as const, accountId: 'synthetic', context: 'synthetic-context', schoolId: 'pu' as const };
  const now = new Date().toISOString();
  expect(publishTronClassSnapshot(scope, revision, { ...snapshot, fetchedAt: now }, 'all')).toBe(true);
  directory.mockResolvedValueOnce({ ...index, fetchedAt: now, courses: [] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的課程/);
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
  expect(readTronClassSnapshot(scope, { schoolId: 'pu', connected: true, revision,
    account: 'fixture', userName: '測試學生', expiresAt: null })).toBeNull();
});

it('ignores an older scoped response after a newer directory drops the target course', async () => {
  const { calls, directory, index, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByText(/這次未取得連結指定的課程/);
  await act(async () => finish(snapshot));
  expect(calls.map(row => row.action)).not.toContain('prepare');
  expect(screen.queryByText(homework.title)).toBeNull();
});

it('does not read a course or prepare an assignment when the link is malformed', async () => {
  const { calls, directory } = school();
  render(await page({ ...path, courseId: ['12', '12'] }));
  await screen.findByText(/無法辨識這個課務連結/);
  await waitFor(() => expect(directory).toHaveBeenCalledTimes(1));
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
});

it('does not substitute another homework and can retry the same target after a partial read', async () => {
  const { calls, read } = school();
  read.mockResolvedValueOnce({ ...snapshot, partial: true, errors: [{ area: 'homework', courseId: 12, message: '部分作業未取得' }], homework: [{ ...homework, id: 77 }] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的作業/);
  expect(calls.map(row => row.action)).not.toContain('prepare');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取這門課' }));
  await screen.findByLabelText('作業內容');
});

it('retires the pending assignment when Next navigates to a different destination', async () => {
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  view.rerender(await page({ courseId: '12', view: 'materials' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '教材' }).getAttribute('aria-pressed')).toBe('true'));
  await act(async () => finish(snapshot));
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('can leave a pending direct link using the in-page course directory', async () => {
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page());
  fireEvent.click(await screen.findByRole('button', { name: '返回課程清單' }));
  await act(async () => finish(snapshot));
  await screen.findByRole('heading', { name: '我的課程' });
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('clears the consumed target after switching accounts even when course and homework IDs match', async () => {
  window.history.replaceState(null, '', tronClassWorkspaceHref(12, 51));
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  account.owner = 'another-student';
  view.rerender(await page());
  await screen.findByRole('heading', { name: '我的課程' });
  await act(async () => finish(snapshot));
  expect(window.location.search).toBe('?campus=pu');
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('replaces the address as the student closes, reopens a draft, changes tabs and returns to the directory', async () => {
  const { calls } = school();
  window.history.replaceState(null, '', tronClassWorkspaceHref(12, 51));
  const entries = window.history.length;
  render(await page());
  fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '保留的文字' } });
  fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
  expect(window.location.pathname + window.location.search).toBe(tronClassWorkspaceHref(12));
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('保留的文字'));
  expect(window.location.search).toBe('?campus=pu&courseId=12&homeworkId=51');
  fireEvent.click(screen.getByRole('button', { name: '教材' }));
  expect(window.location.search).toBe('?campus=pu&courseId=12&view=materials');
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '公告' }));
  expect(window.location.search).toBe('?campus=pu&courseId=12&view=announcements');
  fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
  expect(window.location.search).toBe('?campus=pu');
  expect(window.history.length).toBe(entries);
  expect(calls.filter(row => row.action === 'courses')).toHaveLength(1);
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
});

it.each([
  { courseId: ['12', '13'] }, { courseId: '12', homeworkId: ['51', '52'] }, { courseId: '1.2' },
  { courseId: '0' }, { courseId: '9007199254740992' }, { homeworkId: '51' }, { view: 'materials' },
  { courseId: '12', view: 'other' }, { ...path, view: 'materials' }, { ...path, schoolId: 'nthu' },
])('rejects ambiguous or malformed targets %o', input => {
  expect(parseTronClassWorkspaceDestination(input)).toBe('invalid');
});

it('uses the directory for an unscoped link and round-trips the supported course views', () => {
  expect(parseTronClassWorkspaceDestination({ campus: 'pu' })).toBeNull();
  expect(tronClassWorkspaceHref(-1, 51)).toBe('/tronclass?campus=pu');
  for (const view of ['materials', 'announcements'] as const) {
    const url = new URL(tronClassWorkspaceHref(12, undefined, view), 'https://nuni.tw');
    expect(parseTronClassWorkspaceDestination(Object.fromEntries(url.searchParams))).toEqual({ courseId: 12, view });
  }
});
