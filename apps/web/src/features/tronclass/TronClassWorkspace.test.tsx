import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tronClassCourseDirectoryAccessName } from '@campus/shared/src/tronClassWorkspacePresentation';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import { TronClassWorkspace, TronClassWorkspaceContent } from './TronClassWorkspace';
import type { TronClassConnection, TronClassPreparation, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import * as draftHandoffs from '@/lib/tronClassDraftHandoff';
import type { TronClassLocalDraft } from './tronClassLocalDraft';
import { pendingOperationKey } from './tronClassPendingOperation';

const state = vi.hoisted(() => ({
  platform: {
    session: { platformAccountId: 'account-a', context: 'context-a' } as {
      platformAccountId: string;
      context: string;
      courseworkRevision?: string;
      isPlatformOperator?: boolean;
    } | null,
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  },
  firebase: {
    user: null as { uid: string; getIdToken: () => Promise<string> } | null,
    loading: false,
    error: null,
  },
  schoolBridge: null as null | { status: 'ready'; scopeKey: string; busy: boolean },
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search),
  usePathname: () => '/tronclass',
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.platform }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.firebase }));
vi.mock('@/components/SchoolSessionNotice', () => ({ useSchoolSessionBridgeState: () => state.schoolBridge }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => null,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const revision = 'a'.repeat(32);
const connection: TronClassConnection = {
  schoolId: 'pu',
  connected: true,
  revision,
  account: 'student-a',
  userName: '同學甲',
  expiresAt: '2026-11-14T01:00:00.000Z',
  studentKey: 'd'.repeat(64),
};
const unconnected = {
  schoolId: 'pu',
  connected: false,
  revision: null,
  account: null,
  userName: null,
  expiresAt: null,
};
const homework = {
  id: 51,
  courseId: 12,
  courseName: '資訊管理',
  title: '期中報告',
  deadline: '2026-11-15T15:59:00.000Z',
  deadlineLabel: '11/15 截止',
  submitted: false,
  description: '請提交 PDF 與心得。',
  href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51',
};
const snapshot: TronClassSnapshot = {
  revision,
  fetchedAt: '2026-11-13T01:00:00.000Z',
  courses: [
    {
      id: 12,
      name: '資訊管理',
      code: 'IM101',
      teachers: ['王老師'],
      semester: '115-1',
      status: 'ongoing',
      courseRole: 'student',
      studentAuthorized: true,
      href: 'https://tronclass.pu.edu.tw/course/12',
    },
    {
      id: 13,
      name: '資料庫',
      code: 'DB101',
      teachers: [],
      semester: null,
      status: 'ongoing',
      courseRole: 'student',
      studentAuthorized: true,
      href: 'https://tronclass.pu.edu.tw/course/13',
    },
  ],
  homework: [homework],
  announcements: [],
  materials: [],
  errors: [],
  partial: false,
};
const preparation: TronClassPreparation = {
  source: 'tronclass',
  schoolId: 'pu',
  courseId: 12,
  homeworkId: 51,
  revision,
  title: homework.title,
  description: homework.description,
  deadline: homework.deadline,
  canSubmit: true,
  blockedReason: null,
  maxFiles: 4,
  maxFileBytes: 10 * 1024 * 1024,
  allowedContentTypes: ['application/pdf', 'text/plain'],
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 },
  receipt: null,
};
const receipt = {
  source: 'tronclass',
  id: 'receipt-1',
  courseId: 12,
  homeworkId: 51,
  status: 'submitted',
  submittedAt: '2026-11-13T02:00:00.000Z',
  content: '我的心得',
  attachments: [],
};
function courseIndex(value = snapshot) {
  return { kind: 'course-index', revision: value.revision, fetchedAt: value.fetchedAt,
    courses: value.courses.map((course) => ({ ...course, href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false };
}
const fetchMock = vi.fn<typeof fetch>();
const handoffIds: string[] = [];
function createHandoff(draft: TronClassLocalDraft = { courseId: 12, homeworkId: 51,
  content: '從助理帶來的原作業內容', files: [new File(['original attachment'], '帶入附件.txt', { type: 'text/plain' })] },
  scopePatch: Partial<draftHandoffs.TronClassDraftHandoffScope> = {}) {
  const scope = { owner: 'platform:account-a', context: 'context-a', campus: 'pu' as const,
    revision, courseId: draft.courseId, homeworkId: draft.homeworkId, ...scopePatch };
  const id = draftHandoffs.createTronClassDraftHandoff(scope, draft);
  handoffIds.push(id);
  return { id, scope, draft, landing: { campus: 'pu' as const, revision, courseId: draft.courseId,
    homeworkId: draft.homeworkId, draftHandoff: id } };
}
let prepareValue = preparation;
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function body(options?: RequestInit) {
  return options?.body && typeof options.body === 'string'
    ? (JSON.parse(options.body) as Record<string, unknown>)
    : {};
}
function calls(action: string) {
  return fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/tronclass' && body(init).action === action);
}
async function defaultResponse(
  url: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Promise<Response> {
  const value = body(init);
  if (String(url) === '/api/tronclass/agent-permissions') return json({
    revision, version: null, permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null,
  });
  if (init?.method === 'PUT') {
    const query = new URL(String(url), 'https://nuni.tw').searchParams;
    const file = init.body as File;
    return json({
      fileId: query.get('fileId'),
      name: file.name,
      size: file.size,
      contentType: file.type,
      sha256: 'b'.repeat(64),
      status: 'uploaded',
    });
  }
  if (value.action === 'status') return json(connection);
  if (value.action === 'connect') return json(connection);
  if (value.action === 'disconnect') return json({ ...unconnected, revision: 'b'.repeat(32) });
  if (value.action === 'courses') return json(courseIndex(snapshot));
  if (value.action === 'attendance') return json({ source: 'tronclass', schoolId: 'pu',
    courseId: value.courseId, revision, fetchedAt: snapshot.fetchedAt, sessions: [] });
  if (value.action === 'course-grades') return json({ source: 'tronclass', schoolId: 'pu',
    courseId: value.courseId, revision: value.revision, fetchedAt: snapshot.fetchedAt,
    totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } });
  if (value.action === 'sync') {
    // The server retains the full course index but scopes private coursework.
    const courseId = value.courseId;
    if (courseId === undefined) return json(snapshot);
    return json({
      ...snapshot,
      homework: snapshot.homework.filter((row) => row.courseId === courseId),
      announcements: snapshot.announcements.filter((row) => row.courseId === courseId),
      materials: snapshot.materials.filter((row) => row.courseId === courseId),
    });
  }
  if (value.action === 'prepare') return json(prepareValue);
  if (value.action === 'cancel-preparation') return json({ status: 'cancelled',
    operationId: value.operationId, courseId: value.courseId, homeworkId: value.homeworkId });
  if (value.action === 'submit' || value.action === 'reconcile')
    return json({ status: 'submitted', operationId: value.operationId, receipt });
  throw new Error(`Unexpected request: ${String(value.action)}`);
}
async function readOverview() {
  fireEvent.click(await screen.findByRole('button', { name: '讀取跨課程作業' }));
}

async function openAssignment() {
  await readOverview();
  fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
  await screen.findByLabelText('作業內容');
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
}
async function previewAnswer(files: File[] = []) {
  await openAssignment();
  fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '我的心得' } });
  if (files.length) fireEvent.change(screen.getByLabelText('作業附件'), { target: { files } });
  fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
  fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
}

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-13T01:00:00.000Z'));
  sessionStorage.clear();
  state.platform.session = { platformAccountId: 'account-a', context: 'context-a' };
  state.platform.loading = false;
  state.platform.error = '';
  state.platform.pendingLogout = false;
  state.schoolBridge = null;
  state.firebase.user = null;
  state.firebase.loading = false;
  prepareValue = preparation;
  fetchMock.mockReset();
  fetchMock.mockImplementation(defaultResponse);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  for (const id of handoffIds.splice(0)) draftHandoffs.discardTronClassDraftHandoff(id);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('canonical school account connection', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('keeps an unsigned deep course grade tab through the first campus sign-in', () => {
    state.platform.session = null;
    render(<TronClassWorkspace campusLoginAvailable fixedDestination courseTab="grades"
      destination={{ courseId: 12, view: 'school' }} />);
    const link = screen.getByRole('link', { name: '使用 TronClass 登入 nuni' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('returnUrl')).toBe('/classroom/school/12?campus=pu&tab=grades');
    expect(calls('connect')).toHaveLength(0);
  });

  it('links an existing platform account through verified campus sign-in instead of creating only an LMS binding', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable initialTab="attendance" fromStudentCard />);
    const link = await screen.findByRole('link', { name: '連結學校身分' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.pathname).toBe('/auth/platform/campus');
    expect(href.searchParams.get('mode')).toBe('link-existing');
    expect(href.searchParams.get('school')).toBe('pu');
    expect(href.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu&tab=attendance&from=student-card');
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(screen.queryByRole('button', { name: '連接 TronClass' })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('offers identity repair for an already connected legacy LMS binding', async () => {
    render(<TronClassWorkspace campusLoginAvailable />);
    expect(await screen.findByRole('link', { name: '連結學校身分' })).toBeTruthy();
    expect(screen.getByText('已連接')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新連接／更換帳號' })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it.each([false, true])('does not send a platform operator into a permanently rejected campus link (connected: %s)', async connected => {
    state.platform.session!.isPlatformOperator = true;
    if (!connected) fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable />);
    expect(await screen.findByText('平台管理帳號無法連結學校身分，請使用個人帳號處理課務。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '返回工作區' }).getAttribute('href')).toBe('/profile/work');
    expect(screen.queryByRole('link', { name: '連結學校身分' })).toBeNull();
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(screen.queryByRole('button', { name: '連接 TronClass' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重新連接／更換帳號' })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it.each(['campus-session', 'current-bridge'] as const)('renews an expired PU connection through canonical sign-in after %s verification', async proof => {
    if (proof === 'campus-session') state.platform.session!.courseworkRevision = revision;
    else state.schoolBridge = { status: 'ready', scopeKey: JSON.stringify(['account-a', 'context-a']), busy: false };
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...unconnected, revision, account: connection.account })) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable />);
    const link = await screen.findByRole('link', { name: '重新連接學校帳號' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.pathname).toBe('/auth/platform/campus');
    expect(href.searchParams.get('mode')).toBe('link-existing');
    expect(href.searchParams.get('school')).toBe('pu');
    expect(href.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu');
    expect(link.getAttribute('target')).toBeNull();
    expect(screen.getByText('TronClass 登入已失效，請重新連接後繼續。')).toBeTruthy();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(screen.queryByRole('button', { name: '連接 TronClass' })).toBeNull();
    expect(screen.queryByRole('link', { name: '連結學校身分' })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it.each(['campus-session', 'current-bridge'] as const)('uses canonical reconnection from connected settings after %s verification', async proof => {
    if (proof === 'campus-session') state.platform.session!.courseworkRevision = revision;
    else state.schoolBridge = { status: 'ready', scopeKey: JSON.stringify(['account-a', 'context-a']), busy: false };
    render(<TronClassWorkspace campusLoginAvailable />);
    fireEvent.click(await screen.findByText('連線設定'));
    const link = screen.getByRole('link', { name: '重新連接學校帳號' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.pathname).toBe('/auth/platform/campus');
    expect(href.searchParams.get('mode')).toBe('link-existing');
    expect(href.searchParams.get('school')).toBe('pu');
    expect(href.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu');
    expect(link.getAttribute('target')).toBeNull();
    expect(screen.getByText('已連接')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新連接／更換帳號' })).toBeNull();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(screen.queryByRole('link', { name: '連結學校身分' })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('uses canonical reconnection for a verified platform account without a current LMS binding', async () => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable initialTab="attendance" fromStudentCard />);
    const link = await screen.findByRole('link', { name: '重新連接學校帳號' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu&tab=attendance&from=student-card');
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it.each(['campus-login-unavailable', 'firebase-only'] as const)('retains the existing credential path for %s', async fallback => {
    const token = vi.fn(async () => 'synthetic-firebase-token');
    if (fallback === 'firebase-only') {
      state.platform.session = null;
      state.firebase.user = { uid: 'firebase-owner', getIdToken: token };
    } else state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable={fallback === 'firebase-only'} />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    const headers = new Headers(calls('connect')[0][1]?.headers);
    expect(headers.get(fallback === 'firebase-only' ? 'Authorization' : 'X-Campus-Session'))
      .toBe(fallback === 'firebase-only' ? 'Bearer synthetic-firebase-token' : 'context-a');
    await screen.findByLabelText('課程');
  });

  it('does not add a canonical reconnect route for a linked platform operator', async () => {
    state.platform.session!.isPlatformOperator = true;
    state.platform.session!.courseworkRevision = revision;
    render(<TronClassWorkspace campusLoginAvailable />);
    await screen.findByText('已連接');
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it.each(['loading', 'pendingLogout', 'error'] as const)('retires canonical reconnect controls during platform %s', async flag => {
    state.platform.session!.courseworkRevision = revision;
    const view = render(<TronClassWorkspace campusLoginAvailable />);
    await screen.findByRole('link', { name: '重新連接學校帳號' });
    if (flag === 'error') state.platform.error = '請重新登入';
    else state.platform[flag] = true;
    view.rerender(<TronClassWorkspace campusLoginAvailable />);
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('retires an open legacy credential form when canonical campus reconnection becomes available', async () => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...unconnected, revision, account: connection.account })) : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    const password = await screen.findByLabelText('TronClass 密碼');
    fireEvent.change(password, { target: { value: 'synthetic-password' } });
    const form = password.closest('form')!;
    view.rerender(<TronClassWorkspace campusLoginAvailable />);
    expect(screen.getByRole('link', { name: '重新連接學校帳號' })).toBeTruthy();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    fireEvent.submit(form);
    expect(calls('connect')).toHaveLength(0);
  });

  it('keeps the validated homework destination, binding revision and first fragment on reconnection', async () => {
    state.platform.session!.courseworkRevision = revision;
    window.history.replaceState(null, '', '/classroom/school/12?campus=pu&tab=homework#submission#stale');
    render(<TronClassWorkspace campusLoginAvailable fixedDestination courseTab="homework"
      destination={{ courseId: 12, homeworkId: 51 }}
      workLanding={{ campus: 'pu', courseId: 12, homeworkId: 51, revision }} />);
    const link = await screen.findByRole('link', { name: '重新連接學校帳號' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('returnUrl')).toBe(`/classroom/school/12?campus=pu&tab=homework&homework=51&revision=${revision}#submission`);
    expect(link.getAttribute('href')?.endsWith('#')).toBe(true);
    expect(calls('connect')).toHaveLength(0);
  });

  it('does not treat another platform account’s completed bridge as current ownership', async () => {
    state.schoolBridge = { status: 'ready', scopeKey: JSON.stringify(['account-b', 'context-b']), busy: false };
    render(<TronClassWorkspace campusLoginAvailable />);
    expect(await screen.findByRole('link', { name: '連結學校身分' })).toBeTruthy();
    expect(calls('connect')).toHaveLength(0);
  });

  it('retains the exact course, homework and binding revision through account linking', async () => {
    render(<TronClassWorkspace campusLoginAvailable fixedDestination courseTab="homework"
      destination={{ courseId: 12, homeworkId: 51 }}
      workLanding={{ campus: 'pu', courseId: 12, homeworkId: 51, revision }} />);
    const link = await screen.findByRole('link', { name: '連結學校身分' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('returnUrl')).toBe(`/classroom/school/12?campus=pu&tab=homework&homework=51&revision=${revision}`);
  });

  it('keeps a draft in this tab while opening legacy identity repair separately', async () => {
    render(<TronClassWorkspace campusLoginAvailable />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '不能因修復身分消失的草稿' } });
    const file = new File(['draft'], '草稿附件.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [file] } });
    const link = await screen.findByRole('link', { name: '連結學校身分（另開分頁，保留此頁作業草稿）' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByDisplayValue('不能因修復身分消失的草稿')).toBeTruthy();
    expect(screen.getByText(file.name)).toBeTruthy();
    expect(calls('connect')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
  });

  it('also preserves an unacknowledged draft handoff while its fresh preparation is pending', async () => {
    const incoming = createHandoff();
    const pending = deferred<Response>();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? pending.promise : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable workLanding={incoming.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    const link = screen.getByRole('link', { name: '連結學校身分（另開分頁，保留此頁作業草稿）' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(draftHandoffs.readTronClassDraftHandoff(incoming.id, incoming.scope)).not.toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(calls('submit')).toHaveLength(0);
    expect(calls('connect')).toHaveLength(0);
  });

  it('opens canonical reconnection separately while preserving this tab’s exact draft and File', async () => {
    state.platform.session!.courseworkRevision = revision;
    render(<TronClassWorkspace campusLoginAvailable />);
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '重新連線時保留的原稿' } });
    const file = new File(['original draft attachment'], '重新連線附件.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [file] } });
    const link = screen.getByRole('link', { name: '重新連接學校帳號（另開分頁，保留此頁作業草稿）' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByDisplayValue('重新連線時保留的原稿')).toBeTruthy();
    expect(screen.getByText(file.name)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('作業附件').files?.[0]).toBe(file);
    expect(calls('connect')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
  });

  it('keeps a pending draft handoff and its return URL in the original tab during canonical reconnection', async () => {
    state.platform.session!.courseworkRevision = revision;
    const incoming = createHandoff();
    const pending = deferred<Response>();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? pending.promise : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable workLanding={incoming.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    const link = screen.getByRole('link', { name: '重新連接學校帳號（另開分頁，保留此頁作業草稿）' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('returnUrl')).toBe(buildTronClassWorkHref(incoming.landing));
    expect(draftHandoffs.readTronClassDraftHandoff(incoming.id, incoming.scope)).toEqual(incoming.draft);
    expect(acknowledge).not.toHaveBeenCalled();
    expect(calls('submit')).toHaveLength(0);
    expect(calls('connect')).toHaveLength(0);
  });

  it('withholds canonical reconnection while a homework submission is in flight', async () => {
    state.platform.session!.courseworkRevision = revision;
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'submit'
      ? pending.promise : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable />);
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '我的心得' } });
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(calls('submit')).toHaveLength(1));
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    const input = body(calls('submit')[0][1]);
    await act(async () => pending.resolve(json({ status: 'submitted', operationId: input.operationId, receipt })));
    await screen.findByText('TronClass 已確認收到');
    expect(screen.getByRole('link', { name: /重新連接學校帳號/ })).toBeTruthy();
    expect(calls('connect')).toHaveLength(0);
  });
});

describe('TronClass exact assignment landing', () => {
  const workLanding = { campus: 'pu' as const, courseId: 12, homeworkId: 51, revision };

  it('keeps the internal target through the sign-in entry without issuing school reads', () => {
    state.platform.session = null;
    render(<TronClassWorkspace workLanding={workLanding} />);
    expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href'))
      .toBe(`/classroom/login?returnUrl=${encodeURIComponent(buildTronClassWorkHref(workLanding)!)}`);
    expect(calls('status')).toHaveLength(0);
    expect(calls('sync')).toHaveLength(0);
  });

  it('waits for current status, rereads the exact course and prepares only the requested homework', async () => {
    const status = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? status.promise : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={workLanding} />);
    await waitFor(() => expect(calls('status')).toHaveLength(1));
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
    await act(async () => status.resolve(json(connection)));
    await screen.findByLabelText('作業內容');
    // The prepare request awaits the sign-in token after the editor renders.
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    expect(calls('sync').map(([, init]) => body(init))).toEqual([
      { action: 'sync', courseId: 12, revision, courseContextVersion: 1, creditContextVersion: 1 },
    ]);
    expect(calls('prepare').map(([, init]) => body(init))).toEqual([
      { action: 'prepare', courseId: 12, homeworkId: 51, revision },
    ]);
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    expect(calls('courses')).toHaveLength(0);
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('12');
  });

  it.each([
    { revision: 'b'.repeat(32) }, { expiresAt: '2026-11-12T01:00:00.000Z' },
  ])('does not reopen the previous target after binding or session expiry %j', async (patch) => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, ...patch }))
      : body(init).action === 'courses'
        ? Promise.resolve(json({ ...courseIndex(), revision: patch.revision ?? revision }))
        : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={workLanding} />);
    await screen.findByText('這個作業入口的學校連接已更新，請從目前課程重新選擇作業。');
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('retries a missing exact target without substituting another assignment', async () => {
    let attempts = 0;
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync' && ++attempts === 1
      ? Promise.resolve(json({ ...snapshot, homework: [{ ...homework, id: 52, title: '其他作業' }] }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={workLanding} />);
    await screen.findByText('目前未取得這份作業，請重新開啟或選擇其他作業。');
    expect(calls('prepare')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '重新開啟作業' }));
    await screen.findByLabelText('作業內容');
    // The prepare request awaits the sign-in token after the editor renders.
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    expect(calls('sync')).toHaveLength(2);
    expect(calls('prepare').map(([, init]) => body(init).homeworkId)).toEqual([51]);
    expect(calls('submit')).toHaveLength(0);
  });

  it.each([
    { homework: [{ ...homework, courseId: 13 }] },
    { partial: true, errors: [{ courseId: 12, area: 'homework', message: '作業讀取中斷' }] },
  ])('does not prepare a target from a wrong or incomplete source %j', async (patch) => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, ...patch })) : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={workLanding} />);
    await screen.findByRole('button', { name: '重新開啟作業' });
    expect(calls('prepare')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('retires a pending target when the user returns to the course directory', async () => {
    const source = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? source.promise : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={workLanding} />);
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
    await act(async () => source.resolve(json(snapshot)));
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('discards a late target response after the authenticated account changes', async () => {
    const source = deferred<Response>();
    const nextRevision = 'b'.repeat(32);
    fetchMock.mockImplementation((url, init) => {
      const nextAccount = (init?.headers as Record<string, string>)?.['X-Campus-Session'] === 'context-b';
      if (body(init).action === 'status' && nextAccount) return Promise.resolve(json({ ...connection,
        revision: nextRevision, account: 'student-b', studentKey: 'e'.repeat(64) }));
      if (body(init).action === 'courses' && nextAccount) return Promise.resolve(json({ ...courseIndex(), revision: nextRevision }));
      if (body(init).action === 'sync') return source.promise;
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspace workLanding={workLanding} />);
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    state.platform.session = { platformAccountId: 'account-b', context: 'context-b' };
    view.rerender(<TronClassWorkspace workLanding={workLanding} />);
    await screen.findByText('這個作業入口的學校連接已更新，請從目前課程重新選擇作業。');
    await act(async () => source.resolve(json(snapshot)));
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
  });

  it('uses the existing preview, explicit confirmation and school receipt after landing', async () => {
    render(<TronClassWorkspace workLanding={workLanding} />);
    fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '我的心得' } });
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    expect(calls('submit')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect(calls('submit')).toHaveLength(0);
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(calls('submit')).toHaveLength(1));
    expect(body(calls('submit')[0][1])).toMatchObject({ courseId: 12, homeworkId: 51, revision,
      content: '我的心得' });
    await screen.findByRole('heading', { name: 'TronClass 已確認收到' });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    await screen.findByText('TronClass 已繳交', { selector: 'span' });
  });
});

describe('TronClass local draft handoff landing', () => {
  it('waits for status, an exact fresh course read and preparation before restoring the original text and File handles', async () => {
    const handoff = createHandoff();
    const status = deferred<Response>(), sync = deferred<Response>(), prepare = deferred<Response>();
    const read = vi.spyOn(draftHandoffs, 'readTronClassDraftHandoff');
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      return action === 'status' ? status.promise : action === 'sync' ? sync.promise
        : action === 'prepare' ? prepare.promise : defaultResponse(url, init);
    });
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await waitFor(() => expect(calls('status')).toHaveLength(1));
    expect(read).not.toHaveBeenCalled();
    await act(async () => status.resolve(json(connection)));
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    await act(async () => sync.resolve(json(snapshot)));
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(screen.queryByText(handoff.draft.files[0].name)).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)?.files[0]).toBe(handoff.draft.files[0]);
    await act(async () => prepare.resolve(json(preparation)));
    expect(await screen.findByDisplayValue(handoff.draft.content)).toBeTruthy();
    expect(screen.getByText(handoff.draft.files[0].name)).toBeTruthy();
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(handoff.id, handoff.scope);
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  it.each([
    { partial: true, errors: [{ courseId: 12, area: 'materials', message: '教材讀取未完成' }] },
    { homework: [{ ...homework, id: 52 }] },
    { courses: snapshot.courses.filter(course => course.id !== 12) },
  ])('keeps the handoff unread for incomplete or mismatched source data and accepts an explicit retry: %j', async patch => {
    const handoff = createHandoff();
    const read = vi.spyOn(draftHandoffs, 'readTronClassDraftHandoff');
    let attempts = 0;
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync' && ++attempts === 1
      ? Promise.resolve(json({ ...snapshot, ...patch })) : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    const retry = await screen.findByRole('button', { name: '重新開啟作業' });
    expect(read).not.toHaveBeenCalled();
    expect(calls('prepare')).toHaveLength(0);
    fireEvent.click(retry);
    await screen.findByDisplayValue(handoff.draft.content);
    expect(calls('sync')).toHaveLength(2);
    expect(calls('prepare')).toHaveLength(1);
    expect(calls('submit')).toHaveLength(0);
  });

  it('does not consume a draft on failed preparation and restores it after a successful manual retry', async () => {
    const handoff = createHandoff();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    let attempts = 0;
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare' && ++attempts === 1
      ? Promise.resolve(json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, 503)) : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    const retry = await screen.findByRole('button', { name: '重新確認繳交條件' });
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(screen.queryByText(handoff.draft.files[0].name)).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    fireEvent.click(retry);
    await screen.findByDisplayValue(handoff.draft.content);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(calls('submit')).toHaveLength(0);
  });

  it('rechecks the ten-minute expiry after a delayed fresh prepare without exposing the draft', async () => {
    const handoff = createHandoff(), prepare = deferred<Response>();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? prepare.promise : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-13T01:10:00.000Z'));
    await act(async () => prepare.resolve(json(preparation)));
    await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(screen.queryByText(handoff.draft.files[0].name)).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(calls('submit')).toHaveLength(0);
  });

  it.each(['expired', 'missing', 'consumed'] as const)('reports an %s handoff instead of treating an empty editor as successful delivery', async reason => {
    const handoff = createHandoff();
    if (reason === 'expired') vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-13T01:10:00.000Z'));
    else if (reason === 'consumed') draftHandoffs.acknowledgeTronClassDraftHandoff(handoff.id, handoff.scope);
    else draftHandoffs.discardTronClassDraftHandoff(handoff.id);
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('prepare')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
  });

  it('restores only once through StrictMode effect replays', async () => {
    const handoff = createHandoff();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    render(<StrictMode><TronClassWorkspace workLanding={handoff.landing} /></StrictMode>);
    await screen.findByDisplayValue(handoff.draft.content);
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(handoff.id, handoff.scope);
    expect(calls('submit')).toHaveLength(0);
  });

  it.each(['owner', 'context'] as const)('rejects a handoff created by a different platform %s', async boundary => {
    const handoff = createHandoff(undefined, boundary === 'owner'
      ? { owner: 'platform:account-b' } : { context: 'context-b' });
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(calls('prepare')).toHaveLength(0);
  });

  it('does not read a platform handoff through a Firebase-only workspace', async () => {
    const handoff = createHandoff();
    const read = vi.spyOn(draftHandoffs, 'readTronClassDraftHandoff');
    state.platform.session = null;
    state.firebase.user = { uid: 'firebase-a', getIdToken: async () => 'firebase-token' };
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
    expect(read).not.toHaveBeenCalled();
    expect(calls('prepare')).toHaveLength(0);
  });

  it('retires a late preparation when navigation selects a different handoff', async () => {
    const first = createHandoff(), pending = deferred<Response>();
    let attempts = 0;
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare' && ++attempts === 1
      ? pending.promise : defaultResponse(url, init));
    const view = render(<TronClassWorkspace workLanding={first.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    const second = createHandoff({ ...first.draft, content: '第二份明確選取的草稿', files: [] });
    view.rerender(<TronClassWorkspace workLanding={second.landing} />);
    await screen.findByDisplayValue(second.draft.content);
    await act(async () => pending.resolve(json(preparation)));
    expect(screen.queryByDisplayValue(first.draft.content)).toBeNull();
    expect(screen.queryByText(first.draft.files[0].name)).toBeNull();
    expect(draftHandoffs.readTronClassDraftHandoff(first.id, first.scope)).not.toBeNull();
    expect(draftHandoffs.readTronClassDraftHandoff(second.id, second.scope)).toBeNull();
    expect(calls('submit')).toHaveLength(0);
  });

  it.each(['保留原草稿', '使用帶入草稿'])('requires a choice before replacing an existing different draft: %s', async choice => {
    const view = render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '原本繼續編輯的內容' } });
    const originalFile = new File(['earlier file'], '原本附件.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [originalFile] } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const handoff = createHandoff();
    view.rerender(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByRole('heading', { name: '這份作業已有草稿' });
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('prepare')).toHaveLength(1);
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: choice }));
    await screen.findByDisplayValue(choice === '保留原草稿' ? '原本繼續編輯的內容' : handoff.draft.content);
    expect(screen.queryByText(choice === '保留原草稿' ? handoff.draft.files[0].name : originalFile.name)).toBeNull();
    expect(screen.getByText(choice === '保留原草稿' ? originalFile.name : handoff.draft.files[0].name)).toBeTruthy();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });

  it('preserves the prior local draft when importing a chosen replacement fails its fresh preparation', async () => {
    const view = render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '仍然保留的原草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const handoff = createHandoff();
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? Promise.resolve(json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, 503)) : defaultResponse(url, init));
    view.rerender(<TronClassWorkspace workLanding={handoff.landing} />);
    fireEvent.click(await screen.findByRole('button', { name: '使用帶入草稿' }));
    await screen.findByRole('button', { name: '重新確認繳交條件' });
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    fetchMock.mockImplementation(defaultResponse);
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByDisplayValue('仍然保留的原草稿');
    expect(calls('submit')).toHaveLength(0);
  });

  it('does not overwrite different File objects merely because their names and draft text are equal', async () => {
    const view = render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '同名附件需要選擇' } });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: {
      files: [new File(['original'], '同名附件.txt', { type: 'text/plain' })],
    } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const handoff = createHandoff({ courseId: 12, homeworkId: 51, content: '同名附件需要選擇',
      files: [new File(['different'], '同名附件.txt', { type: 'text/plain' })] });
    view.rerender(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByRole('heading', { name: '這份作業已有草稿' });
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('prepare')).toHaveLength(1);
  });

  it('withdraws the incoming-draft choice when a fresh directory removes the course without consuming the handoff', async () => {
    const view = render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '仍需保留的既有內容' } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const handoff = createHandoff();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    view.rerender(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByRole('heading', { name: '這份作業已有草稿' });
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json(courseIndex({ ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z',
        courses: snapshot.courses.filter(course => course.id !== 12) }))) : defaultResponse(url, init));
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    await screen.findByText('課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。');
    expect(screen.queryByRole('heading', { name: '這份作業已有草稿' })).toBeNull();
    expect(screen.queryByRole('button', { name: '使用帶入草稿' })).toBeNull();
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    expect(calls('prepare')).toHaveLength(1);
  });

  it('does not allow another destination mount to restore the same single-use handoff', async () => {
    const handoff = createHandoff();
    const firstPrepare = deferred<Response>(), secondPrepare = deferred<Response>();
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    let preparations = 0;
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? (++preparations === 1 ? firstPrepare.promise : secondPrepare.promise) : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(2));
    await act(async () => {
      firstPrepare.resolve(json(preparation));
      secondPrepare.resolve(json(preparation));
    });
    await screen.findByDisplayValue(handoff.draft.content);
    expect(screen.getAllByDisplayValue(handoff.draft.content)).toHaveLength(1);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });

  it('keeps the handoff pending rather than evicting one of five existing page drafts', async () => {
    const items = Array.from({ length: 6 }, (_, index) => ({ ...homework, id: 51 + index, title: `作業 ${index + 1}` }));
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') return Promise.resolve(json({ ...snapshot, homework: items }));
      if (input.action === 'prepare') return Promise.resolve(json({ ...preparation, homeworkId: input.homeworkId }));
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: '作業 6' });
    for (let index = 0; index < 5; index += 1) {
      fireEvent.click(within(screen.getByRole('list', { name: '作業清單' })).getAllByRole('button')[index]);
      await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
      fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: `保留內容 ${index + 1}` } });
      fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    }
    const handoff = createHandoff({ courseId: 12, homeworkId: 56, content: '第六份帶入草稿', files: [] });
    view.rerender(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByText('本頁已保留 5 份草稿。請先繼續或清除其中一份，再開啟其他作業。');
    expect(calls('prepare')).toHaveLength(5);
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    expect(screen.getByRole('button', { name: '繼續編輯 作業 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清除 作業 1 的草稿' }));
    fireEvent.click(screen.getByRole('button', { name: '重新開啟作業' }));
    await screen.findByDisplayValue(handoff.draft.content);
    expect(calls('prepare')).toHaveLength(6);
    expect(calls('submit')).toHaveLength(0);
  });

  it('keeps an unresolved submission operation separate from the incoming editing draft', async () => {
    const handoff = createHandoff();
    const operationId = crypto.randomUUID();
    const key = pendingOperationKey('platform:account-a', connection.studentKey, revision, 12, 51);
    sessionStorage.setItem(key, operationId);
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    await act(async () => {});
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    expect(screen.queryByText(handoff.draft.files[0].name)).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBe(operationId);
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(calls('reconcile')).toHaveLength(0);
    expect(screen.getByRole('button', { name: '核對結果' })).toBeTruthy();
  });

  it('reopens an unacknowledged handoff through the same page after reconciling the older submission', async () => {
    const handoff = createHandoff(), operationId = crypto.randomUUID();
    const key = pendingOperationKey('platform:account-a', connection.studentKey, revision, 12, 51);
    sessionStorage.setItem(key, operationId);
    const acknowledge = vi.spyOn(draftHandoffs, 'acknowledgeTronClassDraftHandoff');
    let reconciled = false;
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'reconcile') {
        reconciled = true;
        return Promise.resolve(json({ status: 'submitted', operationId, receipt }));
      }
      if (input.action === 'sync' && reconciled)
        return Promise.resolve(json({ ...snapshot, homework: [{ ...homework, submitted: true }] }));
      if (input.action === 'prepare' && reconciled)
        return Promise.resolve(json({ ...preparation, receipt }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace workLanding={handoff.landing} />);
    await screen.findByText('這份作業有先前的繳交需要核對，帶入的草稿尚未接手。請先核對原操作，再重新開啟草稿。');
    expect(acknowledge).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue(handoff.draft.content)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await screen.findByText('TronClass 已確認收到');
    expect(calls('reconcile')).toHaveLength(1);
    expect(body(calls('reconcile')[0][1])).toMatchObject({ operationId, revision });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    fireEvent.click(screen.getByRole('button', { name: '重新開啟作業' }));
    await screen.findByDisplayValue(handoff.draft.content);
    expect(screen.getByText(handoff.draft.files[0].name)).toBeTruthy();
    expect(calls('sync')).toHaveLength(2);
    expect(calls('prepare')).toHaveLength(2);
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(handoff.id, handoff.scope);
    expect(draftHandoffs.readTronClassDraftHandoff(handoff.id, handoff.scope)).toBeNull();
    expect(screen.getByRole('button', { name: '預覽再次繳交內容' })).toBeTruthy();
    expect(screen.queryByLabelText('我已確認課程、作業內容與附件正確')).toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });
});



