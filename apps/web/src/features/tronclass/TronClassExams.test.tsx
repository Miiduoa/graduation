import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTronClassClient, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassCourseExams, TronClassExamItem } from '@/lib/tronClassIntegrationTypes';
import { TronClassExams } from './TronClassExams';

afterEach(() => vi.unstubAllGlobals());

const revision = 'a'.repeat(32);
const exam = (value: Partial<TronClassExamItem>): TronClassExamItem => ({
  id: 401, courseId: 12, courseName: '資訊管理', title: '期中考', kind: 'exam',
  opensAt: '2026-11-20T01:00:00.000Z', closesAt: '2026-11-20T03:00:00.000Z', window: 'closed',
  attempted: true, attempts: 1, score: '87.5', scoreStatus: 'available',
  href: 'https://tronclass.pu.edu.tw/course/12/content', ...value,
});
const list = (exams: TronClassExamItem[], partial = false): TronClassCourseExams =>
  ({ kind: 'course-exams', revision, fetchedAt: '2026-12-06T00:00:00.000Z', courseId: 12, exams, partial });

function setup(exams: TronClassClient['exams'], query = '', courseRole?: TronClassCourseRole) {
  const onConnectionChanged = vi.fn();
  render(<TronClassExams client={{ exams } as unknown as TronClassClient} revision={revision} courseId={12}
    courseRole={courseRole} query={query} onConnectionChanged={onConnectionChanged} />);
  return { onConnectionChanged };
}

