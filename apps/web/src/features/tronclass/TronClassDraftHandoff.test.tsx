import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TronClassCourseIndex, TronClassPreparation, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { createTronClassDraftHandoff, discardTronClassDraftHandoff, readTronClassDraftHandoff,
  type TronClassDraftHandoffScope } from '@/lib/tronClassDraftHandoff';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { clearTronClassSnapshotContinuity, invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { legacyPendingOperationKey, pendingOperationKey } from './tronClassPendingOperation';
import { TronClassWorkspace } from './TronClassWorkspace';

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
const account = vi.hoisted(() => ({ owner: 'alice', context: 'a'.repeat(43) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => navigation.params }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => ({
  session: { platformAccountId: account.owner, context: account.context }, loading: false, error: '', pendingLogout: false,
}) }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const revision = 'd'.repeat(32);
const studentKey = 'c'.repeat(64);
const scope: TronClassDraftHandoffScope = { owner: 'platform:alice', context: 'a'.repeat(43), campus: 'pu', revision, courseId: 12, homeworkId: 51 };
const course = { id: 12, name: '資料庫管理', code: 'IM101', teachers: [], semester: '115-1',
  status: 'ongoing', courseRole: 'student' as const, studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content' };
const homework = { id: 51, courseId: 12, courseName: course.name, title: '期末報告', deadline: null,
  deadlineLabel: '', submitted: false, description: '', href: 'https://tronclass.pu.edu.tw/course/12/content#/activity/51' };
const snapshot: TronClassSnapshot = { revision, fetchedAt: '2026-12-12T01:00:00.000Z', courses: [course], homework: [homework],
  announcements: [], materials: [], errors: [], partial: false };
const preparation: TronClassPreparation = { revision, source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  title: homework.title, description: '', deadline: null, canSubmit: true, blockedReason: null,
  maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: ['application/pdf'], receipt: null,
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 } };
const ids: string[] = [];
function stage(content = '帶入報告', fileName = 'report.pdf') {
  const draft = { courseId: 12, homeworkId: 51, content, files: [new File(['report bytes'], fileName, { type: 'application/pdf' })] };
  const id = createTronClassDraftHandoff(scope, draft);
  ids.push(id);
  return { id, draft, href: buildTronClassWorkHref({ ...scope, draftHandoff: id })! };
}
function locate(href: string) {
  navigation.params = new URL(href, 'https://nuni.tw').searchParams;
  window.history.replaceState(null, '', href);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function school() {
  const index: TronClassCourseIndex = { kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt, courses: [course], errors: [], partial: false };
  const connection = { schoolId: 'pu', connected: true, revision, account: 'fixture', userName: '測試學生', studentKey, expiresAt: '2099-12-12T02:00:00Z' };
  const status = vi.fn(async () => Response.json(connection));
  const prepare = vi.fn(async () => Response.json(preparation));
  const sync = vi.fn(async () => Response.json(snapshot));
  const recover = vi.fn(async () => Response.json({ source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51, revision, operationId: null }));
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/agent-permissions')) return Response.json({ revision, version: null, updatedAt: null,
      permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } });
    const input = JSON.parse(String(init?.body));
    calls.push(input);
    switch (input.action) {
      case 'status': return status();
      case 'courses': return Response.json(index);
      case 'sync': return sync();
      case 'prepare': return prepare();
      case 'recover-operation': return recover();
      default: throw Error('Unexpected write/action: ' + input.action);
    }
  }));
  return { status, prepare, sync, recover, calls, connection };
}
async function editExisting() {
  locate(buildTronClassWorkHref(scope)!);
  const view = render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  const editor = await screen.findByLabelText('作業內容');
  fireEvent.change(editor, { target: { value: '原本報告' } });
  fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [new File(['original'], 'original.pdf', { type: 'application/pdf' })] } });
  return view;
}
beforeEach(() => {
  account.owner = 'alice'; account.context = scope.context;
  navigation.params = new URLSearchParams();
  sessionStorage.clear(); localStorage.clear();
  clearTronClassSnapshotContinuity();
});
afterEach(() => {
  ids.splice(0).forEach(discardTronClassDraftHandoff);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('restores one same-document draft only after current membership, coursework and fresh prepare; never auto-writes', async () => {
  const api = school();
  const next = deferred<Response>();
  api.prepare.mockReturnValueOnce(next.promise);
  const handoff = stage();
  locate(handoff.href);
  render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await waitFor(() => expect(api.prepare).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('');
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(readTronClassDraftHandoff(handoff.id, scope)?.files[0]).toBe(handoff.draft.files[0]);
  await act(async () => next.resolve(Response.json(preparation)));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('帶入報告'));
  expect(screen.getByText('report.pdf')).toBeTruthy();
  expect(readTronClassDraftHandoff(handoff.id, scope)).toBeNull();
  // The scoped sync also returns the membership directory.
  expect(api.calls.find(row => row.action === 'sync')).toMatchObject({ courseId: scope.courseId, revision });
  expect(api.calls.map(row => row.action)).toEqual(['status', 'sync', 'prepare']);
});

it('keeps the handoff available after prepare fails, then restores it on an explicit retry', async () => {
  const api = school();
  api.prepare.mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE', message: '校方讀取失敗。' }, { status: 503 }));
  const handoff = stage(); locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByRole('button', { name: '重新確認繳交條件' });
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '重新確認繳交條件' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('帶入報告'));
  expect(readTronClassDraftHandoff(handoff.id, scope)).toBeNull();
  expect(api.calls.map(row => row.action)).toEqual(['status', 'sync', 'prepare', 'prepare']);
});

it.each(['保留原草稿', '使用帶入草稿'])('asks before replacing text or attachments, and %s waits for fresh prepare', async choice => {
  const api = school();
  const view = await editExisting();
  const handoff = stage(); locate(handoff.href); view.rerender(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByRole('heading', { name: '選擇要接續的草稿' });
  expect(screen.getByText('期末報告已有不同的內容或附件。')).toBeTruthy();
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  const next = deferred<Response>(); api.prepare.mockReturnValueOnce(next.promise);
  fireEvent.click(screen.getByRole('button', { name: choice }));
  await waitFor(() => expect(api.prepare).toHaveBeenCalledTimes(2));
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  await act(async () => next.resolve(Response.json(preparation)));
  const kept = choice === '保留原草稿';
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe(kept ? '原本報告' : '帶入報告'));
  expect(screen.getByText(kept ? 'original.pdf' : 'report.pdf')).toBeTruthy();
  expect(screen.queryByText(kept ? 'report.pdf' : 'original.pdf')).toBeNull();
  expect(readTronClassDraftHandoff(handoff.id, scope)).toBeNull();
  expect(api.calls.some(row => ['upload', 'submit'].includes(String(row.action)))).toBe(false);
});

it('returns from conflict to preparation without consuming either draft', async () => {
  school(); const view = await editExisting();
  const handoff = stage(); locate(handoff.href); view.rerender(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByRole('heading', { name: '選擇要接續的草稿' });
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
  fireEvent.click(screen.getByRole('button', { name: '返回作業準備' }));
  expect(back).toHaveBeenCalledOnce();
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
});

it('does not consume an expired draft while prepare is in flight', async () => {
  const api = school(), next = deferred<Response>(); api.prepare.mockReturnValueOnce(next.promise);
  const handoff = stage(); locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await waitFor(() => expect(api.prepare).toHaveBeenCalledOnce());
  const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
  await act(async () => next.resolve(Response.json(preparation)));
  await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('');
  expect(screen.queryByText('report.pdf')).toBeNull();
});

it('does not restore private contents after the current source is invalidated during prepare', async () => {
  const api = school(), next = deferred<Response>(); api.prepare.mockReturnValueOnce(next.promise);
  const handoff = stage(); locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await waitFor(() => expect(api.prepare).toHaveBeenCalledOnce());
  act(() => invalidateTronClassSnapshot({ kind: 'platform', accountId: 'alice', context: scope.context, schoolId: 'pu' }));
  await act(async () => next.resolve(Response.json(preparation)));
  await screen.findByText('課務連接已更新，請重新確認後再讀取。');
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  // Reader invalidation hides the draft until the same identity is verified
  // again. Ending the session must also erase the in-memory transfer.
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  act(() => clearTronClassSnapshotContinuity());
  expect(readTronClassDraftHandoff(handoff.id, scope)).toBeNull();
});

it('requires a complete current coursework read before exposing any incoming draft', async () => {
  const api = school(); api.sync.mockResolvedValueOnce(Response.json({ ...snapshot, partial: true }));
  const handoff = stage(); locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByText('這份作業尚未讀取完整，請重新開啟。');
  expect(api.prepare).not.toHaveBeenCalled();
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新開啟作業' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('帶入報告'));
});

it.each(['owner', 'context', 'revision'])('rejects the handoff under a different %s', async field => {
  const api = school(), handoff = stage();
  if (field === 'owner') account.owner = 'bob';
  if (field === 'context') account.context = 'b'.repeat(43);
  if (field === 'revision') api.status.mockResolvedValueOnce(Response.json({ ...api.connection, revision: 'e'.repeat(32) }));
  locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  // A changed revision can also be rejected by the fresh coursework reader.
  await waitFor(() => expect(screen.queryByText('report.pdf')).toBeNull());
  if (field === 'revision') await screen.findByText('TronClass 連接已變更。請確認目前的 TronClass 帳號，再繼續讀取課程。');
  else await waitFor(() => expect(api.calls.some(row => row.action === 'sync')).toBe(true));
  expect(api.prepare).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('作業內容')).toBeNull();
});

it('does not import a new draft into an unresolved operation for the same student', async () => {
  const api = school(), handoff = stage();
  sessionStorage.setItem(pendingOperationKey(scope.owner, studentKey, revision, 12, 51), 'pending_operation_123456789');
  locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByRole('heading', { name: '核對繳交結果' });
  await waitFor(() => expect(api.prepare).toHaveBeenCalledOnce());
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(api.calls.map(row => row.action)).toEqual(['status', 'sync', 'prepare']);
});

it('waits for an asynchronous legacy operation lookup even if prepare finishes first', async () => {
  const api = school(), recovery = deferred<Response>(), handoff = stage();
  api.recover.mockReturnValueOnce(recovery.promise);
  sessionStorage.setItem(legacyPendingOperationKey(scope.owner, 12, 51), 'pending_operation_123456789');
  locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await waitFor(() => expect(api.prepare).toHaveBeenCalledOnce());
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  expect(screen.queryByText('report.pdf')).toBeNull();
  await act(async () => recovery.resolve(Response.json({ source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
    revision, operationId: 'pending_operation_123456789' })));
  await screen.findByRole('heading', { name: '核對繳交結果' });
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  expect(screen.queryByText('report.pdf')).toBeNull();
});

it('keeps a new draft sealed when an earlier operation lookup cannot be verified', async () => {
  const api = school(), handoff = stage();
  api.recover.mockResolvedValueOnce(Response.json({ operationId: 'pending_operation_123456789' }));
  sessionStorage.setItem(legacyPendingOperationKey(scope.owner, 12, 51), 'pending_operation_123456789');
  locate(handoff.href); render(<TronClassWorkspace workLanding={parseTronClassWorkLanding(navigation.params)} />);
  await screen.findByText('尚未收到可確認的回覆，請稍後重新查詢。');
  await waitFor(() => expect(api.prepare).toHaveBeenCalledOnce());
  expect(readTronClassDraftHandoff(handoff.id, scope)).not.toBeNull();
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '找回先前的繳交操作' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('帶入報告'));
});