describe('direct school attendance entry', () => {
  it('waits for a school course choice, opens attendance without homework sync, and keeps the intent between courses', async () => {
    render(<TronClassWorkspace initialTab="attendance" />);
    const directory = await screen.findByRole('list', { name: '課程清單' });
    expect(calls('attendance')).toHaveLength(0);
    expect(calls('sync')).toHaveLength(0);
    fireEvent.click(within(directory).getByRole('button', { name: /開啟 資訊管理/ }));
    expect(await screen.findByText('今天沒有點名紀錄。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '點名' }).getAttribute('aria-pressed')).toBe('true');
    expect(body(calls('attendance')[0][1])).toEqual({ action: 'attendance', courseId: 12, revision });
    expect(calls('sync')).toHaveLength(0);
    expect(calls('attendance-check-in')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
    fireEvent.click(within(screen.getByRole('list', { name: '課程清單' }))
      .getByRole('button', { name: /開啟 資料庫/ }));
    await screen.findByText('今天沒有點名紀錄。');
    expect(calls('attendance').map(([, init]) => body(init).courseId)).toEqual([12, 13]);
    expect(calls('sync')).toHaveLength(0);
    expect(calls('attendance-check-in')).toHaveLength(0);
  });

  it('continues attendance through nuni sign-in and an explicit school-account connection', async () => {
    state.platform.session = null;
    let connected = false;
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      if (action === 'status') return Promise.resolve(json(connected ? connection : unconnected));
      if (action === 'connect') connected = true;
      return defaultResponse(url, init);
    });
    const page = render(<TronClassWorkspace initialTab="attendance" />);
    const login = new URL(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href')!, 'https://nuni.tw');
    expect(login.pathname).toBe('/classroom/login');
    const returned = new URL(login.searchParams.get('returnUrl')!, 'https://nuni.tw');
    expect(returned.pathname).toBe('/tronclass');
    expect(returned.searchParams.get('tab')).toBe('attendance');
    expect(fetchMock).not.toHaveBeenCalled();

    state.platform.session = { platformAccountId: 'account-a', context: 'context-a' };
    page.rerender(<TronClassWorkspace initialTab="attendance" />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: connection.account } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    expect(calls('courses')).toHaveLength(0);
    expect(calls('attendance')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    await screen.findByText('今天沒有點名紀錄。');
    expect(calls('connect')).toHaveLength(1);
    expect(calls('attendance')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(0);
    expect(calls('attendance-check-in')).toHaveLength(0);
  });

  it('shows the school picker rather than cached homework when entered for attendance', async () => {
    const scope = { kind: 'platform' as const, accountId: 'account-a', context: 'context-a', schoolId: 'pu' as const };
    publishTronClassSnapshot(scope, revision, snapshot, 'all');
    expect(readTronClassSnapshot(scope, connection)).not.toBeNull();
    render(<TronClassWorkspace initialTab="attendance" />);
    const directory = await screen.findByRole('list', { name: '課程清單' });
    expect(screen.getByRole('heading', { name: '我的課程' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
    fireEvent.click(within(directory).getByRole('button', { name: /開啟 資訊管理/ }));
    await screen.findByText('今天沒有點名紀錄。');
    expect(calls('attendance')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(0);
  });

  it('retires a pending homework read when the user switches to attendance and ignores its late failure', async () => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync' ? pending.promise : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    const signal = calls('sync')[0][1]?.signal;
    fireEvent.click(screen.getByRole('button', { name: '點名' }));
    await screen.findByText('今天沒有點名紀錄。');
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText('正在讀取這門課的作業、公告與教材…')).toBeNull();
    await act(async () => pending.resolve(json({ error: 'UNAVAILABLE', message: '過期的課務錯誤。' }, 503)));
    expect(screen.queryByText('過期的課務錯誤。')).toBeNull();
    expect(screen.getByRole('heading', { name: 'TronClass 點名' })).toBeTruthy();
    expect(calls('attendance-check-in')).toHaveLength(0);
  });

  it('keeps the ordinary entry on homework and loads homework when it is explicitly chosen after attendance', async () => {
    const page = render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    expect(screen.getByRole('button', { name: '作業' }).getAttribute('aria-pressed')).toBe('true');
    expect(calls('attendance')).toHaveLength(0);

    page.rerender(<TronClassWorkspace initialTab="attendance" />);
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '13' } });
    await screen.findByText('今天沒有點名紀錄。');
    expect(calls('sync')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '作業' }));
    await waitFor(() => expect(calls('sync')).toHaveLength(2));
    expect(body(calls('sync')[1][1]).courseId).toBe(13);
    expect(screen.queryByRole('heading', { name: 'TronClass 點名' })).toBeNull();
    expect(calls('attendance-check-in')).toHaveLength(0);
  });

  it('immediately clears attendance and the typed code when a fresh complete directory removes the current selection', async () => {
    const refreshed = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'courses' && calls('courses').length > 1) return refreshed.promise;
      if (input.action === 'attendance' && input.courseId === 12) return Promise.resolve(json({
        source: 'tronclass', schoolId: 'pu', courseId: 12, revision, fetchedAt: snapshot.fetchedAt,
        sessions: [{ id: 51, courseId: 12, title: '課堂點名', method: 'number', status: 'pending',
          isOpen: true, startedAt: '2026-11-13T00:50:00.000Z', endsAt: '2026-11-13T01:10:00.000Z',
          canCheckIn: true, blockedReason: null }],
      }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace initialTab="attendance" />);
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '13' } });
    await screen.findByText('今天沒有點名紀錄。');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    // The student can change the selected course while the directory is in flight.
    fireEvent.change(screen.getByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    fireEvent.change(await screen.findByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    expect(calls('sync')).toHaveLength(0);
    await act(async () => refreshed.resolve(json(courseIndex({ ...snapshot,
      fetchedAt: '2026-11-13T01:00:01.000Z', courses: [snapshot.courses[1]],
    }))));
    expect(screen.getByRole('list', { name: '課程清單' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '我的課程' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'TronClass 點名' })).toBeNull();
    expect(screen.queryByLabelText('課堂點名的點名碼')).toBeNull();
    expect((screen.getByLabelText('課程', { selector: 'select' }) as HTMLSelectElement).value).toBe('all');
    expect(screen.queryByRole('option', { name: /資訊管理/ })).toBeNull();
    expect(calls('attendance-check-in')).toHaveLength(0);
  });

  it.each(['partial', 'older'] as const)('keeps attendance and its selected course when a %s directory omits the course', async kind => {
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'courses' && calls('courses').length > 1) return Promise.resolve(json({
        ...courseIndex({ ...snapshot, courses: [snapshot.courses[1]],
          fetchedAt: kind === 'older' ? '2026-11-13T00:59:00.000Z' : '2026-11-13T01:00:01.000Z' }),
        ...(kind === 'partial' ? { partial: true,
          errors: [{ courseId: null, area: 'courses', message: '部分課程尚未取得。' }] } : {}),
      }));
      if (input.action === 'attendance') return Promise.resolve(json({
        source: 'tronclass', schoolId: 'pu', courseId: 12, revision, fetchedAt: snapshot.fetchedAt,
        sessions: [{ id: 51, courseId: 12, title: '課堂點名', method: 'number', status: 'pending',
          isOpen: true, startedAt: '2026-11-13T00:50:00.000Z', endsAt: '2026-11-13T01:10:00.000Z',
          canCheckIn: true, blockedReason: null }],
      }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace initialTab="attendance" />);
    fireEvent.change(await screen.findByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    fireEvent.change(await screen.findByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    await waitFor(() => expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('heading', { name: 'TronClass 點名' })).toBeTruthy();
    expect((screen.getByLabelText('課堂點名的點名碼') as HTMLInputElement).value).toBe('0123');
    expect((screen.getByLabelText('課程', { selector: 'select' }) as HTMLSelectElement).value).toBe('12');
    expect(screen.getByRole('option', { name: /資訊管理/ })).toBeTruthy();
    expect(screen.queryByText(/課程清單已變更，先前的課務已收起/)).toBeNull();
    expect(calls('sync')).toHaveLength(0);
    expect(calls('attendance-check-in')).toHaveLength(0);
  });
});

describe('TronClass native school destinations and campus overview', () => {
  it('opens a school homework from the classroom only after checking membership and its matching course', async () => {
    const studentSnapshot = { ...snapshot, courses: snapshot.courses.map(course => ({ ...course, courseRole: 'student' as const })) };
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'courses') return Promise.resolve(json(courseIndex(studentSnapshot)));
      if (input.action === 'sync') return Promise.resolve(json(studentSnapshot));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspaceContent destination={{ courseId: 12, homeworkId: 51, tab: 'homework' }} />);
    await screen.findByLabelText('作業內容');
    // The editor renders before the fresh prepare request goes out, because the
    // request first awaits the sign-in token, so wait for it rather than race it.
    await waitFor(() => expect(calls('prepare')).toHaveLength(1));
    expect(calls('sync')).toHaveLength(1);
    expect(body(calls('sync')[0][1])).toMatchObject({ courseId: 12, revision });
    expect(body(calls('prepare')[0][1])).toMatchObject({ courseId: 12, homeworkId: 51, revision });
    // Membership is checked before the homework is prepared.
    const order = fetchMock.mock.calls.map(([, init]) => body(init).action);
    expect(order.indexOf('sync')).toBeLessThan(order.indexOf('prepare'));
    expect(screen.getByRole('heading', { level: 1, name: '資訊管理' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '教材' }).getAttribute('href'))
      .toBe('/classroom/school/12?campus=pu&tab=materials');
    expect(screen.queryByLabelText('課程')).toBeNull();
    expect(calls('submit')).toHaveLength(0);
  });

  it('does not read private course contents for an address outside the verified course index', async () => {
    render(<TronClassWorkspaceContent destination={{ courseId: 999, homeworkId: 51, tab: 'homework' }} />);
    await screen.findByText('目前無法存取這門課程，請回到我的課程重新確認。');
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('does not open a similarly numbered homework from another course', async () => {
    render(<TronClassWorkspaceContent destination={{ courseId: 13, homeworkId: 51, tab: 'homework' }} />);
    await screen.findByText('這次未取得指定作業，請重新讀取這門課。');
    expect(calls('sync')).toHaveLength(1);
    expect(body(calls('sync')[0][1])).toMatchObject({ courseId: 13 });
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('does not open a personal submission editor when the school has not confirmed the student role', async () => {
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      const stripped = { ...snapshot, courses: snapshot.courses.map((course) => {
        const { courseRole: _role, studentAuthorized: _grant, ...rest } = course as typeof course & {
          courseRole?: string; studentAuthorized?: boolean };
        return rest;
      }) };
      if (input.action === 'courses') return Promise.resolve(json(courseIndex(stripped)));
      if (input.action === 'sync') return Promise.resolve(json(stripped));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspaceContent destination={{ courseId: 12, homeworkId: 51, tab: 'homework' }} />);
    await screen.findByText('目前無法確認這份作業的個人繳交權限。');
    expect(calls('prepare')).toHaveLength(0);
    expect(screen.queryByLabelText('作業內容')).toBeNull();
  });

  it('drops a late native course response after the platform account changes', async () => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'sync') return pending.promise;
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspaceContent destination={{ courseId: 12, homeworkId: 51, tab: 'homework' }} />);
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    state.platform.session = { platformAccountId: 'account-b', context: 'context-b' };
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    view.rerender(<TronClassWorkspaceContent destination={{ courseId: 12, homeworkId: 51, tab: 'homework' }} />);
    await screen.findByLabelText('TronClass 密碼');
    await act(async () => pending.resolve(json({ ...snapshot,
      courses: snapshot.courses.map(course => ({ ...course, courseRole: 'student' })),
    })));
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('prepare')).toHaveLength(0);
  });

  it('clears school data when the login expires while the workspace is open', async () => {
    state.platform.session = { platformAccountId: 'account-a', context: 'context-a', courseworkRevision: revision };
    render(<TronClassWorkspace />);
    await screen.findByRole('heading', { name: homework.title });
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(connection.expiresAt!));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await screen.findByText('TronClass 登入已失效，請重新連接後繼續。');
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
  });

  it('opens timetable and coursework from the authenticated login revision without a read button', async () => {
    state.platform.session = { platformAccountId: 'account-a', context: 'context-a', courseworkRevision: revision };
    const full = deferred<Response>();
    const scope = { kind: 'platform' as const, schoolId: 'pu' as const, accountId: 'account-a', context: 'context-a' };
    publishTronClassSnapshot(scope, revision, snapshot, 'all');
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync' ? full.promise : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByRole('region', { name: 'TronClass 課表' }, { timeout: 5000 });
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    await act(async () => full.resolve(json(snapshot)));
    await screen.findByRole('heading', { name: homework.title }, { timeout: 5000 });
    expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('region', { name: 'TronClass 課表' })).toBeTruthy();
    expect(body(calls('sync')[0][1])).toMatchObject({ revision, overviewContents: true });
    expect(calls('courses')).toHaveLength(1);
    expect(readTronClassSnapshot(scope, connection, true)?.homework).toEqual([homework]);
    for (const name of ['公告', '教材']) expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('does not restore coursework removed by a newer homework-only directory', async () => {
    state.platform.session = { platformAccountId: 'account-a', context: 'context-a', courseworkRevision: revision };
    const scope = { kind: 'platform' as const, schoolId: 'pu' as const, accountId: 'account-a', context: 'context-a' };
    const newer = { ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z', courses: [snapshot.courses[1]], homework: [] };
    publishTronClassSnapshot(scope, revision, newer, 'all');
    render(<TronClassWorkspace />);
    await screen.findByText('目前顯示較新的作業資料。公告、教材與其他活動尚待更新。');
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(readTronClassSnapshot(scope, connection, true)).toBeNull();
  });

  it('opens completed courses on demand and keeps history out of current homework and writes', async () => {
    state.platform.session = { platformAccountId: 'account-a', context: 'context-a', courseworkRevision: revision };
    const archivedCourse = { ...snapshot.courses[0], id: 21, name: '歷年資料分析', semester: '114-1',
      status: 'ended', courseRole: 'student' as const, href: 'https://tronclass.pu.edu.tw/course/21/content' };
    const archivedHomework = { ...homework, courseId: 21, courseName: archivedCourse.name, title: '歷年期末報告',
      href: 'https://tronclass.pu.edu.tw/course/21/content#/activity/51' };
    const archive = { ...snapshot, courses: [archivedCourse], homework: [archivedHomework] };
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.coursePeriod === 'ended') {
        if (input.action === 'courses') return Promise.resolve(json(courseIndex(archive)));
        if (input.action === 'sync') return Promise.resolve(json(archive));
        if (input.action === 'exams') return Promise.resolve(json({ kind: 'course-exams',
          revision, courseId: 21, fetchedAt: snapshot.fetchedAt, exams: [], partial: false }));
        if (input.action === 'course-grades') return Promise.resolve(json({ source: 'tronclass', schoolId: 'pu',
          revision, courseId: 21, fetchedAt: snapshot.fetchedAt, totalScore: { state: 'published', score: 75 },
          rawScore: { state: 'unpublished', score: null } }));
      }
      return defaultResponse(url, init);
    });

    render(<TronClassWorkspace />);
    await screen.findByRole('heading', { name: homework.title });
    expect(fetchMock.mock.calls.some(([, init]) => body(init).coursePeriod === 'ended')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '歷年課程' }));
    const archived = await screen.findByRole('button', { name: /開啟 歷年資料分析/ });
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByRole('button', { name: '讀取跨課程作業' })).toBeNull();
    expect(calls('sync')).toHaveLength(1);

    fireEvent.click(archived);
    await screen.findByRole('heading', { name: archivedHomework.title });
    expect(screen.queryByRole('button', { name: '準備作業' })).toBeNull();
    expect(screen.getByRole('link', { name: /查看原作業/ }).getAttribute('href')).toBe(archivedHomework.href);
    expect(body(calls('sync')[1][1])).toMatchObject({ courseId: 21, revision, coursePeriod: 'ended' });
    fireEvent.click(screen.getByRole('button', { name: '測驗' }));
    await screen.findByText('這門課目前沒有測驗。');
    expect(body(calls('exams')[0][1])).toMatchObject({ courseId: 21, revision, coursePeriod: 'ended' });
    fireEvent.click(screen.getByRole('button', { name: '成績' }));
    await screen.findByText('75 分');
    expect(body(calls('course-grades')[0][1])).toMatchObject({ courseId: 21, revision, coursePeriod: 'ended' });

    fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
    await screen.findByRole('button', { name: /開啟 歷年資料分析/ });
    await waitFor(() => expect(calls('courses').filter(([, init]) => body(init).coursePeriod === 'ended')).toHaveLength(2));
    expect(calls('sync')).toHaveLength(2);
    const scope = { kind: 'platform' as const, schoolId: 'pu' as const, accountId: 'account-a', context: 'context-a' };
    expect(readTronClassSnapshot(scope, connection)?.courses).toEqual(snapshot.courses);
    expect(calls('prepare')).toHaveLength(0);
  });
  it('retires a remembered overview and its editor when the current complete directory removes a course', async () => {
    const first = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    first.unmount();
    const directory = deferred<Response>();
    const oldRead = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses' ? directory.promise
      : body(init).action === 'sync' ? oldRead.promise : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '保留但暫不顯示的草稿' } });
    await readOverview();
    const oldSignal = calls('sync')[1][1]?.signal;
    expect(oldSignal?.aborted).toBe(false);
    await act(async () => directory.resolve(json(courseIndex({ ...snapshot,
      fetchedAt: '2026-11-13T01:00:01.000Z', courses: [snapshot.courses[1]],
    }))));
    expect(screen.getByText('課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。').getAttribute('role')).toBe('status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.getByRole('heading', { name: '本頁保留的作業草稿' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '繼續編輯保留的草稿' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('all');
    expect(screen.queryByRole('option', { name: '資訊管理 · 115-1 · IM101' })).toBeNull();
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => oldRead.resolve(json(snapshot)));
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
    view.unmount();
    render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    await screen.findByRole('button', { name: '讀取校方待辦' });
    expect(screen.queryByText(homework.title)).toBeNull();
  });

  it.each(['partial', 'older'] as const)('does not infer removed coursework from a %s directory', async (kind) => {
    const first = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    first.unmount();
    const directory = { ...courseIndex({ ...snapshot, courses: [snapshot.courses[1]],
      fetchedAt: kind === 'older' ? '2026-11-13T00:59:00.000Z' : '2026-11-13T01:00:01.000Z' }),
      ...(kind === 'partial' ? { partial: true,
        errors: [{ courseId: null, area: 'courses', message: '部分課程尚未取得。' }] } : {}),
    };
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json(directory)) : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByRole('heading', { name: homework.title });
    await waitFor(() => expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(false));
    if (kind === 'partial') expect(screen.getByText('課程清單不完整，可重新讀取課程清單。')).toBeTruthy();
    else expect(screen.getByRole('option', { name: '資訊管理 · 115-1 · IM101' })).toBeTruthy();
    expect(screen.queryByText(/課程清單已變更，先前的課務已收起/)).toBeNull();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)?.homework[0].title).toBe(homework.title);
    expect(calls('sync')).toHaveLength(1);
  });

});