describe('TronClass exams tab', () => {
  it('puts an open, unanswered exam first and sends answering to TronClass', async () => {
    const read = vi.fn().mockResolvedValue(list([
      exam({}),
      exam({ id: 402, title: '期末考', window: 'open', attempted: false, attempts: 0, score: null, scoreStatus: 'none' }),
    ]));
    setup(read);
    const rows = within(await screen.findByRole('list', { name: '測驗清單' })).getAllByRole('listitem');
    expect(within(rows[0]).getByRole('heading', { name: '期末考' })).toBeTruthy();
    expect(within(rows[0]).getByText('開放中')).toBeTruthy();
    expect(within(rows[0]).getByText('尚未作答')).toBeTruthy();
    const answer = within(rows[0]).getByRole('link', { name: /到 TronClass 作答/ });
    expect(answer.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/12/content');
    expect(answer.getAttribute('rel')).toBe('noopener noreferrer');
    expect(answer.getAttribute('aria-label')).toBe('到 TronClass 作答，nuni 不會代為開始或送出測驗（另開分頁）');
    expect(within(rows[1]).getByText('已作答 · TronClass 成績 87.5')).toBeTruthy();
    expect(screen.queryByText(/nuni 不會代為開始或送出測驗/)).toBeNull();
    expect(screen.queryByText(/這裡整理測驗時間/)).toBeNull();
    expect(read).toHaveBeenCalledExactlyOnceWith(12, expect.any(AbortSignal), revision, undefined);
  });

  it('only views an open exam when TronClass does not confirm a student role', async () => {
    setup(vi.fn().mockResolvedValue(list([
      exam({ window: 'open', attempted: null, attempts: null, score: null, scoreStatus: 'unread' }),
    ])), '', 'teacher');
    const row = within(await screen.findByRole('list', { name: '測驗清單' })).getByRole('listitem');
    expect(within(row).getByRole('link', { name: /在 TronClass 查看/ })).toBeTruthy();
    expect(within(row).queryByRole('link', { name: /到 TronClass 作答/ })).toBeNull();
    expect(screen.getByText(/不顯示作答紀錄與成績/)).toBeTruthy();
  });

  it.each(['teacher', 'unknown'] as const)('hides unexpected personal results for %s', async role => {
    setup(vi.fn().mockResolvedValue(list([exam({})], true)), '', role);
    await screen.findByRole('heading', { name: '期中考' });
    expect(screen.queryByText(/TronClass 成績 87.5/)).toBeNull();
    expect(screen.queryByText(/已作答/)).toBeNull();
    expect(screen.queryByText(/部分成績這次沒有讀到/)).toBeNull();
  });

  it('never carries the previous client’s results into a new account read', async () => {
    const first = { exams: vi.fn().mockResolvedValue(list([exam({})])) } as unknown as TronClassClient;
    let finish!: (value: TronClassCourseExams) => void;
    const next = { exams: vi.fn(() => new Promise<TronClassCourseExams>(resolve => { finish = resolve; })) } as unknown as TronClassClient;
    const props = { revision, courseId: 12, courseRole: 'student' as const, query: '', onConnectionChanged: vi.fn() };
    const view = render(<TronClassExams {...props} client={first} />);
    await screen.findByText('已作答 · TronClass 成績 87.5');
    view.rerender(<TronClassExams {...props} client={next} />);
    expect(screen.queryByText('已作答 · TronClass 成績 87.5')).toBeNull();
    expect(screen.queryByRole('list', { name: '測驗清單' })).toBeNull();
    await act(async () => { finish(list([exam({ title: '新帳號測驗', score: '72' })])); });
    expect(screen.getByText('已作答 · TronClass 成績 72')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '期中考' })).toBeNull();
  });

  it('ignores a retired account’s late conflict rather than notifying the new account', async () => {
    let reject!: (reason: unknown) => void;
    const oldRead = vi.fn<(courseId: number, signal: AbortSignal, revision: string) => Promise<TronClassCourseExams>>(() =>
      new Promise<TronClassCourseExams>((_resolve, failure) => { reject = failure; }));
    const first = { exams: oldRead } as unknown as TronClassClient;
    const next = { exams: vi.fn().mockResolvedValue(list([exam({ title: '新帳號測驗' })])) } as unknown as TronClassClient;
    const props = { revision, courseId: 12, courseRole: 'student' as const, query: '', onConnectionChanged: vi.fn() };
    const view = render(<TronClassExams {...props} client={first} />);
    const signal = oldRead.mock.calls[0][1];
    const latest = vi.fn();
    view.rerender(<TronClassExams {...props} client={next} onConnectionChanged={latest} />);
    await screen.findByRole('heading', { name: '新帳號測驗' });
    expect(signal.aborted).toBe(true);
    await act(async () => { reject(new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連線已更新。', 409)); });
    expect(latest).not.toHaveBeenCalled();
    expect(props.onConnectionChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '新帳號測驗' })).toBeTruthy();
  });

  it.each(['course', 'item', 'missing-revision', 'missing-row-course'] as const)('rejects a successful response with an unverifiable %s scope and clears cached private rows', async mismatch => {
    const foreign = list([exam({ title: '不符範圍的測驗', score: '99', ...(mismatch === 'item' ? { courseId: 13 } : {}) })]);
    if (mismatch === 'course') foreign.courseId = 13;
    const response = mismatch === 'missing-revision' ? { ...foreign, revision: undefined }
      : mismatch === 'missing-row-course' ? { ...foreign, exams: foreign.exams.map(row => ({ ...row, courseId: undefined })) }
      : foreign;
    const read = vi.fn()
      .mockResolvedValueOnce(Response.json(list([exam({})])))
      .mockResolvedValueOnce(Response.json(response))
      .mockResolvedValueOnce(Response.json(list([exam({ title: '重新讀取成功', score: '72' })])));
    vi.stubGlobal('fetch', read);
    const client = createTronClassClient({ kind: 'platform', context: 'synthetic-context' });
    const onConnectionChanged = vi.fn();
    render(<TronClassExams client={client} revision={revision} courseId={12}
      courseRole="student" query="" onConnectionChanged={onConnectionChanged} />);
    await screen.findByText('已作答 · TronClass 成績 87.5');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      mismatch.startsWith('missing-') ? '尚未收到可確認的回覆' : '測驗資料與目前課程或連線不一致，請重新讀取。',
    );
    expect(screen.queryByRole('list', { name: '測驗清單' })).toBeNull();
    expect(screen.queryByText(/TronClass 成績/)).toBeNull();
    expect(screen.queryByText(/不符範圍的測驗/)).toBeNull();
    expect(onConnectionChanged).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect(await screen.findByText('已作答 · TronClass 成績 72')).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('never presents a withheld or unread score as a result', async () => {
    setup(vi.fn().mockResolvedValue(list([
      exam({ score: null, scoreStatus: 'unpublished' }),
      exam({ id: 403, title: '小考', score: null, scoreStatus: 'unread' }),
    ], true)));
    expect(await screen.findByText('已作答 · 成績尚未公布')).toBeTruthy();
    expect(screen.getByText('已作答 · 成績請到 TronClass 查看')).toBeTruthy();
    expect(screen.getByText('部分成績這次沒有讀到，請重新讀取或到 TronClass 查看。')).toBeTruthy();
    expect(screen.queryByText(/TronClass 成績 /)).toBeNull();
  });

  it('distinguishes an empty course from a search without matches', async () => {
    setup(vi.fn().mockResolvedValue(list([exam({})])), '不存在');
    expect(await screen.findByText('沒有符合搜尋條件的測驗。')).toBeTruthy();
  });

  it('shows a read failure without claiming there are no exams, and retries on request', async () => {
    const read = vi.fn()
      .mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '暫時無法讀取 TronClass。', 503))
      .mockResolvedValue(list([]));
    const { onConnectionChanged } = setup(read);
    expect((await screen.findByRole('alert')).textContent).toBe('暫時無法讀取 TronClass。');
    expect(screen.queryByText('這門課目前沒有測驗。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect(await screen.findByText('這門課目前沒有測驗。')).toBeTruthy();
    expect(onConnectionChanged).not.toHaveBeenCalled();
  });

  it('retires cached titles and scores when the server confirms course access is gone', async () => {
    const reason = new TronClassRequestError('TRONCLASS_COURSE_NOT_FOUND', '課程不存在或已無法存取。', 404);
    const read = vi.fn().mockResolvedValueOnce(list([exam({})])).mockRejectedValueOnce(reason);
    const { onConnectionChanged } = setup(read);
    await screen.findByRole('heading', { name: '期中考' });
    expect(screen.getByText('已作答 · TronClass 成績 87.5')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    await waitFor(() => expect(onConnectionChanged).toHaveBeenCalledExactlyOnceWith(reason));
    expect(screen.queryByRole('heading', { name: '期中考' })).toBeNull();
    expect(screen.queryByText('已作答 · TronClass 成績 87.5')).toBeNull();
    expect(screen.queryByRole('list', { name: '測驗清單' })).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])('clears private rows on an unclassified HTTP %s without replaying credentials', async status => {
    const read = vi.fn()
      .mockResolvedValueOnce(Response.json(list([exam({})])))
      .mockResolvedValueOnce(Response.json({ error: 'REQUEST_FAILED', message: '目前無法確認課程存取權。' }, { status }))
      .mockResolvedValueOnce(Response.json(list([exam({ title: '重新讀取成功', score: '72' })])));
    vi.stubGlobal('fetch', read);
    const client = createTronClassClient({ kind: 'platform', context: 'synthetic-context' });
    const onConnectionChanged = vi.fn();
    render(<TronClassExams client={client} revision={revision} courseId={12}
      courseRole="student" query="" onConnectionChanged={onConnectionChanged} />);
    await screen.findByText('已作答 · TronClass 成績 87.5');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect((await screen.findByRole('alert')).textContent).toBe('目前無法確認課程存取權。');
    expect(screen.queryByRole('list', { name: '測驗清單' })).toBeNull();
    expect(screen.queryByText('已作答 · TronClass 成績 87.5')).toBeNull();
    expect(onConnectionChanged).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect(await screen.findByText('已作答 · TronClass 成績 72')).toBeTruthy();
    expect(onConnectionChanged).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('keeps last-good exam rows on a transient source failure without revalidating the binding', async () => {
    const reason = new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '暫時無法讀取 TronClass。', 503);
    const read = vi.fn().mockResolvedValueOnce(list([exam({})])).mockRejectedValueOnce(reason);
    const { onConnectionChanged } = setup(read);
    await screen.findByRole('heading', { name: '期中考' });
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect((await screen.findByRole('alert')).textContent).toBe(reason.message);
    expect(screen.getByText(/這次讀取未完成，以下保留/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: '期中考' })).toBeTruthy();
    expect(onConnectionChanged).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps cached exam links unavailable during refresh and failure until a successful retry', async () => {
    const initial = list([exam({ window: 'open', attempted: false, attempts: 0, score: null, scoreStatus: 'none' })]);
    let finishRefresh!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finishRefresh = resolve; });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(initial))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json(initial));
    vi.stubGlobal('fetch', fetchMock);
    const client = createTronClassClient({ kind: 'platform', context: 'synthetic-context' });
    const onConnectionChanged = vi.fn();
    render(<TronClassExams client={client} revision={revision} courseId={12}
      courseRole="student" query="" onConnectionChanged={onConnectionChanged} />);
    expect(await screen.findByRole('link', { name: /到 TronClass 作答/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect(screen.queryByRole('link', { name: /TronClass/ })).toBeNull();
    expect(screen.getByRole('heading', { name: '期中考' })).toBeTruthy();
    await act(async () => {
      finishRefresh(Response.json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE', message: '暫時無法讀取 TronClass。' }, { status: 503 }));
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /TronClass/ })).toBeNull();
    expect(screen.getByText(/重新讀取成功後才能開啟校方測驗/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: '期中考' })).toBeTruthy();
    expect(onConnectionChanged).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    expect(await screen.findByRole('link', { name: /到 TronClass 作答/ })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onConnectionChanged).not.toHaveBeenCalled();
  });

  it.each(['http-409', 'successful-revision-mismatch'] as const)('hands a replaced binding (%s) back to the workspace and removes the previous rows', async mode => {
    const read = vi.fn().mockResolvedValueOnce(Response.json(list([exam({})])))
      .mockResolvedValueOnce(mode === 'http-409'
        ? Response.json({ error: 'TRONCLASS_BINDING_CHANGED', message: 'TronClass 連線已變更。' }, { status: 409 })
        : Response.json({ ...list([exam({})]), revision: 'b'.repeat(32) }));
    vi.stubGlobal('fetch', read);
    const client = createTronClassClient({ kind: 'platform', context: 'synthetic-context' });
    const onConnectionChanged = vi.fn();
    render(<TronClassExams client={client} revision={revision} courseId={12}
      courseRole="student" query="" onConnectionChanged={onConnectionChanged} />);
    await screen.findByRole('heading', { name: '期中考' });
    fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
    await waitFor(() => expect(onConnectionChanged).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      code: 'TRONCLASS_BINDING_CHANGED', status: 409,
    })));
    expect(screen.queryByRole('heading', { name: '期中考' })).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