describe('TronClass course roles', () => {
  it('keeps teaching assignments separate from personal pending work on the same account', async () => {
    const mixed: TronClassSnapshot = { ...snapshot,
      courses: snapshot.courses.map(course => course.id === 12
        ? { ...course, courseRole: 'teacher' as const, studentAuthorized: undefined }
        : { ...course, courseRole: 'student' as const, studentAuthorized: true }),
      homework: [homework, { ...homework, id: 52, courseId: 13, courseName: '資料庫', title: '自己的報告' }],
    };
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'courses') return Promise.resolve(json(courseIndex(mixed)));
      if (body(init).action === 'sync') return Promise.resolve(json(mixed));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    const roles = await screen.findByRole('list', { name: '課程清單' });
    expect(within(roles).getByRole('button', { name: /授課教師/ })).toBeTruthy();
    expect(within(roles).getByRole('button', { name: /修課學生/ })).toBeTruthy();
    expect(within(roles).queryByText('授課教師')).toBeNull();
    expect(within(roles).queryByText('修課學生')).toBeNull();
    await readOverview();
    const teacherLink = await screen.findByRole('link', { name: '前往校方查看授課作業（另開分頁）' });
    expect(teacherLink.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/12/content#/activity/51');
    expect(screen.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '授課作業，1 份' })).toBeTruthy();
    expect(within(teacherLink.closest('li')!).queryByRole('button', { name: '準備作業' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '待繳交，1 份' }));
    expect(screen.getByText('自己的報告')).toBeTruthy();
    expect(screen.queryByText('期中報告')).toBeNull();
    expect(calls('prepare')).toHaveLength(0);
  });

  it.each([undefined, 'unknown'] as const)('keeps missing or unknown course roles out of confirmed pending work: %s', async courseRole => {
    const unverified: TronClassSnapshot = { ...snapshot,
      courses: snapshot.courses.map(course => ({ ...course, courseRole, studentAuthorized: undefined })) };
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'courses') return Promise.resolve(json(courseIndex(unverified)));
      if (body(init).action === 'sync') return Promise.resolve(json(unverified));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('button', { name: '狀態待確認，1 份' });
    expect(screen.getByRole('button', { name: '待繳交，0 份' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '準備作業' })).toBeNull();
    expect(screen.getByRole('button', { name: '查看作業' })).toBeTruthy();
    expect(calls('prepare')).toHaveLength(0);
  });

  it('blocks a retained student draft after a fresh coursework read changes the course to teaching', async () => {
    render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '尚未提交的草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const changed: TronClassSnapshot = { ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z',
      courses: snapshot.courses.map(course => ({ ...course, courseRole: 'teacher', studentAuthorized: undefined })) };
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json(changed)) : defaultResponse(url, init));
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await screen.findByRole('link', { name: '前往校方查看授課作業（另開分頁）' });
    await waitFor(() => expect(screen.queryByLabelText('作業內容')).toBeNull());
    expect((screen.getByRole('button', { name: '繼續編輯保留的草稿' }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls('submit')).toHaveLength(0);
  });

  it.each(['teacher', 'unknown'] as const)('retires an open editor when a pending complete directory changes the role to %s', async courseRole => {
    const initial = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    initial.unmount();
    const directory = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? directory.promise : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    await screen.findByLabelText('作業內容');
    const changed: TronClassSnapshot = { ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z',
      courses: snapshot.courses.map(course => ({ ...course, courseRole, studentAuthorized: undefined })) };
    await act(async () => directory.resolve(json(courseIndex(changed))));
    await screen.findByText('課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。');
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('button', { name: '準備作業' })).toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
  });
});

describe('TronClass account isolation and course reads', () => {
  it('allows another unlink after a failed disconnect rechecks the surviving connection', async () => {
    let disconnects = 0;
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'disconnect' && ++disconnects === 1) {
        return Promise.resolve(json({ error: 'TRONCLASS_UNAVAILABLE' }, 503));
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '解除連接' }));
    fireEvent.click(screen.getByRole('button', { name: '確認解除連接' }));
    await waitFor(() => expect(calls('status')).toHaveLength(2));

    fireEvent.click(await screen.findByRole('button', { name: '解除連接' }));
    fireEvent.click(screen.getByRole('button', { name: '確認解除連接' }));

    await waitFor(() => expect(calls('disconnect')).toHaveLength(2));
    expect(calls('disconnect').map(([, init]) => body(init).expectedRevision)).toEqual([revision, revision]);
    await screen.findByLabelText('TronClass 密碼');
    expect(calls('connect')).toHaveLength(0);
    expect(calls('sync')).toHaveLength(0);
  });

  it('reuses an explicitly read overview on Today only after checking the same platform binding', async () => {
    const view = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    view.unmount();
    render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    await screen.findByRole('link', { name: `處理作業：${homework.title}` });
    expect(calls('status')).toHaveLength(2);
    expect(calls('sync')).toHaveLength(1);
    expect(screen.getByText('顯示上次讀取的課務，可重新讀取以更新。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新讀取校方待辦' })).toBeTruthy();
  });

  it('returns from Today to the workspace without dropping the verified overview or rereading all coursework', async () => {
    const view = render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
    await screen.findByRole('link', { name: `處理作業：${homework.title}` });
    view.unmount();
    render(<TronClassWorkspace />);
    await screen.findByRole('heading', { name: homework.title });
    expect(calls('status')).toHaveLength(3);
    expect(calls('sync')).toHaveLength(1);
    expect(screen.getByText(/課務資料讀取於/)).toBeTruthy();
  });

  it.each(['account', 'context'] as const)('does not reuse a workspace overview after the Today %s changes', async boundary => {
    const view = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    view.unmount();
    render(<TodaySchoolCoursework session={{
      accountId: boundary === 'account' ? 'account-b' : 'account-a',
      context: boundary === 'context' ? 'context-b' : 'context-a',
    }} schoolId="pu" />);
    await screen.findByRole('button', { name: '讀取校方待辦' });
    expect(screen.queryByText(homework.title)).toBeNull();
    expect(calls('sync')).toHaveLength(1);
  });

  it('does not let a later single-course read masquerade as an all-course Today overview', async () => {
    const view = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.change(screen.getByLabelText('課程', { selector: 'select' }), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
    view.unmount();
    render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    await screen.findByRole('button', { name: '讀取校方待辦' });
    expect(screen.queryByText(homework.title)).toBeNull();
    expect(calls('sync')).toHaveLength(2);
  });

  it('keeps the newest shared coursework when a later refresh returns an older source timestamp', async () => {
    let older = false;
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json(older ? { ...snapshot, fetchedAt: '2026-11-13T00:59:00.000Z' }
        : { ...snapshot, homework: [{ ...homework, submitted: true }] }))
      : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('button', { name: '已繳交，1 份' });
    older = true;
    await readOverview();
    await waitFor(() => expect(calls('sync')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('正在讀取跨課程作業…')).toBeNull());
    expect(screen.getByRole('button', { name: '已繳交，1 份' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '待繳交，0 份' })).toBeTruthy();
    view.unmount();
    render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    await screen.findByText('另有 1 份已繳交，未列入待辦。');
    expect(screen.queryByRole('link', { name: `處理作業：${homework.title}` })).toBeNull();
  });

  it.each(['editor', 'in-flight refresh'] as const)('retires the %s when the complete directory removes a course', async (active) => {
    const first = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    first.unmount();
    const directory = deferred<Response>();
    const oldRead = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses' ? directory.promise
      : body(init).action === 'sync' ? oldRead.promise : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '保留但暫不顯示的草稿' } });
    if (active === 'in-flight refresh') {
      fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
      await readOverview();
      expect(calls('sync')[1][1]?.signal?.aborted).toBe(false);
    }
    await act(async () => directory.resolve(json(courseIndex({ ...snapshot,
      fetchedAt: '2026-11-13T01:00:01.000Z', courses: [snapshot.courses[1]],
    }))));
    expect(screen.getByText('課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。').getAttribute('role')).toBe('status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.getByRole('heading', { name: '本頁保留的作業草稿' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '繼續編輯保留的草稿' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('all');
    expect(screen.queryByRole('option', { name: '資訊管理 · 115-1 · IM101' })).toBeNull();
    if (active === 'in-flight refresh') {
      expect(calls('sync')[1][1]?.signal?.aborted).toBe(true);
      await act(async () => oldRead.resolve(json(snapshot)));
    }
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
    view.unmount();
    render(<TodaySchoolCoursework session={{ accountId: 'account-a', context: 'context-a' }} schoolId="pu" />);
    await screen.findByRole('button', { name: '讀取校方待辦' });
    expect(screen.queryByText(homework.title)).toBeNull();
  });

  it.each(['partial', 'older'] as const)('does not infer removed coursework from a %s directory', async (kind) => {
    const first = render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    first.unmount();
    const directory = { ...courseIndex({ ...snapshot, courses: [snapshot.courses[1]],
      fetchedAt: kind === 'older' ? '2026-11-13T00:59:00.000Z' : '2026-11-13T01:00:01.000Z' }),
      ...(kind === 'partial' ? { partial: true,
        errors: [{ courseId: null, area: 'courses', message: '部分課程尚未取得。' }] } : {}),
    };
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json(directory)) : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByRole('heading', { name: homework.title });
    await waitFor(() => expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(false));
    if (kind === 'partial') expect(screen.getByText('課程清單不完整，可重新讀取課程清單。')).toBeTruthy();
    else expect(screen.getByRole('option', { name: '資訊管理 · 115-1 · IM101' })).toBeTruthy();
    expect(screen.queryByText(/課程清單已變更，先前的課務已收起/)).toBeNull();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)?.homework[0].title).toBe(homework.title);
    expect(calls('sync')).toHaveLength(1);
  });

  it('retries an empty directory and reads only the selected course until the overview is requested', async () => {
    let emptyDirectory = true;
    const pendingCourse = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'courses' && emptyDirectory)
        return Promise.resolve(json(courseIndex({ ...snapshot, courses: [] })));
      if (input.action === 'sync' && input.courseId === 12) return pendingCourse.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByText('玩課雲目前沒有提供課程。');
    expect(screen.queryByRole('button', { name: '讀取跨課程作業' })).toBeNull();
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
    emptyDirectory = false;
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    const course = await screen.findByLabelText('課程');
    const quickSwitch = screen.getByText('快速切換課程');
    fireEvent.click(quickSwitch);
    expect(quickSwitch.closest('details')?.open).toBe(true);
    expect(calls('courses')).toHaveLength(2);
    expect(calls('sync')).toHaveLength(0);
    fireEvent.change(course, { target: { value: '12' } });
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    expect(body(calls('sync')[0][1])).toMatchObject({ courseId: 12, revision });
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: 'all' } });
    expect(calls('sync')[0][1]?.signal?.aborted).toBe(true);
    await act(async () => pendingCourse.resolve(json(snapshot)));
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
    expect(calls('sync')).toHaveLength(1);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12, undefined]);
    expect(screen.queryByText('快速切換課程')).toBeNull();
    expect(screen.getByRole('button', { name: '重新讀取課程清單' }).textContent).toBe('重新讀取課程清單');
  });

  it('sends a logged-out visitor through nuni login before the TronClass connect step', () => {
  state.platform.session = null;
  render(<TronClassWorkspace />);
  expect(screen.getByRole('heading', { name: '連接你的學校課程' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href')).toBe(
    '/classroom/login?returnUrl=' + encodeURIComponent('/tronclass?campus=pu'),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it('offers a guest direct campus sign-in for the student card without a platform session', () => {
  state.platform.session = null;
  render(<TronClassWorkspace fromStudentCard campusLoginAvailable />);
  const login = screen.getByRole('link', { name: '使用 TronClass 登入 nuni' });
  const href = new URL(login.getAttribute('href')!, 'https://campus.local');
  expect(href.pathname).toBe('/auth/platform/campus');
  expect(href.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu&from=student-card');
});

it('preserves the student card destination through a platform sign-in', () => {
  state.platform.session = null;
  render(<TronClassWorkspace fromStudentCard />);
  expect(screen.getByRole('link', { name: '返回數位學生證' }).getAttribute('href')).toBe('/student-card?campus=pu');
  const login = screen.getByRole('link', { name: '登入 nuni' });
  expect(new URL(login.getAttribute('href')!, 'https://campus.local').searchParams.get('returnUrl'))
    .toBe('/tronclass?campus=pu&from=student-card');
});

it('opens Google login management separately from coursework only when enabled for a verified platform session', async () => {
    const linkName = '管理 nuni 的 Google 登入方式（另開分頁）';
    const view = render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    expect(screen.queryByRole('link', { name: linkName })).toBeNull();

    view.rerender(<TronClassWorkspace googleManagementEnabled />);
    const link = screen.getByRole('link', { name: linkName });
    expect(link.getAttribute('href')).toBe('/auth/platform/link/google');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');

    state.platform.pendingLogout = true;
    view.rerender(<TronClassWorkspace googleManagementEnabled />);
    expect(screen.queryByRole('link', { name: linkName })).toBeNull();
  });

it('offers optional Google linking from the coursework workspace and preserves the return to school data', async () => {
    const linkName = '綁定 Google 帳號';
    const view = render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    expect(screen.queryByRole('link', { name: linkName })).toBeNull();

    view.rerender(<TronClassWorkspace googleManagementEnabled />);
    const link = screen.getByRole('link', { name: linkName });
    const target = new URL(link.getAttribute('href')!, window.location.origin);
    expect(target.pathname).toBe('/auth/platform/link/google');
    expect(target.searchParams.get('returnUrl')).toBe('/tronclass?campus=pu');
    expect(link.getAttribute('target')).toBeNull();

    state.platform.pendingLogout = true;
    view.rerender(<TronClassWorkspace googleManagementEnabled />);
    expect(screen.queryByRole('link', { name: linkName })).toBeNull();
  });

  it('prefers the platform account even while Firebase is loading, without requesting its token', async () => {
    const token = vi.fn(async () => 'firebase-token');
    state.firebase.user = { uid: 'old-school-user', getIdToken: token };
    state.firebase.loading = true;
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    expect(token).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.every(
        ([, init]) => (init?.headers as Record<string, string>)['X-Campus-Session'] === 'context-a',
      ),
    ).toBe(true);
  });

  it.each(['loading', 'pendingLogout', 'error'] as const)(
    'does not fall back to Firebase during platform %s',
    (flag) => {
      state.firebase.user = { uid: 'school-user', getIdToken: vi.fn(async () => 'token') };
      if (flag === 'error') state.platform.error = '請重新登入';
      else state.platform[flag] = true;
      render(<TronClassWorkspace />);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('uses a current Firebase token only when the platform has no session', async () => {
    state.platform.session = null;
    state.firebase.user = { uid: 'school-user', getIdToken: vi.fn(async () => 'firebase-token') };
    render(<TronClassWorkspace googleManagementEnabled />);
    await screen.findByLabelText('課程');
    expect(screen.queryByRole('link', { name: /Google 登入方式/ })).toBeNull();
    expect(
      fetchMock.mock.calls.every(
        ([, init]) =>
          (init?.headers as Record<string, string>).Authorization === 'Bearer firebase-token',
      ),
    ).toBe(true);
  });

  it('clears the password when a connection starts and does not store credentials', async () => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) =>
      String(url) === '/api/tronclass' && body(init).action === 'status'
        ? Promise.resolve(json(unconnected))
        : body(init).action === 'connect'
          ? pending.promise
          : defaultResponse(url, init),
    );
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), {
      target: { value: 'new-student' },
    });
    expect(screen.getByText(/這筆連接會儲存在目前的 nuni 帳號。下次請用同一個 nuni 帳號登入/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), {
      target: { value: 'private-school-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    expect((screen.getByLabelText('TronClass 密碼') as HTMLInputElement).value).toBe('');
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    await act(async () => pending.resolve(json(connection)));
    await screen.findByLabelText('課程');
    expect(calls('courses')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(0);
  });

  it.each(['network', 'server', 'malformed'] as const)(
    'checks status instead of asking for the password again after an uncertain %s connect reply', async (failure) => {
      let attempted = false;
      fetchMock.mockImplementation((url, init) => {
        if (String(url) === '/api/tronclass' && body(init).action === 'status') return Promise.resolve(json(attempted ? connection : unconnected));
        if (body(init).action === 'connect') {
          attempted = true;
          if (failure === 'network') return Promise.reject(new TypeError('synthetic network failure'));
          return Promise.resolve(failure === 'server' ? json({ error: 'TRONCLASS_UNAVAILABLE' }, 503) : json({}));
        }
        return defaultResponse(url, init);
      });
      render(<TronClassWorkspace />);
      fireEvent.change(await screen.findByLabelText('TronClass 帳號'), {
        target: { value: failure === 'network' ? ' STUDENT-A ' : connection.account },
      });
      fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
      fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
      await screen.findByText('已連接');
      await screen.findByLabelText('課程');
      expect(calls('courses')).toHaveLength(1);
      expect(calls('sync')).toHaveLength(0);
      await readOverview();
      await screen.findByRole('heading', { name: homework.title });
      expect(calls('sync')).toHaveLength(1);
      expect(calls('connect')).toHaveLength(1);
      expect(calls('status')).toHaveLength(2);
      expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
      expect(calls('sync').every(([, init]) => body(init).revision === revision)).toBe(true);
    },
  );

  it.each([
    ['first connection', 'network', unconnected],
    ['first connection', 'cancel', unconnected],
    ['expired connection', 'network', { ...unconnected, revision, account: connection.account }],
    ['expired connection', 'cancel', { ...unconnected, revision, account: connection.account }],
  ] as const)('requires consent for a different account after %s is interrupted by %s', async (_state, interruption, initial) => {
    const pending = deferred<Response>();
    const otherAccount = { ...connection, account: 'student-b', userName: '同學乙' };
    let statusCount = 0;
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      if (String(url) === '/api/tronclass' && action === 'status') return Promise.resolve(json(++statusCount === 1 ? initial : otherAccount));
      if (action === 'connect') return interruption === 'cancel' ? pending.promise
        : Promise.reject(new TypeError('synthetic network failure'));
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: connection.account } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    if (interruption === 'cancel') {
      await waitFor(() => expect(calls('connect')).toHaveLength(1));
      fireEvent.click(screen.getByRole('button', { name: '取消連接' }));
    }
    await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(screen.getByText(/同學乙/)).toBeTruthy();
    expect(calls('courses')).toHaveLength(0);
    expect(calls('sync')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/tronclass/agent-permissions')).toBe(false);
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();

    // Refreshing the platform context must not bypass the unresolved consent.
    state.platform.session = { platformAccountId: 'account-a', context: 'context-b' };
    view.rerender(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await screen.findByLabelText('課程');
    expect(calls('courses')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(0);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    expect(calls('connect')).toHaveLength(1);
    expect(calls('status')).toHaveLength(3);
    expect(calls('sync')).toHaveLength(1);
    if (interruption === 'cancel') {
      await act(async () => pending.resolve(json(connection)));
      expect(screen.getByText(/同學乙/)).toBeTruthy();
    }
  });

  it.each(['login', 'recovery'] as const)('retains the consent boundary when a session refresh interrupts %s', async (stage) => {
    const pending = deferred<Response>();
    const otherAccount = { ...connection, account: 'student-b', userName: '同學乙' };
    let statusCount = 0;
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      if (String(url) === '/api/tronclass' && action === 'status') {
        statusCount++;
        if (statusCount === 1) return Promise.resolve(json(unconnected));
        if (stage === 'recovery' && statusCount === 2) return pending.promise;
        return Promise.resolve(json(otherAccount));
      }
      if (action === 'connect') return stage === 'login' ? pending.promise
        : Promise.reject(new TypeError('synthetic network failure'));
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: connection.account } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls(stage === 'login' ? 'connect' : 'status')).toHaveLength(stage === 'login' ? 1 : 2));
    state.platform.loading = true;
    view.rerender(<TronClassWorkspace />);
    state.platform.loading = false;
    view.rerender(<TronClassWorkspace />);
    await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    await act(async () => pending.resolve(json(connection)));
    expect(screen.getByText(/同學乙/)).toBeTruthy();
    expect(calls('connect')).toHaveLength(1);
    expect(calls('courses')).toHaveLength(0);
    expect(calls('sync')).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/tronclass/agent-permissions')).toBe(false);
  });

  it.each(['network', 401, 403] as const)('does not allow a second login after a %s recovery status failure until the server confirms the binding revision', async (failure) => {
    let statusCount = 0;
    const currentBinding = { ...unconnected, revision: 'c'.repeat(32) };
    fetchMock.mockImplementation((url, init) => {
      if (String(url) === '/api/tronclass' && body(init).action === 'status') {
        statusCount++;
        if (statusCount === 2) return failure === 'network'
          ? Promise.reject(new TypeError('synthetic network failure'))
          : Promise.resolve(json({ error: failure === 401 ? 'SIGN_IN_REQUIRED' : 'TRONCLASS_COURSE_ACCESS_DENIED' }, failure));
        return Promise.resolve(json(statusCount === 1 ? unconnected : currentBinding));
      }
      if (body(init).action === 'connect' && calls('connect').length === 1) {
        return Promise.reject(new TypeError('synthetic network failure'));
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: connection.account } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await screen.findByText('尚未確認這次連接是否成功。請先重新確認連接，不需要再次輸入密碼。');
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '重新確認連接' }));
    const password = await screen.findByLabelText('TronClass 密碼');
    expect((screen.getByLabelText('TronClass 帳號') as HTMLInputElement).value).toBe(connection.account);
    fireEvent.change(password, { target: { value: 'another-synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await screen.findByText('已連接');
    expect(body(calls('connect')[1][1]).expectedRevision).toBe(currentBinding.revision);
  });

  it('ignores a previous owner’s late response and destroys their in-memory draft on owner change', async () => {
    const view = render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '甲的私人草稿' } });
    const late = deferred<Response>();
    fetchMock.mockImplementation((url, init) =>
      body(init).action === 'sync' &&
      (init?.headers as Record<string, string>)['X-Campus-Session'] === 'context-a'
        ? late.promise
        : String(url) === '/api/tronclass' && body(init).action === 'status'
          ? Promise.resolve(json(unconnected))
          : defaultResponse(url, init),
    );
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    await readOverview();
    expect(calls('sync')).toHaveLength(2);
    state.platform.session = { platformAccountId: 'account-b', context: 'context-b' };
    view.rerender(<TronClassWorkspace />);
    await screen.findByLabelText('TronClass 帳號');
    expect(screen.queryByDisplayValue('甲的私人草稿')).toBeNull();
    await act(async () =>
      late.resolve(json({ ...snapshot, homework: [{ ...homework, title: '甲的秘密作業' }] })),
    );
    expect(screen.queryByText('甲的秘密作業')).toBeNull();
    expect(screen.queryByText('期中報告')).toBeNull();
  });

  it('cancels login, rereads the binding before retry, and keeps a newer login locked after an old response arrives', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const status = deferred<Response>();
    let statusCount = 0;
    let connectCount = 0;
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      if (String(url) === '/api/tronclass' && action === 'status') return ++statusCount === 1 ? Promise.resolve(json(unconnected)) : status.promise;
      if (action === 'connect') return ++connectCount === 1 ? first.promise : second.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    const firstSignal = calls('connect')[0][1]?.signal;
    expect(firstSignal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '取消連接' }));
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() => expect(calls('status')).toHaveLength(2));
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(1);
    const currentBinding = { ...unconnected, revision: 'c'.repeat(32), account: 'student-a' };
    await act(async () => status.resolve(json(currentBinding)));
    fireEvent.change(await screen.findByLabelText('TronClass 密碼'), { target: { value: 'second-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(2));
    expect(body(calls('connect')[1][1]).expectedRevision).toBe(currentBinding.revision);
    await act(async () => first.resolve(json(connection)));
    expect(screen.queryByText('已連接')).toBeNull();
    expect(screen.getByRole('button', { name: '連接中…' }).closest('fieldset')?.disabled).toBe(true);
    expect(calls('sync')).toHaveLength(0);
    await act(async () => second.resolve(json(connection)));
    expect(await screen.findByText('已連接')).toBeTruthy();
  });

  it('uses the fresh binding status if login committed before cancellation reached the server', async () => {
    const pending = deferred<Response>();
    let statusCount = 0;
    fetchMock.mockImplementation((url, init) => {
      if (String(url) === '/api/tronclass' && body(init).action === 'status') return Promise.resolve(json(++statusCount === 1 ? unconnected : connection));
      if (body(init).action === 'connect') return pending.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '取消連接' }));
    expect(await screen.findByText('已連接')).toBeTruthy();
    expect(calls('connect')).toHaveLength(1);
    await act(async () => pending.resolve(json({ ...connection, userName: '過時的帳號' })));
    expect(screen.queryByText(/過時的帳號/)).toBeNull();
  });

  it.each(['equivalent-platform-session', 'irrelevant-firebase-user'] as const)(
    'keeps an active login when %s changes without changing the active owner or context', async change => {
      const pending = deferred<Response>();
      fetchMock.mockImplementation((url, init) => String(url) === '/api/tronclass' && body(init).action === 'status'
        ? Promise.resolve(json(unconnected)) : body(init).action === 'connect'
          ? pending.promise : defaultResponse(url, init));
      const view = render(<TronClassWorkspace />);
      fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
      fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
      fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
      await waitFor(() => expect(calls('connect')).toHaveLength(1));
      const signal = calls('connect')[0][1]?.signal;
      state.platform.session = { platformAccountId: 'account-a', context: 'context-a' };
      const getIdToken = vi.fn(async () => 'unused-firebase-token');
      if (change === 'irrelevant-firebase-user') state.firebase.user = { uid: 'other-provider', getIdToken };
      view.rerender(<TronClassWorkspace />);
      expect(signal?.aborted).toBe(false);
      expect(calls('status')).toHaveLength(1);
      expect(screen.getByRole('button', { name: '連接中…' }).closest('fieldset')?.disabled).toBe(true);
      await act(async () => pending.resolve(json(connection)));
      expect(await screen.findByText('已連接')).toBeTruthy();
      expect(getIdToken).not.toHaveBeenCalled();
    },
  );

  it('keeps the same Firebase owner while using its latest token getter for a subsequent connection', async () => {
    state.platform.session = null;
    const firstToken = vi.fn(async () => 'first-synthetic-token');
    state.firebase.user = { uid: 'student-owner', getIdToken: firstToken };
    fetchMock.mockImplementation((url, init) => String(url) === '/api/tronclass' && body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    await screen.findByLabelText('TronClass 帳號');
    expect(screen.getByText(/這筆連接會儲存在目前登入網頁的帳號/)).toBeTruthy();
    const freshToken = vi.fn(async () => 'fresh-synthetic-token');
    state.firebase.user = { uid: 'student-owner', getIdToken: freshToken };
    view.rerender(<TronClassWorkspace />);
    expect(calls('status')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    expect(new Headers(calls('connect')[0][1]?.headers).get('Authorization')).toBe('Bearer fresh-synthetic-token');
    expect(firstToken).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('已連接')).toBeTruthy();
  });

  it.each(['unmount', 'owner', 'context'] as const)('aborts login on %s and never starts school reads from its late response', async change => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => String(url) === '/api/tronclass' && body(init).action === 'status'
      ? Promise.resolve(json(unconnected)) : body(init).action === 'connect'
        ? pending.promise : defaultResponse(url, init));
    const view = render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    const signal = calls('connect')[0][1]?.signal;
    if (change === 'unmount') view.unmount();
    else {
      state.platform.session = { platformAccountId: change === 'owner' ? 'account-b' : 'account-a', context: 'context-b' };
      view.rerender(<TronClassWorkspace />);
      await screen.findByLabelText('TronClass 帳號');
    }
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(json(connection)));
    expect(calls('sync')).toHaveLength(0);
    expect(calls('courses')).toHaveLength(0);
    expect(screen.queryByText('已連接')).toBeNull();
  });

  it('searches the notice body, marks it locally and opens the correct course homework', async () => {
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action !== 'sync') return defaultResponse(url, init);
      return Promise.resolve(json({
        ...snapshot,
        announcements: [{
          id: 'course:12:1', courseId: 12, courseName: homework.courseName,
          title: '繳交說明', content: '期中報告請附上研究摘要。', publishedAt: null,
          href: 'https://tronclass.pu.edu.tw/course/12', source: 'course',
        }],
      }));
    });
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('課程'), {target: {value: '12'}});
    fireEvent.click(screen.getByRole('button', {name: '公告'}));
    await screen.findByText('繳交說明');
    fireEvent.change(screen.getByLabelText('搜尋'), {target: {value: '研究摘要'}});
    const mark = screen.getByRole('button', {name:'在本頁標記已讀 繳交說明'});
    const before = fetchMock.mock.calls.length;
    fireEvent.click(mark);
    expect(mark.getAttribute('aria-pressed')).toBe('true');
    expect(fetchMock.mock.calls.length).toBe(before);
    fireEvent.click(screen.getByRole('button', {name:'前往期中報告'}));
    expect(await screen.findByLabelText('作業內容')).toBeTruthy();
    await waitFor(() => expect(body(calls('prepare').at(-1)?.[1])).toMatchObject({ courseId: 12, homeworkId: 51 }));
    expect(calls('submit')).toHaveLength(0);
  });

  it('fetches selected-course announcements and ignores a late response from a previous course', async () => {
    const older = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync' && input.courseId === 12) return older.promise;
      if (input.action === 'sync' && input.courseId === 13)
        return Promise.resolve(
          json({
            ...snapshot,
            homework: [],
            announcements: [
              {
                id: 'course:13:9',
                courseId: 13,
                courseName: '資料庫',
                title: '最新課程公告',
                content: '下週上機',
                publishedAt: null,
                href: 'https://tronclass.pu.edu.tw/course/13',
                source: 'course',
              },
            ],
          }),
        );
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    expect(calls('sync')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^公告$/ }));
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
    expect(screen.getByRole('button', { name: '作業' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^公告$/ }));
    expect(await screen.findByText('最新課程公告')).toBeTruthy();
    await act(async () => older.resolve(json(snapshot)));
    expect(screen.getByText('最新課程公告')).toBeTruthy();
  });

  it('retires an expired school session and reconnects in place without trusting its still-valid local status', async () => {
    let expired = false;
    let reconnected = false;
    const nextRevision = 'c'.repeat(32);
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (String(url) === '/api/tronclass/agent-permissions' && reconnected)
        return Promise.resolve(json({ revision: nextRevision, version: null,
          permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null }));
      if (input.action === 'connect') {
        reconnected = true;
        return Promise.resolve(json({ ...connection, revision: nextRevision }));
      }
      if (input.action === 'courses' && reconnected) return Promise.resolve(json(courseIndex({ ...snapshot, revision: nextRevision })));
      if (input.action === 'sync' && expired) return Promise.resolve(reconnected
        ? json({ ...snapshot, revision: nextRevision, homework: [{ ...homework, title: '重連後的新作業' }] })
        : json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: '期中報告' });
    await screen.findByRole('checkbox', { name: /讀取課程、作業/ });
    expired = true;
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    const account = await screen.findByLabelText('TronClass 帳號') as HTMLInputElement;
    expect(account.value).toBe('student-a');
    expect((screen.getByLabelText('TronClass 密碼') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('TronClass 登入已失效，請重新連接後繼續。')).toBeTruthy();
    expect(screen.queryByText('已連接')).toBeNull();
    expect(screen.queryByText('期中報告')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'TronClass 助理權限' })).toBeNull();
    expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url) === '/api/tronclass' && body(init).action === 'status')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'new-school-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await readOverview();
    await screen.findByRole('heading', { name: '重連後的新作業' });
    expect(screen.getByText('已連接')).toBeTruthy();
    expect(screen.queryByText('TronClass 登入已失效，請重新連接後繼續。')).toBeNull();
    expect(body(calls('connect')[0][1])).toMatchObject({ account: 'student-a', expectedRevision: revision });
    expect(sessionStorage.length).toBe(0);
    // 校方課表的保存與拒絕標記（只含雜湊）由課表自己管理；其餘作業與草稿不得寫進本機儲存。
    expect(Object.keys(localStorage).filter(key => !key.startsWith('nuni-tronclass-timetable'))).toEqual([]);
  });

  it.each([401, 403])('keeps a replacement login locked and recoverable when an old sync returns %i', async (status) => {
    const oldRead = deferred<Response>();
    const replacement = deferred<Response>();
    let reads = 0;
    let statusReads = 0;
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (String(url) === '/api/tronclass' && input.action === 'status') return ++statusReads === 1
        ? Promise.resolve(json(connection))
        : Promise.reject(new TypeError('synthetic recovery status failure'));
      if (input.action === 'sync' && ++reads === 2) return oldRead.promise;
      if (input.action === 'connect') return replacement.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    await readOverview();
    await waitFor(() => expect(calls('sync')).toHaveLength(2));
    const oldSignal = calls('sync')[1][1]?.signal;

    fireEvent.click(screen.getByRole('button', { name: '重新連接／更換帳號' }));
    fireEvent.change(screen.getByLabelText('TronClass 帳號'), { target: { value: 'student-b' } });
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'replacement-password' } });
    fireEvent.click(screen.getByRole('button', { name: '更新連接' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    const connectSignal = calls('connect')[0][1]?.signal;
    expect(oldSignal?.aborted).toBe(true);
    expect(connectSignal?.aborted).toBe(false);

    await act(async () => oldRead.resolve(json({
      error: status === 401 ? 'SIGN_IN_REQUIRED' : 'TRONCLASS_COURSE_ACCESS_DENIED',
    }, status)));
    expect(screen.getByRole('button', { name: '連接中…' }).matches(':disabled')).toBe(true);
    expect(connectSignal?.aborted).toBe(false);
    expect(calls('connect')).toHaveLength(1);
    expect(calls('status')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.queryByLabelText('課程')).toBeNull();

    // An explicit cancel must still retain this new attempt's recovery context.
    fireEvent.click(screen.getByRole('button', { name: '取消連接' }));
    await screen.findByText('尚未確認這次連接是否成功。請先重新確認連接，不需要再次輸入密碼。');
    expect(connectSignal?.aborted).toBe(true);
    expect(calls('status')).toHaveLength(2);
    expect(calls('connect')).toHaveLength(1);
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    await act(async () => replacement.resolve(json({ ...connection, account: 'student-b', revision: 'c'.repeat(32) })));
    expect(screen.getByRole('button', { name: '重新確認連接' })).toBeTruthy();
    expect(screen.queryByText('已連接')).toBeNull();
  });

  it('ignores old course and grant responses after replacing the school connection', async () => {
    const oldRead = deferred<Response>();
    const oldGrant = deferred<Response>();
    let reads = 0;
    let reconnected = false;
    const nextRevision = 'c'.repeat(32);
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (String(url) === '/api/tronclass/agent-permissions') return reconnected
        ? Promise.resolve(json({ revision: nextRevision, version: null,
            permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null }))
        : oldGrant.promise;
      if (input.action === 'connect') {
        reconnected = true;
        return Promise.resolve(json({ ...connection, revision: nextRevision }));
      }
      if (input.action === 'courses' && reconnected) return Promise.resolve(json(courseIndex({ ...snapshot, revision: nextRevision })));
      if (input.action === 'sync') {
        if (reconnected) return Promise.resolve(json({ ...snapshot, revision: nextRevision,
          homework: [{ ...homework, title: '目前連線的作業' }] }));
        if (++reads > 1) return oldRead.promise;
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: '期中報告' });
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(reads).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: '重新連接／更換帳號' }));
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'replacement-password' } });
    fireEvent.click(screen.getByRole('button', { name: '更新連接' }));
    await readOverview();
    await screen.findByRole('heading', { name: '目前連線的作業' });
    await act(async () => {
      oldRead.resolve(json({ ...snapshot, homework: [{ ...homework, title: '過時連線的私人作業' }] }));
      oldGrant.resolve(json({ revision, version: 'd'.repeat(32),
        permissions: { readCourseData: true, downloadMaterials: true, prepareHomework: true }, updatedAt: null }));
    });
    expect(screen.getByRole('heading', { name: '目前連線的作業' })).toBeTruthy();
    expect(screen.queryByText('過時連線的私人作業')).toBeNull();
    expect((screen.getByRole('checkbox', { name: /讀取課程、作業/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
  });

  it('returns an expired Agent grant to the same connection form without a status reload loop', async () => {
    fetchMock.mockImplementation((url, init) => String(url) === '/api/tronclass/agent-permissions'
      ? Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByLabelText('TronClass 密碼');
    expect(screen.getByText('TronClass 登入已失效，請重新連接後繼續。')).toBeTruthy();
    expect(screen.queryByText('期中報告')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'TronClass 助理權限' })).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === '/api/tronclass/agent-permissions')).toHaveLength(1);
  });

  it('labels an already-submitted assignment without promising its remote submission content', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, homework: [{ ...homework, submitted: true }] }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('button', { name: '查看作業' });
    expect(screen.queryByRole('button', { name: '查看繳交內容' })).toBeNull();
  });

  it('prioritizes confirmed unfinished homework and filters without conflating unknown with unsubmitted', async () => {
    const items = [
      { ...homework, id: 61, title: '已完成報告', submitted: true, deadline: '2026-11-01T00:00:00Z' },
      { ...homework, id: 62, title: '未提供期限的作業', deadline: null },
      { ...homework, id: 63, title: '狀態尚未取得的報告', submitted: null, deadline: '2026-11-13T00:00:00Z' },
      { ...homework, id: 64, title: '近期報告', deadline: '2026-11-14T00:00:00Z' },
      { ...homework, id: 65, courseId: 13, courseName: '資料庫', title: '資料庫練習', deadline: '2026-11-20T00:00:00Z' },
    ];
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, homework: items }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    const list = await screen.findByRole('list', { name: '作業清單' });
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      '近期報告', '資料庫練習', '未提供期限的作業', '狀態尚未取得的報告', '已完成報告',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '待繳交，3 份' }));
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      '近期報告', '資料庫練習', '未提供期限的作業',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '狀態待確認，1 份' }));
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['狀態尚未取得的報告']);
    expect(within(list).getByText('狀態待確認')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '已繳交，1 份' }));
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['已完成報告']);
    fireEvent.click(screen.getByRole('button', { name: '全部作業，5 份' }));
    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '資料庫' } });
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['資料庫練習']);
    expect(screen.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '狀態待確認，0 份' })).toBeTruthy();
    expect(calls('sync')).toHaveLength(1);
  });
});

describe('TronClass submission confirmation', () => {
  it('locks the return to the assignment list until the active submission is confirmed', async () => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') return Promise.resolve(json({ ...snapshot,
        homework: [homework, { ...homework, id: 52, title: '另一份作業' }] }));
      if (input.action === 'submit') return pending.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    const list = await screen.findByRole('list', { name: '作業清單' });
    fireEvent.click(within(list).getAllByRole('button', { name: '準備作業' })[0]);
    await screen.findByLabelText('作業內容');
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '我的心得' } });
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(calls('submit')).toHaveLength(1));
    const back = screen.getByRole('button', { name: '返回作業清單' }) as HTMLButtonElement;
    expect(back.disabled).toBe(true);
    fireEvent.click(back);
    expect(screen.getByRole('heading', { level: 2, name: '期中報告' })).toBeTruthy();
    expect((screen.getByLabelText('課程') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls('courses')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(1);
    expect(calls('prepare')).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 2, name: '期中報告' })).toBeTruthy();
    const input = body(calls('submit')[0][1]);
    await act(async () => pending.resolve(json({ status: 'submitted', operationId: input.operationId, receipt })));
    await screen.findByText('TronClass 已確認收到');
    expect(back.disabled).toBe(false);
    fireEvent.click(back);
    const returnedList = screen.getByRole('list', { name: '作業清單' });
    expect(within(returnedList).getByRole('button', { name: '準備作業' })).toBeTruthy();
    expect(within(returnedList).getByRole('button', { name: '查看作業' })).toBeTruthy();
  });

  it('keeps the active assignment mounted during submission even when another assignment is clicked', async () => {
    const pending = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') return Promise.resolve(json({ ...snapshot,
        homework: [homework, { ...homework, id: 52, title: '另一份作業' }] }));
      if (input.action === 'submit') return pending.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    const list = await screen.findByRole('list', { name: '作業清單' });
    fireEvent.click(within(list).getAllByRole('button', { name: '準備作業' })[0]);
    await screen.findByLabelText('作業內容');
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '我的心得' } });
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(calls('submit')).toHaveLength(1));
    const assignmentButtons = within(list).getAllByRole('button') as HTMLButtonElement[];
    expect(assignmentButtons.every((button) => button.disabled)).toBe(true);
    fireEvent.click(assignmentButtons[1]);
    const chooseCourse = screen.getByLabelText('課程') as HTMLSelectElement;
    const refreshDirectory = screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement;
    expect(chooseCourse.disabled).toBe(true);
    expect(refreshDirectory.disabled).toBe(true);
    fireEvent.change(chooseCourse, { target: { value: '13' } });
    fireEvent.click(refreshDirectory);
    expect(calls('courses')).toHaveLength(1);
    expect(calls('sync')).toHaveLength(1);
    expect(calls('prepare')).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 2, name: '期中報告' })).toBeTruthy();
    const input = body(calls('submit')[0][1]);
    await act(async () => pending.resolve(json({ status: 'submitted', operationId: input.operationId, receipt })));
    await screen.findByText('TronClass 已確認收到');
    expect(within(list).getAllByRole('button').every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('retires an older overview after confirmation without preventing a later authoritative refresh', async () => {
    const oldRead = deferred<Response>();
    let reads = 0;
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'sync' && ++reads === 2) return oldRead.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(reads).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('TronClass 已確認收到');
    expect(screen.getByRole('button', { name: '已繳交，1 份' })).toBeTruthy();
    await act(async () => oldRead.resolve(json(snapshot)));
    expect(within(screen.getByRole('list', { name: '作業清單' })).getByText('TronClass 已繳交')).toBeTruthy();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
    expect((screen.getByRole('button', { name: '讀取跨課程作業' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy());
    expect(reads).toBe(3);
  });

  it('ignores a directory read started before the receipt and accepts a later authoritative refresh', async () => {
    const oldDirectory = deferred<Response>();
    fetchMock.mockImplementation((url, init) =>
      body(init).action === 'courses' && calls('courses').length === 2 ? oldDirectory.promise : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    await waitFor(() => expect(calls('courses')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: '準備作業' }));
    await waitFor(() => expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '我的心得' } });
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('TronClass 已確認收到');
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.getByRole('button', { name: '已繳交，1 份' })).toBeTruthy();
    await act(async () => oldDirectory.resolve(json(courseIndex({ ...snapshot, courses: [snapshot.courses[1]] }))));
    expect(within(screen.getByRole('list', { name: '作業清單' })).getByText('TronClass 已繳交')).toBeTruthy();
    expect(readTronClassSnapshot({ kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu' }, connection)).toBeNull();
    await readOverview();
    await screen.findByRole('button', { name: '待繳交，1 份' });
    expect(calls('sync')).toHaveLength(2);
  });

  it('locks assignment changes only while an uncertain operation is being checked', async () => {
    const pendingCheck = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'submit') return Promise.resolve(json({ status: 'unknown', operationId: input.operationId, receipt: null }));
      if (input.action === 'reconcile') return pendingCheck.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('核對繳交結果');
    const back = screen.getByRole('button', { name: '返回作業清單' }) as HTMLButtonElement;
    expect(back.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await waitFor(() => expect(calls('reconcile')).toHaveLength(1));
    expect(back.disabled).toBe(true);
    expect((screen.getByRole('button', { name: '重新連接／更換帳號' }) as HTMLButtonElement).disabled).toBe(true);
    const input = body(calls('reconcile')[0][1]);
    await act(async () => pendingCheck.resolve(json({ status: 'unknown', operationId: input.operationId, receipt: null })));
    expect(back.disabled).toBe(false);
    fireEvent.click(back);
    expect(screen.getByRole('list', { name: '作業清單' })).toBeTruthy();
    expect(sessionStorage.length).toBe(1);
  });

  it('returns an expired assignment preparation to the connection form before any write', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare'
      ? Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    await screen.findByLabelText('TronClass 密碼');
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
  });

  it('keeps the recovery operation after an expired upload without advancing to final submission', async () => {
    fetchMock.mockImplementation((url, init) => init?.method === 'PUT'
      ? Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await previewAnswer([new File(['report'], 'report.pdf', { type: 'application/pdf' })]);
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByLabelText('TronClass 密碼');
    expect(calls('submit')).toHaveLength(0);
    expect(sessionStorage.length).toBe(1);
    expect((screen.getByRole('button', { name: '連接 TronClass' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(['submit', 'reconcile'] as const)(
    'keeps the operation after an expired %s and only verifies it with the replacement session',
    async (failureAction) => {
      let reconnected = false;
      const nextRevision = 'c'.repeat(32);
      fetchMock.mockImplementation((url, init) => {
        const input = body(init);
        if (String(url) === '/api/tronclass/agent-permissions' && reconnected)
          return Promise.resolve(json({ revision: nextRevision, version: null,
            permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null }));
        if (input.action === 'connect') {
          reconnected = true;
          return Promise.resolve(json({ ...connection, revision: nextRevision }));
        }
        if (input.action === failureAction && !reconnected)
          return Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401));
        if (input.action === 'submit') return Promise.resolve(json({ status: 'unknown', operationId: input.operationId, receipt: null }));
        if (reconnected && input.action === 'courses') return Promise.resolve(json(courseIndex({ ...snapshot, revision: nextRevision })));
        if (reconnected && input.action === 'sync') return Promise.resolve(json({ ...snapshot, revision: nextRevision }));
        if (reconnected && input.action === 'prepare') return Promise.resolve(json({ ...preparation, revision: nextRevision }));
        return defaultResponse(url, init);
      });
      render(<TronClassWorkspace />);
      await previewAnswer();
      fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
      if (failureAction === 'reconcile') {
        await screen.findByText('核對繳交結果');
        fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
      }
      await screen.findByLabelText('TronClass 密碼');
      expect(sessionStorage.length).toBe(1);
      const operationId = body(calls('submit')[0][1]).operationId;
      expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe(operationId);
      fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'reconnected-password' } });
      fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
      await readOverview();
      fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
      await screen.findByText('核對繳交結果');
      expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
      await screen.findByText('TronClass 已確認收到');
      expect(calls('submit')).toHaveLength(1);
      expect(body(calls('reconcile').at(-1)![1])).toMatchObject({ operationId, revision: nextRevision });
      expect(sessionStorage.length).toBe(0);
    },
  );

  it('allows local preparation when the tenant cannot submit and never uploads or sends', async () => {
    prepareValue = {
      ...preparation,
      canSubmit: false,
      blockedReason: '這所學校的作業繳交尚未開放。',
    };
    render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [new File(['report'], 'report.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect(screen.getByText('這所學校的作業繳交尚未開放。')).toBeTruthy();
    expect(screen.getByText('請在原作業重新選取要繳交的附件。')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: '我已確認課程、作業內容與附件正確' })).toBeNull();
    expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
    expect(screen.getByRole('link', { name: /在 TronClass 查看原作業/ }).getAttribute('href')).toBe(
      homework.href,
    );
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
  });

  it('uploads files in order after explicit confirmation and waits for a scoped school receipt', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const queued: {
      url: string;
      init: RequestInit;
      pending: ReturnType<typeof deferred<Response>>;
    }[] = [];
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'PUT') {
        const pending = queued.length === 0 ? first : second;
        queued.push({ url: String(url), init, pending });
        return pending.promise;
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await previewAnswer([
      new File(['report'], 'report.pdf', { type: 'application/pdf' }),
      new File(['answer'], 'answer.txt', { type: 'text/plain' }),
    ]);
    expect(queued).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(calls('submit')).toHaveLength(0);
    await act(async () => first.resolve(await defaultResponse(queued[0].url, queued[0].init)));
    await waitFor(() => expect(queued).toHaveLength(2));
    expect(calls('submit')).toHaveLength(0);
    await act(async () => second.resolve(await defaultResponse(queued[1].url, queued[1].init)));
    expect(await screen.findByText('TronClass 已確認收到')).toBeTruthy();
    expect(calls('submit')).toHaveLength(1);
    const submitted = body(calls('submit')[0][1]);
    expect(submitted.confirmed).toBe(true);
    expect(submitted.attachments).toHaveLength(2);
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps an uncertain submission as verification-only, including after reopening the page', async () => {
    fetchMock.mockImplementation((url, init) =>
      body(init).action === 'submit'
        ? Promise.resolve(
            json({ status: 'unknown', operationId: body(init).operationId, receipt: null }),
          )
        : defaultResponse(url, init),
    );
    const view = render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    expect(await screen.findByText('核對繳交結果')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).not.toContain('我的心得');
    view.unmount();
    render(<TronClassWorkspace />);
    await readOverview();
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    expect(await screen.findByText('核對繳交結果')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    expect(await screen.findByText('TronClass 已確認收到')).toBeTruthy();
    expect(calls('submit')).toHaveLength(1);
    expect(calls('reconcile')).toHaveLength(1);
  });

  it('unlocks a pending draft only when reconciliation explicitly confirms the submission never started', async () => {
    let checks = 0;
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'submit')
        return Promise.resolve(
          json({ status: 'unknown', operationId: input.operationId, receipt: null }),
        );
      if (input.action === 'reconcile') {
        ++checks;
        return Promise.resolve(
          checks === 1
            ? json({ error: 'TRONCLASS_OPERATION_NOT_FOUND', message: '尚未找到紀錄。' }, 404)
            : json({ error: 'TRONCLASS_SUBMISSION_NOT_STARTED', message: '已確認尚未送出。' }, 409),
        );
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('核對繳交結果');
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await screen.findByText('尚未找到紀錄。');
    expect(screen.getByText('核對繳交結果')).toBeTruthy();
    expect(sessionStorage.length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await screen.findByText('已確認未送出，請重新核對後再繳交。');
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('我的心得');
    expect(sessionStorage.length).toBe(0);
    expect(calls('submit')).toHaveLength(1);
  });

  it('treats a success-shaped receipt for another homework as unknown', async () => {
    fetchMock.mockImplementation((url, init) =>
      body(init).action === 'submit'
        ? Promise.resolve(
            json({
              status: 'submitted',
              operationId: body(init).operationId,
              receipt: { ...receipt, homeworkId: 999 },
            }),
          )
        : defaultResponse(url, init),
    );
    render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    expect(await screen.findByText('核對繳交結果')).toBeTruthy();
    expect(screen.queryByText('TronClass 已確認收到')).toBeNull();
    expect(sessionStorage.length).toBe(1);
  });

  it('restores an uncertain operation after reconnecting and reconciles with the new revision', async () => {
    fetchMock.mockImplementation((url, init) =>
      body(init).action === 'submit'
        ? Promise.resolve(
            json({ status: 'unknown', operationId: body(init).operationId, receipt: null }),
          )
        : defaultResponse(url, init),
    );
    const view = render(<TronClassWorkspace />);
    await previewAnswer();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('核對繳交結果');
    const previousOperation = body(calls('submit')[0][1]).operationId;
    view.unmount();
    const nextRevision = 'c'.repeat(32);
    fetchMock.mockImplementation((url, init) => {
      const action = body(init).action;
      if (String(url) === '/api/tronclass/agent-permissions') return Promise.resolve(json({
        revision: nextRevision, version: null,
        permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null,
      }));
      if (String(url) === '/api/tronclass' && action === 'status')
        return Promise.resolve(json({ ...connection, revision: nextRevision }));
      if (action === 'courses') return Promise.resolve(json(courseIndex({ ...snapshot, revision: nextRevision })));
      if (action === 'sync') return Promise.resolve(json({ ...snapshot, revision: nextRevision }));
      if (action === 'prepare')
        return Promise.resolve(json({ ...preparation, revision: nextRevision }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    await screen.findByText('核對繳交結果');
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await screen.findByText('TronClass 已確認收到');
    expect(calls('submit')).toHaveLength(1);
    expect(body(calls('reconcile')[0][1])).toMatchObject({
      revision: nextRevision,
      operationId: previousOperation,
    });
  });

  it('rechecks changed permissions before uploading or submitting', async () => {
    render(<TronClassWorkspace />);
    await previewAnswer([new File(['report'], 'report.pdf', { type: 'application/pdf' })]);
    prepareValue = { ...preparation, canSubmit: false, blockedReason: '作業已截止。' };
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('作業內容')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
  });

  it.each([false, true])(
    'cancels the retained preparation before a fresh operation after partial upload failure; remove failed file: %s',
    async (removeFailed) => {
      let uploadCount = 0;
      const operations: string[] = [];
      fetchMock.mockImplementation((url, init) => {
        if (init?.method === 'PUT') {
          operations.push(new URL(String(url), 'https://nuni.tw').searchParams.get('operationId')!);
          ++uploadCount;
          if (uploadCount === 2)
            return Promise.resolve(
              json({ error: 'TRONCLASS_UPLOAD_UNCONFIRMED', message: '附件上傳未完成。' }, 409),
            );
        }
        return defaultResponse(url, init);
      });
      render(<TronClassWorkspace />);
      await previewAnswer([
        new File(['report'], 'report.pdf', { type: 'application/pdf' }),
        new File(['answer'], 'answer.txt', { type: 'text/plain' }),
      ]);
      fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(calls('submit')).toHaveLength(0);
      expect(sessionStorage.length).toBe(1);
      expect(screen.getByRole('heading', { name: '核對繳交結果' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: '預覽繳交內容' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '停止準備並返回編輯' }));
      await screen.findByText('已停止這次準備。內容與附件已保留，請重新預覽後再繳交。');
      expect(body(calls('cancel-preparation')[0][1])).toEqual({ action: 'cancel-preparation',
        operationId: operations[0], revision, courseId: 12, homeworkId: 51 });
      expect(sessionStorage.length).toBe(0);
      expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('我的心得');
      if (removeFailed) fireEvent.click(screen.getByRole('button', { name: '移除 answer.txt' }));
      fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
      fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
      fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
      expect(await screen.findByText('TronClass 已確認收到')).toBeTruthy();
      expect(operations[0]).toBe(operations[1]);
      expect(operations[2]).not.toBe(operations[0]);
      expect(uploadCount).toBe(removeFailed ? 3 : 4);
      expect(body(calls('submit')[0][1]).attachments).toHaveLength(removeFailed ? 1 : 2);
    },
  );

  it('does not start the first upload when its recovery operation cannot be saved', async () => {
    render(<TronClassWorkspace />);
    await previewAnswer([new File(['report'], 'report.pdf', { type: 'application/pdf' })]);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('storage unavailable'); });
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByText('此瀏覽器無法保留繳交查證紀錄，請允許網站儲存空間後重試，或開啟原作業。');
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
    expect(calls('submit')).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('我的心得');
    expect(screen.getByText('report.pdf')).toBeTruthy();
  });

  it('does not continue an in-flight upload into submission after the owner changes', async () => {
    const upload = deferred<Response>();
    let captured: { url: string; init: RequestInit } | undefined;
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'PUT') {
        captured = { url: String(url), init };
        return upload.promise;
      }
      return defaultResponse(url, init);
    });
    const view = render(<TronClassWorkspace />);
    await previewAnswer([new File(['report'], 'report.pdf', { type: 'application/pdf' })]);
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await waitFor(() => expect(captured).toBeDefined());
    state.platform.session = { platformAccountId: 'account-b', context: 'context-b' };
    view.rerender(<TronClassWorkspace />);
    await act(async () => upload.resolve(await defaultResponse(captured!.url, captured!.init)));
    expect(calls('submit')).toHaveLength(0);
    expect(screen.queryByText('我的心得')).toBeNull();
  });
});

describe('TronClass material downloads', () => {
  const material = {
    id: 71,
    courseId: 12,
    courseName: '資訊管理',
    title: '期中教材',
    type: 'courseware_activity',
    href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/71',
    files: [
      {
        name: '講義.pdf',
        allowDownload: true,
        downloadHref: 'https://tronclass.pu.edu.tw/api/uploads/material-key/blob',
      },
    ],
  };
  function downloadResponse() {
    return new Response('%PDF-1.7\nfixture', {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('講義.pdf')}`,
      },
    });
  }
  function serveMaterial(download: () => Promise<Response>) {
    fetchMock.mockImplementation((url, init) => {
      if (String(url) === '/api/tronclass/material-download') return download();
      const input = body(init);
      if (input.action === 'sync' && input.courseId === 12)
        return Promise.resolve(json({ ...snapshot, materials: [material] }));
      return defaultResponse(url, init);
    });
  }
  async function showMaterial() {
    await screen.findByLabelText('課程');
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^教材$/ }));
    return screen.findByRole('button', { name: '下載 講義.pdf' });
  }

  it('reads a text-only material in the workspace without opening its school page', async () => {
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync' && input.courseId === 12) return Promise.resolve(json({
        ...snapshot, materials: [{ ...material, content: '請先閱讀第三章', files: [] }],
      }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^教材$/ }));
    expect(await screen.findByText('請先閱讀第三章')).toBeTruthy();
    expect(fetchMock.mock.calls.every(([url]) => !String(url).startsWith('https://tronclass.'))).toBe(true);
  });

  it('downloads a material through the current nuni identity with the verified file scope', async () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:material');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    serveMaterial(async () => downloadResponse());
    render(<TronClassWorkspace />);
    fireEvent.click(await showMaterial());
    await screen.findByText('已開始下載。');
    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect((click.mock.instances[0] as HTMLAnchorElement).download).toBe('講義.pdf');
    const request = fetchMock.mock.calls.find(
      ([url]) => String(url) === '/api/tronclass/material-download',
    )!;
    expect(body(request[1])).toEqual({
      courseId: 12,
      activityId: 71,
      uploadKey: 'material-key',
      revision,
    });
    expect(request[1]?.headers).toMatchObject({ 'X-Campus-Session': 'context-a' });
  });

  it('opens another school\'s material on its own TronClass page instead of the nuni download', async () => {
    const otherSchoolFile = 'https://ilearn.thu.edu.tw/api/uploads/material-key/blob';
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync' && input.courseId === 12) return Promise.resolve(json({
        ...snapshot, materials: [{ ...material, files: [{ ...material.files[0], downloadHref: otherSchoolFile }] }],
      }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^教材$/ }));
    const link = await screen.findByRole('link', { name: /在 TronClass 下載 講義\.pdf/ });
    expect(link.getAttribute('href')).toBe(otherSchoolFile);
    expect(screen.queryByRole('button', { name: '下載 講義.pdf' })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/tronclass/material-download')).toBe(false);
  });

  it('shows a download denial without creating a file and keeps the original material link', async () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    serveMaterial(async () =>
      json(
        { error: 'TRONCLASS_MATERIAL_DOWNLOAD_DENIED', message: '老師目前未開放下載這份附件。' },
        403,
      ),
    );
    render(<TronClassWorkspace />);
    fireEvent.click(await showMaterial());
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '老師目前未開放下載這份附件。',
    );
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /開啟原始教材/ }).getAttribute('href')).toBe(
      material.href,
    );
  });

  it('returns an expired material download to the connection form without creating a file', async () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    serveMaterial(async () => json(
      { error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401,
    ));
    render(<TronClassWorkspace />);
    fireEvent.click(await showMaterial());
    await screen.findByLabelText('TronClass 密碼');
    expect(screen.getByText('TronClass 登入已失效，請重新連接後繼續。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '下載 講義.pdf' })).toBeNull();
    expect(screen.queryByText('期中教材')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'TronClass 助理權限' })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('does not download a previous owner’s file after the account changes', async () => {
    const pending = deferred<Response>();
    const create = vi.spyOn(URL, 'createObjectURL');
    serveMaterial(() => pending.promise);
    const view = render(<TronClassWorkspace />);
    fireEvent.click(await showMaterial());
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url) === '/api/tronclass/material-download'),
      ).toBe(true),
    );
    state.platform.session = { platformAccountId: 'account-b', context: 'context-b' };
    view.rerender(<TronClassWorkspace />);
    await act(async () => pending.resolve(downloadResponse()));
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByText('已開始下載。')).toBeNull();
  });
});

describe('TronClass page-memory draft recovery', () => {
  const nextRevision = 'e'.repeat(32);
  const privateText = '尚在整理的私人作業文字';
  const privateFile = () => new File(['my report'], '本頁報告.pdf', { type: 'application/pdf' });

  function serveRecovery(options: {
    studentKey?: string | null;
    missingHomework?: boolean;
    prepareAfterReconnect?: () => Promise<Response>;
    expireSubmit?: boolean;
  } = {}) {
    const flags = { expired: false, reconnected: false, failConnect: false, disconnected: false };
    const nextKey = Object.prototype.hasOwnProperty.call(options, 'studentKey')
      ? options.studentKey : connection.studentKey;
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (String(url) === '/api/tronclass/agent-permissions') return Promise.resolve(json({
        revision: flags.reconnected ? nextRevision : revision, version: null,
        permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false }, updatedAt: null,
      }));
      if (input.action === 'status') return Promise.resolve(json(flags.disconnected ? unconnected :
        flags.reconnected ? { ...connection, revision: nextRevision, studentKey: nextKey } : connection));
      if (input.action === 'disconnect') {
        flags.disconnected = true;
        return Promise.resolve(json({ ...unconnected, revision: 'f'.repeat(32) }));
      }
      if (input.action === 'connect') {
        if (flags.failConnect) return Promise.resolve(json({ error: 'TRONCLASS_INVALID_CREDENTIALS' }, 401));
        flags.reconnected = true;
        flags.disconnected = false;
        return Promise.resolve(json({ ...connection, revision: nextRevision, studentKey: nextKey }));
      }
      if (input.action === 'courses') return Promise.resolve(json(courseIndex({ ...snapshot, revision: flags.reconnected ? nextRevision : revision })));
      if (input.action === 'sync') {
        if (flags.reconnected) return Promise.resolve(json({ ...snapshot, revision: nextRevision,
          homework: options.missingHomework ? [] : snapshot.homework }));
        if (flags.expired) return Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED' }, 401));
      }
      if (input.action === 'prepare' && flags.expired && !flags.reconnected) {
        return Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED' }, 401));
      }
      if (input.action === 'prepare' && flags.reconnected) return options.prepareAfterReconnect?.() ??
        Promise.resolve(json({ ...preparation, revision: nextRevision }));
      if (input.action === 'submit' && options.expireSubmit) {
        flags.expired = true;
        return Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED' }, 401));
      }
      return defaultResponse(url, init);
    });
    return flags;
  }

  async function editDraft() {
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: privateText } });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [privateFile()] } });
  }

  async function expire(flags: ReturnType<typeof serveRecovery>) {
    flags.expired = true;
    fireEvent.click(screen.getByRole('link', { name: '在 TronClass 查看原作業（另開分頁）' }));
    fireEvent.click(screen.getByRole('button', { name: '重新核對這份作業' }));
    await screen.findByLabelText('TronClass 密碼');
    expect(screen.queryByDisplayValue(privateText)).toBeNull();
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
  }

  async function reconnect() {
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'new-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await screen.findByText('已連接');
    await screen.findByLabelText('課程');
  }

  it('restores text and files only after the same verified school identity and a fresh assignment read', async () => {
    const pendingPrepare = deferred<Response>();
    const flags = serveRecovery({ prepareAfterReconnect: () => pendingPrepare.promise });
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    expect(screen.getByText(/本頁暫時保留了作業文字與附件/)).toBeTruthy();
    expect(sessionStorage.length).toBe(0);
    // 校方課表的保存與拒絕標記（只含雜湊）由課表自己管理；其餘作業與草稿不得寫進本機儲存。
    expect(Object.keys(localStorage).filter(key => !key.startsWith('nuni-tronclass-timetable'))).toEqual([]);
    await reconnect();
    const reads = calls('sync').length;
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await waitFor(() => expect(calls('sync')).toHaveLength(reads + 1));
    expect(body(calls('sync')[reads][1])).toMatchObject({ courseId: 12, revision: nextRevision });
    const input = await screen.findByLabelText('作業內容') as HTMLTextAreaElement;
    expect(input.value).toBe('');
    expect(input.disabled).toBe(true);
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    await act(async () => pendingPrepare.resolve(json({ ...preparation, revision: nextRevision })));
    expect((await screen.findByDisplayValue(privateText) as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.getByText('本頁報告.pdf')).toBeTruthy();
    expect(screen.getByText(/已選取/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect((screen.getByLabelText('我已確認課程、作業內容與附件正確') as HTMLInputElement).checked).toBe(false);
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);
    expect(Object.keys(localStorage).filter(key => !key.startsWith('nuni-tronclass-timetable'))).toEqual([]);
  });

  it.each([undefined, null, 'f'.repeat(64)])(
    'does not restore for a missing or different verified student key: %s', async (studentKey) => {
      const flags = serveRecovery({ studentKey });
      render(<TronClassWorkspace />);
      await editDraft();
      await expire(flags);
      await reconnect();
      expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
      await openAssignment();
      expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
      expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    },
  );

  it.each(['', 'same-student', 'a'.repeat(63), 'A'.repeat(64)])(
    'rejects a malformed student key without revealing the retained draft: %s', async (studentKey) => {
      const flags = serveRecovery({ studentKey });
      render(<TronClassWorkspace />);
      await editDraft();
      await expire(flags);
      fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'new-password' } });
      fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
      await screen.findByText('尚未確認這次連接是否成功。請先重新確認連接，不需要再次輸入密碼。');
      expect(calls('connect')).toHaveLength(1);
      expect(calls('status')).toHaveLength(2);
      expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
      expect(screen.queryByText('已連接')).toBeNull();
      expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
      expect(screen.queryByDisplayValue(privateText)).toBeNull();
      expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    },
  );

  it('does not disclose a draft when the reconnected student can no longer read the assignment', async () => {
    const flags = serveRecovery({ missingHomework: true });
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    await reconnect();
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByText('目前沒有符合條件的資料。');
    const resume = screen.getByRole('button', { name: '繼續編輯保留的草稿' });
    expect((resume as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByDisplayValue(privateText)).toBeNull();
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    expect(calls('prepare')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '清除保留的草稿' }));
    expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
  });

  it('can discard a draft while its course is being looked up without reopening the editor', async () => {
    const flags = serveRecovery();
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    await reconnect();
    const pendingCourse = deferred<Response>();
    fetchMock.mockImplementationOnce(() => pendingCourse.promise);
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    fireEvent.click(screen.getByRole('button', { name: '清除保留的草稿' }));
    await act(async () => pendingCourse.resolve(json({ ...snapshot, revision: nextRevision })));
    await screen.findByRole('heading', { name: homework.title });
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('heading', { name: '本頁保留的作業草稿' })).toBeNull();
    expect(calls('prepare')).toHaveLength(2);
  });

  it('keeps the draft hidden when fresh prepare fails and can retry without losing local files', async () => {
    let allowRead = false;
    const flags = serveRecovery({ prepareAfterReconnect: async () => allowRead
      ? json({ ...preparation, revision: nextRevision })
      : json({ error: 'TRONCLASS_SUBMISSION_UNAVAILABLE' }, 503) });
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    await reconnect();
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByRole('button', { name: '重新確認繳交條件' });
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    allowRead = true;
    fireEvent.click(screen.getByRole('button', { name: '重新確認繳交條件' }));
    await screen.findByDisplayValue(privateText);
    expect(screen.getByText('本頁報告.pdf')).toBeTruthy();
  });

  it('retains the sealed-off page draft after a failed login until the same student reconnects', async () => {
    const flags = serveRecovery();
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    flags.failConnect = true;
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect((screen.getByRole('button', { name: '連接 TronClass' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByDisplayValue(privateText)).toBeNull();
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    flags.failConnect = false;
    await reconnect();
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByDisplayValue(privateText);
  });

  it.each(['owner', 'platform-context'] as const)('clears retained drafts on a nuni %s change', async (kind) => {
    const flags = serveRecovery();
    const view = render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    flags.expired = false;
    state.platform.session = kind === 'owner'
      ? { platformAccountId: 'account-b', context: 'context-b' }
      : { platformAccountId: 'account-a', context: 'context-b' };
    view.rerender(<TronClassWorkspace />);
    await openAssignment();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
    expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
  });

  it('clears local text and files on explicit unlink even if the same student reconnects', async () => {
    serveRecovery();
    render(<TronClassWorkspace />);
    await editDraft();
    fireEvent.click(screen.getByRole('button', { name: '解除連接' }));
    fireEvent.click(screen.getByRole('button', { name: '確認解除連接' }));
    await screen.findByLabelText('TronClass 帳號');
    fireEvent.change(screen.getByLabelText('TronClass 帳號'), { target: { value: 'student-a' } });
    await reconnect();
    expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
    await openAssignment();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('本頁報告.pdf')).toBeNull();
  });

  it('honors explicit draft discard before reconnecting', async () => {
    const flags = serveRecovery();
    render(<TronClassWorkspace />);
    await editDraft();
    await expire(flags);
    fireEvent.click(screen.getByRole('button', { name: '清除保留的草稿' }));
    await reconnect();
    expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
    await openAssignment();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
  });

  it('resumes an uncertain submission as read-only reconciliation without another upload or send', async () => {
    serveRecovery({ expireSubmit: true });
    render(<TronClassWorkspace />);
    await editDraft();
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    await screen.findByLabelText('TronClass 密碼');
    expect(calls('submit')).toHaveLength(1);
    expect(sessionStorage.length).toBe(1);
    const operationId = body(calls('submit')[0][1]).operationId;
    await reconnect();
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByRole('heading', { name: '核對繳交結果' });
    expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
    expect(calls('submit')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '核對結果' }));
    await screen.findByRole('heading', { name: 'TronClass 已確認收到' });
    expect(body(calls('reconcile')[0][1])).toMatchObject({ operationId, revision: nextRevision });
    expect(calls('submit')).toHaveLength(1);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('TronClass coursework continuity', () => {
  it('identifies same-name courses and filters the directory without reading course contents', async () => {
    const courses = [snapshot.courses[0], { ...snapshot.courses[1], name: '資訊管理', semester: '115-2', teachers: ['李老師'] }];
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json(courseIndex({ ...snapshot, courses }))) : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    const directory = await screen.findByRole('list', { name: '課程清單' });
    const settings = screen.getByRole('region', { name: '靜宜大學・玩課雲' });
    const search = screen.getByLabelText('尋找課程');
    const quickSwitch = screen.getByText('快速切換課程');
    const overview = screen.getByRole('button', { name: '讀取跨課程作業' });
    expect(search.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(directory.compareDocumentPosition(quickSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(directory.compareDocumentPosition(overview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quickSwitch.closest('details')?.open).toBe(false);
    expect(screen.getByRole('button', { name: '重新讀取課程清單' }).textContent).toBe('重新整理');
    expect(directory.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(directory).getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('option', { name: '資訊管理 · 115-1 · IM101' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '資訊管理 · 115-2 · DB101' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('學期'), { target: { value: '115-2' } });
    expect(within(directory).getAllByRole('button')).toHaveLength(1);
    expect(within(directory).getByRole('button', { name: tronClassCourseDirectoryAccessName(courses[1]) })).toBeTruthy();
    expect(within(directory).queryByText(/李老師/)).toBeNull();
    expect(within(directory).getByRole('button', { name: tronClassCourseDirectoryAccessName(courses[1]) }).textContent)
      .toBe('資訊管理→');
    fireEvent.change(screen.getByLabelText('尋找課程'), { target: { value: '王老師' } });
    expect(within(directory).queryByRole('button')).toBeNull();
    expect(calls('sync')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '清除課程篩選' }));
    fireEvent.click(within(directory).getByRole('button', {
      name: tronClassCourseDirectoryAccessName(courses[0]),
    }));
    await screen.findByRole('heading', { name: homework.title });
    expect(screen.getByText(/115-1 · IM101 · 王老師/)).toBeTruthy();
    expect(screen.getByText('修課學生')).toBeTruthy();
    expect(screen.queryByRole('list', { name: '課程清單' })).toBeNull();
    expect(screen.queryByText('快速切換課程')).toBeNull();
    expect(screen.getByRole('button', { name: '重新讀取課程清單' }).textContent).toBe('重新讀取課程清單');
    expect(body(calls('sync')[0][1])).toMatchObject({ courseId: 12 });
    expect(document.activeElement?.id).toBe('tronclass-courses-heading');
  });

  it('clears the previous course search, status filter and content tab when switching courses', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, homework: body(init).courseId === 13
        ? [{ ...homework, id: 52, courseId: 13, courseName: '資料庫', title: '資料庫新作業' }] : [homework] }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '已繳交，0 份' }));
    fireEvent.click(screen.getByRole('button', { name: '公告' }));
    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '前一門課的公告' } });
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
    await screen.findByRole('heading', { name: '資料庫新作業' });
    expect((screen.getByLabelText('搜尋') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '全部作業，1 份' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '作業' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps course content and its refresh visible while secondary navigation stays collapsed and keyboard accessible', async () => {
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', {
      name: tronClassCourseDirectoryAccessName(snapshot.courses[0]),
    }));
    const work = await screen.findByRole('list', { name: '作業清單' });
    const switcher = screen.getByText('切換課程');
    const details = switcher.closest('details')!;
    const selector = screen.getByLabelText('課程');
    const courseRefresh = screen.getByRole('button', { name: '重新讀取這門課' });
    expect(details.open).toBe(false);
    expect(details.contains(selector)).toBe(true);
    expect(details.contains(screen.getByRole('button', { name: '重新讀取課程清單' }))).toBe(true);
    expect(details.contains(courseRefresh)).toBe(false);
    expect(screen.getByLabelText('搜尋').closest('details')).toBeNull();
    expect(courseRefresh.textContent).toBe('重新整理');
    expect(screen.queryByText('作業狀態說明')).toBeNull();
    expect(screen.getByText(/修課待繳交優先/).className).toMatch(/srOnly/);
    expect(work.getAttribute('aria-describedby')).toBe('tronclass-homework-order');
    expect(screen.getByRole('button', { name: '返回課程清單' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '準備作業' })).toBeTruthy();

    fireEvent.click(switcher);
    expect(details.open).toBe(true);
    selector.focus();
    fireEvent.keyDown(selector, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(switcher);
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12]);

    fireEvent.click(switcher);
    fireEvent.change(selector, { target: { value: '13' } });
    await screen.findByRole('heading', { name: '資料庫', level: 2 });
    expect(screen.getByText('切換課程').closest('details')?.open).toBe(false);
    expect(document.activeElement?.id).toBe('tronclass-courses-heading');
    await waitFor(() => expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12, 13]));
  });

  it('keeps every counted homework state in the compact selector and shares selection with desktop filters', async () => {
    const items = [
      homework,
      { ...homework, id: 53, title: '昨天已截止', deadline: '2026-11-12T00:00:00.000Z' },
      { ...homework, id: 54, title: '狀態尚待確認', submitted: null },
      { ...homework, id: 55, title: '已經繳交', submitted: true },
    ];
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, homework: items.filter((item) => item.courseId === body(init).courseId) }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', {
      name: tronClassCourseDirectoryAccessName(snapshot.courses[0]),
    }));
    const list = await screen.findByRole('list', { name: '作業清單' });
    const selector = screen.getByRole('combobox', { name: '作業狀態' }) as HTMLSelectElement;
    expect(within(selector).getAllByRole('option').map((option) => [
      (option as HTMLOptionElement).value, option.textContent,
    ])).toEqual([
      ['all', '全部作業 4'], ['pending', '待繳交 1'], ['overdue', '已過截止 1'],
      ['unknown', '狀態待確認 1'], ['submitted', '已繳交 1'], ['teaching', '授課作業 0'],
    ]);
    selector.focus();
    fireEvent.change(selector, { target: { value: 'overdue' } });
    expect(document.activeElement).toBe(selector);
    expect(screen.getByRole('button', { name: '已過截止，1 份' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['昨天已截止']);
    expect(within(list).getByText('已過截止・未繳交')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '狀態待確認，1 份' }));
    expect(selector.value).toBe('unknown');
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['狀態尚待確認']);
    fireEvent.change(selector, { target: { value: 'teaching' } });
    expect(within(list).queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText('目前沒有符合條件的資料。')).toBeTruthy();
    fireEvent.change(selector, { target: { value: 'all' } });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([12]);
    fireEvent.change(selector, { target: { value: 'submitted' } });
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
    await screen.findByRole('heading', { name: '資料庫', level: 2 });
    await waitFor(() => expect(screen.getByRole('option', { name: '全部作業 0' })).toBeTruthy());
    expect((screen.getByRole('combobox', { name: '作業狀態' }) as HTMLSelectElement).value).toBe('all');
  });

  it('separates past deadlines from actionable and unknown homework without declaring late submissions closed', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, homework: [
        { ...homework, id: 53, title: '昨天已截止', deadline: '2026-11-12T00:00:00.000Z' },
        { ...homework, id: 54, title: '昨天狀態未知', deadline: '2026-11-12T00:00:00.000Z', submitted: null },
        homework,
      ] })) : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    const list = await screen.findByRole('list', { name: '作業清單' });
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent))
      .toEqual(['期中報告', '昨天狀態未知', '昨天已截止']);
    expect(screen.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '已過截止，1 份' }));
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['昨天已截止']);
    expect(within(list).getByText('已過截止・未繳交')).toBeTruthy();
    expect((within(list).getByRole('button', { name: '準備作業' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/是否仍可補交，請開啟作業確認/)).toBeNull();
  });

  it.each(['TRONCLASS_COURSE_ACCESS_DENIED', 'TRONCLASS_COURSE_NOT_FOUND'])(
    'keeps last-good coursework after %s without treating it as a disconnect', async (code) => {
      let denied = false;
      fetchMock.mockImplementation((url, init) => denied && body(init).action === 'sync'
        ? Promise.resolve(json({ error: code }, 403)) : defaultResponse(url, init));
      render(<TronClassWorkspace />);
      await openAssignment();
      fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '仍需保留的本人草稿' } });
      fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
      denied = true;
      fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
      await screen.findByRole('alert');
      expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
      expect(screen.getByLabelText('課程')).toBeTruthy();
      expect(screen.getByText('已連接')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
      expect(await screen.findByDisplayValue('仍需保留的本人草稿')).toBeTruthy();
      expect(calls('submit')).toHaveLength(0);
    },
  );

  it.each([401, 403])('keeps the catalog after a directory refresh %i and lets a late course success recover', async (status) => {
    const deniedDirectory = deferred<Response>();
    const oldCourse = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'courses' && calls('courses').length > 1) return deniedDirectory.promise;
      if (body(init).action === 'sync') return oldCourse.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    await act(async () => deniedDirectory.resolve(json({ error: 'FORBIDDEN' }, status)));
    expect(calls('sync')[0][1]?.signal?.aborted).toBe(false);
    expect(screen.getByLabelText('課程')).toBeTruthy();
    await act(async () => oldCourse.resolve(json(snapshot)));
    await screen.findByRole('heading', { name: homework.title });
    expect(screen.getByRole('list', { name: '作業清單' })).toBeTruthy();
    expect(screen.getByText('已連接')).toBeTruthy();
  });

  it('lets a late successful course read recover the view after a single feed 401', async () => {
    const late = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'sync') return late.promise;
      if (body(init).action === 'courses' && calls('courses').length > 1) {
        return Promise.resolve(json({ error: 'FORBIDDEN' }, 401));
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('課程')).toBeTruthy();
    expect(screen.getByText('已連接')).toBeTruthy();
    await act(async () => late.resolve(json(snapshot)));
    await screen.findByRole('heading', { name: homework.title });
    expect(screen.getByRole('list', { name: '作業清單' })).toBeTruthy();
  });

  it('retires the editor after a typed session revocation and ignores a late success', async () => {
    const directory = deferred<Response>();
    const latePreparation = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'courses' && calls('courses').length === 2) return directory.promise;
      if (body(init).action === 'prepare' && calls('prepare').length === 2) return latePreparation.promise;
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
    fireEvent.click(screen.getByRole('button', { name: '準備作業' }));
    await waitFor(() => expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '撤銷後不可恢復' } });
    fireEvent.click(screen.getByRole('link', { name: '在 TronClass 查看原作業（另開分頁）' }));
    fireEvent.click(screen.getByRole('button', { name: '重新核對這份作業' }));
    await waitFor(() => expect(calls('prepare')).toHaveLength(2));
    await act(async () => directory.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401)));
    await screen.findByText('TronClass 登入已失效，請重新連接後繼續。');
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
    await act(async () => latePreparation.resolve(json(preparation)));
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
  });

  it.each([
    { code: 'SESSION_EXPIRED', status: 401, message: 'nuni 登入已到期。', action: 'sync', trigger: '讀取跨課程作業' },
    { code: 'SESSION_CHANGED', status: 409, message: '登入帳號已變更。', action: 'sync', trigger: '讀取跨課程作業' },
    { code: 'SIGN_IN_REQUIRED', status: 401, message: '請先登入 nuni。', action: 'sync', trigger: '讀取跨課程作業' },
    { code: 'TRONCLASS_RECONNECT_REQUIRED', status: 401, message: '學校登入已到期。', action: 'sync', trigger: '讀取跨課程作業' },
    { code: 'SESSION_EXPIRED', status: 401, message: 'nuni 登入已到期。', action: 'courses', trigger: '重新讀取課程清單' },
    { code: 'SESSION_CHANGED', status: 409, message: '登入帳號已變更。', action: 'courses', trigger: '重新讀取課程清單' },
    { code: 'SIGN_IN_REQUIRED', status: 401, message: '請先登入 nuni。', action: 'courses', trigger: '重新讀取課程清單' },
    { code: 'TRONCLASS_RECONNECT_REQUIRED', status: 401, message: '學校登入已到期。', action: 'courses', trigger: '重新讀取課程清單' },
  ] as const)('keeps the connect form reachable after $code on $action', async ({ code, status, message, action, trigger }) => {
    let failed = false;
    fetchMock.mockImplementation((url, init) => failed && body(init).action === action
      ? Promise.resolve(json({ error: code, message }, status))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    failed = true;
    fireEvent.click(screen.getByRole('button', { name: trigger }));
    const account = await screen.findByLabelText('TronClass 帳號') as HTMLInputElement;
    expect(account.value).toBe('student-a');
    expect(screen.getByLabelText('TronClass 密碼')).toBeTruthy();
    expect(screen.getByRole('button', { name: '連接 TronClass' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新確認連接' })).toBeNull();
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'school-password' } });
    expect((screen.getByLabelText('TronClass 密碼') as HTMLInputElement).value).toBe('school-password');
  });

  it('rechecks status after a true binding revocation so reconnect stays possible', async () => {
    let revoked = false;
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') {
        return Promise.resolve(json({ error: 'TRONCLASS_BINDING_CHANGED', message: '連接已變更。' }, 409));
      }
      if (input.action === 'status' && revoked) {
        return Promise.resolve(json({ ...unconnected, account: 'student-a', revision }));
      }
      if (input.action === 'courses' && revoked) {
        return Promise.resolve(json({ error: 'TRONCLASS_NOT_CONNECTED' }, 401));
      }
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    revoked = true;
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    const account = await screen.findByLabelText('TronClass 帳號') as HTMLInputElement;
    expect(account.value).toBe('student-a');
    expect(screen.getByLabelText('TronClass 密碼')).toBeTruthy();
    expect(screen.getByRole('button', { name: '連接 TronClass' })).toBeTruthy();
    expect(calls('status').length).toBeGreaterThan(1);
  });

  it('labels the retained snapshot after a temporary refresh failure', async () => {
    let unavailable = false;
    fetchMock.mockImplementation((url, init) => unavailable && body(init).action === 'sync'
      ? Promise.resolve(json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, 503)) : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    unavailable = true;
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();
    expect(screen.getByText(/課務資料讀取於/)).toBeTruthy();
  });

  it.each(['choose another course', 'return to the directory'])('preserves a closed assignment draft after %s', async action => {
    render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '原課程草稿' } });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: {
      files: [new File(['report'], '原課程.pdf', { type: 'application/pdf' })],
    } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    const course = screen.getByLabelText('課程');
    if (action === 'choose another course') {
      fireEvent.change(course, { target: { value: '13' } });
      await screen.findByText('目前沒有符合條件的資料。');
      expect(calls('sync').some(([, init]) => body(init).courseId === 13)).toBe(true);
      expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    } else {
      fireEvent.click(screen.getByRole('button', { name: '收起跨課程作業' }));
    }
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByText('原課程.pdf')).toBeNull();
    const reads = calls('sync').length;
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByDisplayValue('原課程草稿');
    expect(body(calls('sync')[reads][1])).toMatchObject({ courseId: 12, revision });
    expect(screen.getByText('原課程.pdf')).toBeTruthy();
    expect(calls('prepare')).toHaveLength(2);
    expect(calls('submit')).toHaveLength(0);
  });

  it.each(['choose another course', 'refresh the directory'])('closes the editor and can restore its draft after %s', async action => {
    render(<TronClassWorkspace />);
    await openAssignment();
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '原課程草稿' } });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: {
      files: [new File(['report'], '原課程.pdf', { type: 'application/pdf' })],
    } });
    const course = screen.getByLabelText('課程');
    if (action === 'choose another course') {
      fireEvent.change(course, { target: { value: '13' } });
      await screen.findByText('目前沒有符合條件的資料。');
      expect(calls('sync').some(([, init]) => body(init).courseId === 13)).toBe(true);
      expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    } else {
      fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
    }
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByText('原課程.pdf')).toBeNull();
    expect((screen.getByRole('button', { name: '繼續編輯保留的草稿' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(course, { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByDisplayValue('原課程草稿');
    expect(screen.getByText('原課程.pdf')).toBeTruthy();
    expect(calls('prepare')).toHaveLength(2);
    expect(calls('submit')).toHaveLength(0);
  });


  it('keeps the cross-course overview focused on homework and reserves content tabs for a selected course', async () => {
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    for (const tab of ['作業', '公告', '教材', '測驗']) {
      expect(screen.queryByRole('button', { name: tab })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: '成績與其他活動' })).toBeNull();
    expect(screen.queryByText('公告與教材請進入個別課程查看。')).toBeNull();
    expect(screen.getByRole('list', { name: '作業清單' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: '課程清單' })).toBeNull();
    expect(calls('sync')).toHaveLength(1);
  });

  it('offers exams inside a course and reads them only when the tab is opened', async () => {
    fetchMock.mockImplementation(async (url, init) => body(init).action === 'exams'
      ? json({ kind: 'course-exams', revision, fetchedAt: snapshot.fetchedAt, courseId: 12, partial: false, exams: [{
        id: 401, courseId: 12, courseName: '資訊管理', title: '期中考', kind: 'exam', opensAt: null,
        closesAt: '2026-11-20T03:00:00.000Z', window: 'open', attempted: false, attempts: 0, score: null,
        scoreStatus: 'none', href: 'https://tronclass.pu.edu.tw/course/12/content' }] })
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', {
      name: tronClassCourseDirectoryAccessName(snapshot.courses[0]),
    }));
    await screen.findByRole('heading', { name: homework.title });
    expect(calls('exams')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '測驗' }));
    expect(await screen.findByRole('heading', { name: '期中考' })).toBeTruthy();
    expect(body(calls('exams')[0][1])).toEqual({ action: 'exams', courseId: 12, revision });
    expect(calls('exams')).toHaveLength(1);
    expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
    expect(screen.getByRole('link', { name: /到 TronClass 作答/ })).toBeTruthy();
    // Leaving the tab keeps the course's coursework read; no extra sync is spent.
    fireEvent.click(screen.getByRole('button', { name: '作業' }));
    expect(screen.getByRole('list', { name: '作業清單' })).toBeTruthy();
    expect(calls('sync')).toHaveLength(1);
  });

  it.each([['成績', 'course-grades'], ['測驗', 'exams']] as const)(
    'puts the course away and re-reads the binding when the %s tab finds the course gone', async (label, action) => {
      fetchMock.mockImplementation(async (url, init) => body(init).action === action
        ? json({ error: 'TRONCLASS_COURSE_NOT_FOUND' }, 403)
        : defaultResponse(url, init));
      render(<TronClassWorkspace />);
      fireEvent.click(await screen.findByRole('button', {
        name: tronClassCourseDirectoryAccessName(snapshot.courses[0]),
      }));
      await screen.findByRole('heading', { name: homework.title });
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => expect(calls('status')).toHaveLength(2));
      expect(screen.queryByText('0 分')).toBeNull();
      expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
      expect(calls(action)).toHaveLength(1);
      expect(calls('connect')).toHaveLength(0);
      expect(calls('disconnect')).toHaveLength(0);
    },
  );

  it('restores the page overview with its read time after leaving a course, and puts it away on request', async () => {
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
    await screen.findByText('目前沒有符合條件的資料。');
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
    expect(screen.getByRole('heading', { name: '跨課程作業' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
    // No second multi-course read was needed to come back.
    expect(calls('sync').filter(([, init]) => body(init).courseId === undefined)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '收起跨課程作業' }));
    expect(screen.getByRole('heading', { name: '我的課程' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.getByRole('button', { name: '讀取跨課程作業' })).toBeTruthy();
  });

  it.each(['complete', 'partial', 'older', 'refresh'] as const)(
    'revalidates remembered overview membership after a %s single-course directory', async (kind) => {
      render(<TronClassWorkspace />);
      await readOverview();
      await screen.findByRole('heading', { name: homework.title });

      const newer = { ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z',
        courses: [snapshot.courses[1]], homework: [] };
      const partial = kind === 'partial' || kind === 'refresh';
      const scoped = {
        ...newer,
        fetchedAt: kind === 'older' ? '2026-11-13T00:59:00.000Z' : newer.fetchedAt,
        partial,
        errors: partial ? [{ courseId: null, area: 'courses', message: '部分課程尚未取得。' }] : [],
      };
      fetchMock.mockImplementation((url, init) => {
        const action = body(init);
        if (action.action === 'sync' && action.courseId === 13) return Promise.resolve(json(scoped));
        if (action.action === 'courses') return Promise.resolve(json(courseIndex(newer)));
        return defaultResponse(url, init);
      });
      fireEvent.change(screen.getByLabelText('課程'), { target: { value: '13' } });
      await screen.findByText(partial
        ? '這次沒有取得符合條件的資料，可重新同步或到 TronClass 查看。'
        : '目前沒有符合條件的資料。');
      expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();

      if (kind === 'refresh') {
        fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
        await screen.findByText(/課程清單已變更，先前的課務已收起/);
      } else {
        fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
      }
      if (kind === 'complete' || kind === 'refresh') {
        expect(screen.getByRole('heading', { name: '我的課程' })).toBeTruthy();
        expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
        expect(screen.queryByRole('button', { name: '準備作業' })).toBeNull();
      } else {
        expect(screen.getByRole('heading', { name: '跨課程作業' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
      }
      expect(calls('sync')).toHaveLength(2);
      expect(calls('connect')).toHaveLength(0);
      expect(calls('submit')).toHaveLength(0);
    },
  );

  it('preserves a returned text and file draft, hides it until a fresh read, and requires confirmation again', async () => {
    render(<TronClassWorkspace />);
    await previewAnswer([new File(['report'], '繼續編輯.pdf', { type: 'application/pdf' })]);
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.queryByText('我的心得')).toBeNull();
    expect(screen.getByRole('button', { name: '繼續編輯保留的草稿' })).toBeTruthy();
    const freshRead = deferred<Response>();
    fetchMock.mockImplementation((url, init) => body(init).action === 'prepare' ? freshRead.promise : defaultResponse(url, init));
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByText('繼續編輯.pdf')).toBeNull();
    await act(async () => freshRead.resolve(json(preparation)));
    const restoredInput = await screen.findByDisplayValue('我的心得') as HTMLTextAreaElement;
    expect(restoredInput.disabled).toBe(false);
    expect(Array.from(restoredInput.labels ?? [], (label) => label.textContent?.trim())).toEqual(['作業內容']);
    expect(screen.getByText('繼續編輯.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect((screen.getByLabelText('我已確認課程、作業內容與附件正確') as HTMLInputElement).checked).toBe(false);
    expect(calls('prepare')).toHaveLength(2);
    expect(calls('submit')).toHaveLength(0);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps separate assignment drafts and discards only the selected one', async () => {
    const items = [homework, { ...homework, id: 52, title: '第二份作業' }];
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') return Promise.resolve(json({ ...snapshot, homework: items }));
      if (input.action === 'prepare') return Promise.resolve(json({ ...preparation, homeworkId: input.homeworkId,
        title: items.find((item) => item.id === input.homeworkId)!.title }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: '第二份作業' });
    const open = (index: number) => fireEvent.click(within(screen.getByRole('list', { name: '作業清單' })).getAllByRole('button')[index]);
    open(0);
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '第一份的內容' } });
    fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [new File(['a'], '第一份.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    open(1);
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '第二份的內容' } });
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.getByRole('button', { name: '繼續編輯 期中報告' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '繼續編輯 第二份作業' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清除 第二份作業 的草稿' }));
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
    await screen.findByDisplayValue('第一份的內容');
    expect(screen.getByText('第一份.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '丟棄本頁草稿' }));
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('第一份.pdf')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.queryByRole('button', { name: '繼續編輯保留的草稿' })).toBeNull();
  });

  it('never evicts an older draft when the page reaches its five-assignment limit', async () => {
    const items = Array.from({ length: 6 }, (_, index) => ({ ...homework, id: 51 + index, title: `作業 ${index + 1}` }));
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync') return Promise.resolve(json({ ...snapshot, homework: items }));
      if (input.action === 'prepare') return Promise.resolve(json({ ...preparation, homeworkId: input.homeworkId }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: '作業 6' });
    for (let index = 0; index < 5; index += 1) {
      fireEvent.click(within(screen.getByRole('list', { name: '作業清單' })).getAllByRole('button')[index]);
      await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
      fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: `內容 ${index + 1}` } });
      fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    }
    fireEvent.click(within(screen.getByRole('list', { name: '作業清單' })).getAllByRole('button')[5]);
    expect(screen.getByRole('alert').textContent).toContain('已保留 5 份草稿');
    expect(screen.queryByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeNull();
    expect(calls('prepare')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯 作業 1' }));
    await screen.findByDisplayValue('內容 1');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeNull();
  });

  it('restores the failed sync warning on return to the list until a successful refresh', async () => {
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    const previousFreshness = screen.getByText(/課務資料讀取於/).textContent;
    let failSync = true;
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'sync') return Promise.resolve(failSync
        ? json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE', message: '暫時無法取得最新課務。' }, 503)
        : json({ ...snapshot, fetchedAt: '2026-11-14T01:00:00.000Z' }));
      return defaultResponse(url, init);
    });
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await screen.findByText('暫時無法取得最新課務。');
    expect(screen.getByText(/課務資料讀取於/).textContent).toContain(previousFreshness);
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    await screen.findByLabelText('作業內容');
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.getByRole('alert').textContent).toBe('暫時無法取得最新課務。');
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();

    failSync = false;
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(screen.getByText(/課務資料讀取於/).textContent).not.toContain(previousFreshness));
    expect(screen.queryByText('暫時無法取得最新課務。')).toBeNull();
    expect(screen.queryByText(/這次讀取未完成/)).toBeNull();
    expect(calls('sync')).toHaveLength(3);
  });

  it('keeps the failed sync warning when opening an assignment and clears it after a successful sync', async () => {
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    const previousFreshness = screen.getByText(/課務資料讀取於/).textContent;
    let failSync = true;
    fetchMock.mockImplementation((url, init) => {
      if (body(init).action === 'sync') return Promise.resolve(failSync
        ? json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE', message: '暫時無法取得最新課務。' }, 503)
        : json({ ...snapshot, fetchedAt: '2026-11-14T01:00:00.000Z' }));
      return defaultResponse(url, init);
    });
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await screen.findByText('暫時無法取得最新課務。');
    expect(screen.getByText(/課務資料讀取於/).textContent).toContain(previousFreshness);
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: '準備作業' }));
    await screen.findByLabelText('作業內容');
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    expect(screen.getByRole('alert').textContent).toBe('暫時無法取得最新課務。');
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
    expect(screen.getByText(/這次讀取未完成，以下保留上次取得的資料/)).toBeTruthy();

    failSync = false;
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(screen.getByText(/課務資料讀取於/).textContent).not.toContain(previousFreshness));
    expect(screen.queryByText('暫時無法取得最新課務。')).toBeNull();
    expect(screen.queryByText(/這次讀取未完成/)).toBeNull();
    expect(calls('sync')).toHaveLength(3);
  });

  it('opens one course from the independent directory while the full sync is still pending and ignores late results', async () => {
    const fullRead = deferred<Response>();
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync' && input.courseId === undefined) return fullRead.promise;
      if (input.action === 'sync' && input.courseId === 12) return Promise.resolve(json({ ...snapshot,
        homework: [{ ...homework, title: '單課讀取成功' }] }));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await screen.findByLabelText('課程');
    expect(screen.queryByText('目前沒有符合條件的資料。')).toBeNull();
    expect(calls('sync')).toHaveLength(0);
    await readOverview();
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    const oldSignal = calls('sync')[0][1]?.signal;
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: '單課讀取成功' });
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([undefined, 12]);
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => fullRead.resolve(json({ ...snapshot, homework: [{ ...homework, title: '過時全量結果' }] })));
    expect(screen.queryByText('過時全量結果')).toBeNull();
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('12');
  });

  it('keeps the course directory after full sync fails so the student can retry a single course', async () => {
    fetchMock.mockImplementation((url, init) => {
      const input = body(init);
      if (input.action === 'sync' && input.courseId === undefined) return Promise.resolve(json({ error: 'TRONCLASS_TIMEOUT' }, 504));
      return defaultResponse(url, init);
    });
    render(<TronClassWorkspace />);
    await readOverview();
    await screen.findByRole('alert');
    fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
    await screen.findByRole('heading', { name: homework.title });
    expect(calls('sync').map(([, init]) => body(init).courseId)).toEqual([undefined, 12]);
  });
});

it('refreshes added and removed course options from a newer sync and rejects a late directory refresh', async () => {
  const oldIndex = deferred<Response>();
  let currentSnapshot = snapshot;
  fetchMock.mockImplementation((url, init) => {
    const input = body(init);
    if (input.action === 'courses' && calls('courses').length > 1) return oldIndex.promise;
    if (input.action === 'sync') return Promise.resolve(json(currentSnapshot));
    return defaultResponse(url, init);
  });
  render(<TronClassWorkspace />);
  await screen.findByLabelText('課程');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await readOverview();
  await screen.findByRole('heading', { name: homework.title });
  expect(screen.getByRole('option', { name: '資料庫 · DB101' })).toBeTruthy();
  currentSnapshot = { ...snapshot, fetchedAt: '2026-11-13T01:00:01.000Z',
    courses: [snapshot.courses[0], { ...snapshot.courses[1], id: 14, name: '新增課程' }] };
  fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
  await screen.findByRole('option', { name: '新增課程 · DB101' });
  expect(screen.queryByRole('option', { name: '資料庫 · DB101' })).toBeNull();
  await act(async () => oldIndex.resolve(json(courseIndex(snapshot))));
  expect(screen.getByRole('option', { name: '新增課程 · DB101' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: '資料庫 · DB101' })).toBeNull();
});

it.each([
  'initial courses', 'retry courses', 'initial sync', 'retry sync', 'course sync', 'prepare', 'final prepare', 'agent permissions', 'session refresh', 'context change', 'refresh before detection',
])('waits for the student before reading a replacement binding after %s', async (stage) => {
  const nextRevision = 'b'.repeat(32);
  const replacement = { ...connection, revision: nextRevision, account: 'student-b', userName: '新帳號' };
  const replacementSnapshot = { ...snapshot, revision: nextRevision,
    homework: [{ ...homework, title: '新帳號的私人作業' }] };
  const schoolReads = vi.fn();
  const agentReads = vi.fn();
  const preparationReads = vi.fn();
  let rebound = false;
  let replacementStatuses = 0;
  fetchMock.mockImplementation((url, init) => {
    const input = body(init);
    const bindingChanged = () => Promise.resolve(json({ error: 'TRONCLASS_BINDING_CHANGED' }, 409));
    if (input.action === 'status' && rebound) {
      replacementStatuses++;
      return Promise.resolve(json(replacement));
    }
    if (String(url) === '/api/tronclass/agent-permissions') {
      if (stage === 'agent permissions' && !rebound) {
        rebound = true;
        return bindingChanged();
      }
      if (input.revision !== (rebound ? nextRevision : revision)) return bindingChanged();
      if (rebound) {
        agentReads(nextRevision);
        return Promise.resolve(json({ revision: nextRevision, version: 'c'.repeat(32),
          permissions: { readCourseData: true, downloadMaterials: true, prepareHomework: true }, updatedAt: null }));
      }
    }
    if (input.action === 'prepare') {
      if (input.revision !== (rebound ? nextRevision : revision)) return bindingChanged();
      preparationReads(input.revision);
    }
    if (input.action === 'courses' || input.action === 'sync') {
      if ((stage === 'initial courses' && input.action === 'courses') ||
          (stage === 'initial sync' && input.action === 'sync')) rebound = true;
      if (input.revision !== (rebound ? nextRevision : revision)) return bindingChanged();
      schoolReads(input.revision);
      if (rebound) return Promise.resolve(json(input.action === 'courses' ? courseIndex(replacementSnapshot) : replacementSnapshot));
      if (stage === 'retry courses') return Promise.resolve(json({ error: 'TRONCLASS_TIMEOUT' }, 504));
    }
    return defaultResponse(url, init);
  });
  const view = render(<TronClassWorkspace />);
  if (stage === 'retry courses') {
    await screen.findByRole('alert');
    const retry = screen.getByRole('button', { name: '重新讀取課程清單' });
    rebound = true;
    fireEvent.click(retry);
  } else if (stage === 'initial sync') {
    await readOverview();
  } else if (stage === 'retry sync' || stage === 'course sync') {
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    rebound = true;
    if (stage === 'retry sync') fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    else fireEvent.change(screen.getByLabelText('課程'), { target: { value: '12' } });
  }

  if (stage === 'prepare' || stage === 'final prepare') {
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    if (stage === 'prepare') rebound = true;
    fireEvent.click(screen.getByRole('button', { name: '準備作業' }));
    if (stage === 'final prepare') {
      const preview = await screen.findByRole('button', { name: '預覽繳交內容' });
      await waitFor(() => expect((preview as HTMLButtonElement).disabled).toBe(false));
      fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '合成答案' } });
      fireEvent.click(preview);
      fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
      rebound = true;
      fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    }
  }
  if (stage === 'context change' || stage === 'session refresh' || stage === 'refresh before detection') {
    await readOverview();
    await screen.findByRole('heading', { name: homework.title });
    if (stage !== 'refresh before detection') {
      // Detect the replacement before the platform issues a new context.
      rebound = true;
      fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
      await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    }
    rebound = true;
    state.platform.loading = true;
    view.rerender(<TronClassWorkspace />);
    expect(screen.queryByRole('button', { name: '繼續讀取目前帳號的課程' })).toBeNull();
    const beforeRefresh = replacementStatuses;
    state.platform.loading = false;
    if (stage === 'context change') state.platform.session!.context = 'c'.repeat(43);
    view.rerender(<TronClassWorkspace />);
    await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(replacementStatuses).toBeGreaterThan(beforeRefresh);
  }
  await screen.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  expect(screen.getByText(/student-b/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'TronClass 助理權限' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '新帳號的私人作業' })).toBeNull();
  expect(replacementStatuses).toBeGreaterThan(0);
  for (const [, init] of [...calls('courses'), ...calls('sync')]) {
    expect(body(init).revision).toBe(revision);
  }
  if (stage === 'course sync') expect(body(calls('sync').at(-1)?.[1]).courseId).toBe(12);
  expect(schoolReads).not.toHaveBeenCalledWith(nextRevision);
  expect(agentReads).not.toHaveBeenCalled();
  expect(preparationReads).not.toHaveBeenCalledWith(nextRevision);
  expect(calls('submit')).toHaveLength(0);

  fireEvent.click(screen.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
  await screen.findByLabelText('課程');
  expect(calls('sync').some(([, init]) => body(init).revision === nextRevision)).toBe(false);
  await readOverview();
  await screen.findByRole('heading', { name: '新帳號的私人作業' });
  expect(body(calls('courses').at(-1)?.[1]).revision).toBe(nextRevision);
  expect(body(calls('sync').at(-1)?.[1]).revision).toBe(nextRevision);
});

it('keeps connection management collapsed and restores keyboard focus after cancelling an account change', async () => {
  render(<TronClassWorkspace />);
  await screen.findByRole('list', { name: '課程清單' });
  const summary = screen.getByText('連線設定');
  expect(summary.closest('details')?.open).toBe(false);
  expect(screen.getByText('快速切換課程').closest('details')?.open).toBe(false);
  fireEvent.click(summary);
  expect(summary.closest('details')?.open).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新連接／更換帳號' }));
  fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'unused-password' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  const restored = screen.getByText('連線設定');
  expect(restored.closest('details')?.open).toBe(true);
  expect(document.activeElement).toBe(restored);
  expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
  expect(calls('connect')).toHaveLength(0);
  expect(calls('disconnect')).toHaveLength(0);
});

describe('native school course destination continuity', () => {
  it('opens the addressed course even when a sibling overview is newer than its directory response', async () => {
    const scope = { kind: 'platform' as const, accountId: 'account-a', context: 'context-a', schoolId: 'pu' as const };
    expect(publishTronClassSnapshot(scope, revision, snapshot, 'overview')).toBe(true);
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json({ ...courseIndex(snapshot), fetchedAt: '2026-11-13T00:59:30.000Z' }))
      : defaultResponse(url, init));

    render(<TronClassWorkspaceContent destination={{ courseId: 12, tab: 'homework' }} />);

    await screen.findByRole('heading', { name: homework.title });
    expect(calls('sync')).toHaveLength(1);
    expect(body(calls('sync')[0][1])).toMatchObject({ courseId: 12, revision });
    expect(screen.getByRole('heading', { level: 1, name: '資訊管理' })).toBeTruthy();
  });

  it('keeps the native course open when another course disappears from the refreshed directory', async () => {
    render(<TronClassWorkspaceContent destination={{ courseId: 12, tab: 'homework' }} />);
    await screen.findByRole('heading', { name: homework.title });
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json({ ...courseIndex({ ...snapshot, courses: snapshot.courses.filter(course => course.id === 12) }),
        fetchedAt: '2026-11-13T01:00:01.000Z' }))
      : defaultResponse(url, init));

    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));

    await waitFor(() => expect(calls('courses')).toHaveLength(2));
    await waitFor(() => expect((screen.getByRole('button', { name: '重新讀取課程清單' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('heading', { level: 1, name: '資訊管理' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: homework.title })).toBeTruthy();
    expect(screen.getByRole('link', { name: '教材' }).getAttribute('href'))
      .toBe('/classroom/school/12?campus=pu&tab=materials');
    expect(screen.queryByLabelText('課程')).toBeNull();
    expect(calls('sync')).toHaveLength(1);
  });

  it('removes revoked course content without turning a native course address into the directory', async () => {
    render(<TronClassWorkspaceContent destination={{ courseId: 12, tab: 'homework' }} />);
    await screen.findByRole('heading', { name: homework.title });
    fetchMock.mockImplementation((url, init) => body(init).action === 'courses'
      ? Promise.resolve(json({ ...courseIndex({ ...snapshot, courses: snapshot.courses.filter(course => course.id !== 12) }),
        fetchedAt: '2026-11-13T01:00:01.000Z' }))
      : defaultResponse(url, init));

    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));

    await screen.findByText('目前無法存取這門課程，請回到我的課程重新確認。');
    expect(screen.queryByRole('heading', { name: homework.title })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: '課程內容' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: '我的課程' })).toBeNull();
    expect(screen.queryByLabelText('課程')).toBeNull();
    expect(calls('sync')).toHaveLength(1);
  });
});

describe('TronClass bound course-tab landing', () => {
  it.each([['homework', '作業'], ['announcements', '公告'], ['materials', '教材']] as const)(
    'opens only the bound %s course tab without preparing or submitting homework', async (tab, label) => {
      render(<TronClassWorkspace workLanding={{ campus: 'pu', courseId: 12, revision, tab }} />);
      await waitFor(() => expect(calls('sync')).toHaveLength(1));
      await screen.findByLabelText('課程');
      expect(body(calls('sync')[0][1])).toEqual({ action: 'sync', courseId: 12, revision, courseContextVersion: 1, creditContextVersion: 1 });
      expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true');
      expect(calls('prepare')).toHaveLength(0);
      expect(calls('submit')).toHaveLength(0);
    },
  );

  it('does not restore an old course tab after the binding changes', async () => {
    const nextRevision = 'b'.repeat(32);
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, revision: nextRevision }))
      : body(init).action === 'courses' ? Promise.resolve(json({ ...courseIndex(), revision: nextRevision }))
        : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={{ campus: 'pu', courseId: 12, revision, tab: 'materials' }} />);
    await screen.findByText('這個課程入口的學校連接已更新，請從目前課程重新開啟。');
    expect(calls('sync')).toHaveLength(0);
    expect(calls('prepare')).toHaveLength(0);
  });

  it('keeps an incomplete course tab retryable without selecting another course', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ ...snapshot, partial: true, errors: [{ courseId: 12, area: 'materials', message: '教材尚未完整取得' }] }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace workLanding={{ campus: 'pu', courseId: 12, revision, tab: 'materials' }} />);
    await screen.findByRole('button', { name: '重新開啟課程' });
    expect((screen.getByLabelText('課程') as HTMLSelectElement).value).toBe('12');
    expect(calls('prepare')).toHaveLength(0);
  });
});

describe('TronClass connection from another listed school', () => {
  it('uses the bound PU school for canonical reconnection despite another page school', async () => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, connected: false, studentKey: null })) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable workspaceSchoolId="thu" tronClassLoginSchoolIds={['pu', 'thu']} />);
    const link = await screen.findByRole('link', { name: '重新連接學校帳號' });
    const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
    expect(href.searchParams.get('school')).toBe('pu');
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('keeps the enabled bound non-PU connection on its existing path despite a PU page hint', async () => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, schoolId: 'thu', connected: false, studentKey: null }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable workspaceSchoolId="pu" tronClassLoginSchoolIds={['pu', 'thu']} />);
    await screen.findByLabelText('TronClass 密碼');
    expect(screen.getByText(/使用東海大學的 TronClass 帳號與密碼連接/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('does not offer PU canonical reconnection when that school is disabled', async () => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, connected: false, studentKey: null })) : defaultResponse(url, init));
    render(<TronClassWorkspace campusLoginAvailable tronClassLoginSchoolIds={['thu']} />);
    await screen.findByText(/這個連接來自靜宜大學的 TronClass 登入/);
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('asks for a fresh TronClass sign-in instead of a Providence password form', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, schoolId: 'thu', connected: false, studentKey: null }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await screen.findByText(/這個連接來自東海大學的 TronClass 登入/);
    expect(screen.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(calls('connect')).toHaveLength(0);
  });

  it('still rejects a status for a school outside the TronClass login list', async () => {
    fetchMock.mockImplementation((url, init) => body(init).action === 'status'
      ? Promise.resolve(json({ ...connection, schoolId: 'example' }))
      : defaultResponse(url, init));
    render(<TronClassWorkspace />);
    await waitFor(() => expect(calls('status').length).toBeGreaterThan(0));
    expect(screen.queryByText(/這個連接來自/)).toBeNull();
    expect(calls('sync')).toHaveLength(0);
  });

  it('sends Providence as schoolId when connecting from the default workspace', async () => {
    fetchMock.mockImplementation((url, init) =>
      String(url) === '/api/tronclass' && body(init).action === 'status'
        ? Promise.resolve(json(unconnected))
        : defaultResponse(url, init),
    );
    render(<TronClassWorkspace />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'pu-student' } });
    expect(screen.getByText(/使用靜宜大學的 TronClass 帳號與密碼連接/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'pu-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    expect(body(calls('connect')[0][1])).toMatchObject({ action: 'connect', schoolId: 'pu', account: 'pu-student' });
    await screen.findByLabelText('課程');
  });

  it.each([false, true])('names the enabled school and sends its schoolId instead of Providence (campus login: %s)', async campusLoginAvailable => {
    state.platform.session!.courseworkRevision = revision;
    fetchMock.mockImplementation((url, init) =>
      String(url) === '/api/tronclass' && body(init).action === 'status'
        ? Promise.resolve(json(unconnected))
        : body(init).action === 'connect'
          ? Promise.resolve(json({ ...connection, schoolId: 'thu' }))
          : defaultResponse(url, init),
    );
    render(<TronClassWorkspace campusLoginAvailable={campusLoginAvailable} workspaceSchoolId="thu" tronClassLoginSchoolIds={['pu', 'thu']} />);
    fireEvent.change(await screen.findByLabelText('TronClass 帳號'), { target: { value: 'thu-student' } });
    expect(screen.getByText(/使用東海大學的 TronClass 帳號與密碼連接/)).toBeTruthy();
    expect(screen.queryByText(/使用靜宜大學的 TronClass 帳號與密碼連接/)).toBeNull();
    expect(screen.queryByRole('link', { name: /重新連接學校帳號/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('TronClass 密碼'), { target: { value: 'thu-password' } });
    fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    expect(body(calls('connect')[0][1])).toMatchObject({
      action: 'connect', schoolId: 'thu', account: 'thu-student',
    });
    expect(body(calls('connect')[0][1]).schoolId).not.toBe('pu');
  });
});
