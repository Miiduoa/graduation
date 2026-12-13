import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  NuniError,
  type NuniQuiz,
  type NuniQuizResponse,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import { COURSE_WORK_LANDING_ATTR, COURSE_WORK_MISSING_QUIZ } from '@/lib/courseWorkLanding';
import { CourseQuizzes, quizReceiptDomId } from './CourseQuizzes';
import { prioritizeCourseQuizzes } from './courseAssignmentDiscovery';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(),
  session: null as null | {
    platformAccountId: string;
    context: string;
    isPlatformOperator: boolean;
  },
}));
vi.mock('./Session', () => ({
  browserRequest: mocks.request,
  useNuniSession: () => ({ session: mocks.session, refresh: mocks.refresh }),
}));
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const quizId = 'cwq_22222222-2222-4222-8222-222222222222';
const quizId2 = 'cwq_33333333-3333-4333-8333-333333333333';
const studentId = 'pa_44444444-4444-4444-8444-444444444444';
const teacherId = 'pa_55555555-5555-4555-8555-555555555555';
const otherId = 'pa_66666666-6666-4666-8666-666666666666';
const listPath = `class-workspaces/${workspaceId}/quizzes`;
const timestamp = '2026-10-08T08:00:00.000Z';
const workspace = (
  memberRole: NuniWorkspace['memberRole'] = 'student',
  state: NuniWorkspace['state'] = 'active',
): NuniWorkspace => ({ id: workspaceId, title: '設計研究', memberRole, state });
const answer = (extra: Partial<NuniQuizResponse> = {}): NuniQuizResponse => ({
  quizId,
  platformAccountId: studentId,
  displayName: '林同學',
  answer: '先觀察使用情境，再確認問題。',
  state: 'submitted',
  submittedAt: timestamp,
  teacherFeedback: null,
  reviewedAt: null,
  ...extra,
});
const quiz = (extra: Partial<NuniQuiz> = {}): NuniQuiz => ({
  id: quizId,
  workspaceId,
  title: '說明研究方法',
  prompt: '你會如何開始一次使用者研究？',
  state: 'open',
  createdAt: timestamp,
  closedAt: null,
  dueAt: null,
  unitId: null,
  unitTitle: null,
  responseCount: 0,
  myResponse: null,
  ...extra,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function session(account = studentId, context = 'a'.repeat(43)) {
  mocks.session = { platformAccountId: account, context, isPlatformOperator: false };
}
function replyList(items: NuniQuiz[]) {
  mocks.request.mockImplementation(async (path, _context, input) => {
    if (path === listPath && !input) return { quizzes: items };
    throw new Error(`Unexpected request ${path}`);
  });
}
function requestsTo(suffix: string) {
  return mocks.request.mock.calls.filter((call) => String(call[0]).endsWith(suffix) && call[2]);
}
function fillAnswer() {
  fireEvent.change(screen.getByLabelText('你的回答'), {
    target: { value: '先觀察使用情境，再確認問題。' },
  });
  fireEvent.click(screen.getByLabelText(/我已檢查回答/));
}
function reviewAndPublish() {
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '發布測驗' }));
}

function openPublish() {
  fireEvent.click(screen.getByText('發布文字測驗'));
  fireEvent.change(screen.getByLabelText('測驗名稱'), { target: { value: '新的題目' } });
  fireEvent.change(screen.getByLabelText('題目', { exact: true }), {
    target: { value: '請提出一個研究問題。' },
  });
}

it('searches quiz content and keeps an answer draft when a direct link clears the search', async () => {
  replyList([quiz(), quiz({ id: quizId2, title: '第二份測驗', prompt: '請比較兩種模型。' })]);
  render(<CourseQuizzes workspace={workspace()} />);
  const card = await screen.findByRole('article', { name: '測驗：說明研究方法' });
  const editor = within(card).getByLabelText('你的回答') as HTMLTextAreaElement;
  expect(screen.getByRole('heading', { name: '測驗與結果' })).toBeTruthy();
  expect(screen.queryByText('作答草稿保留在目前頁面。')).toBeNull();
  fireEvent.change(editor, { target: { value: '保留我的研究回答' } });
  expect(screen.getByText('作答草稿保留在目前頁面。')).toBeTruthy();
  const search = screen.getByRole('searchbox', { name: '搜尋測驗' });
  fireEvent.change(search, { target: { value: '兩種 模型' } });
  expect(screen.queryByRole('article', { name: '測驗：說明研究方法' })).toBeNull();
  expect(screen.getByRole('article', { name: '測驗：第二份測驗' })).toBeTruthy();
  act(() => {
    window.history.replaceState({}, '', `#quiz-${quizId}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect((search as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('article', { name: '測驗：說明研究方法' })).toBeTruthy();
  expect(editor.value).toBe('保留我的研究回答');
  fireEvent.change(search, { target: { value: '找不到' } });
  expect(screen.getByText('沒有符合的測驗。試試其他關鍵字，或清除搜尋。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(editor.value).toBe('保留我的研究回答');
  expect(document.activeElement).toBe(search);
});

it('puts unsubmitted open quizzes first without treating a suggested date as a closure', () => {
  const received = quiz({ myResponse: answer() });
  const future = quiz({ id: quizId2, dueAt: '2026-11-01T08:00:00+08:00' });
  const passed = quiz({ id: 'passed', dueAt: '2026-01-01T08:00:00', state: 'open' });
  const closed = quiz({ id: 'closed', state: 'closed', closedAt: timestamp });
  const source = [received, future, closed, passed];
  expect(prioritizeCourseQuizzes(source, workspace()).map((item) => item.id)).toEqual([
    'passed',
    quizId2,
    quizId,
    'closed',
  ]);
  expect(prioritizeCourseQuizzes(source, workspace('co-teacher'))).toBe(source);
  expect(prioritizeCourseQuizzes(source, workspace('student', 'archived'))).toBe(source);
});

beforeEach(() => {
  mocks.request.mockReset();
  mocks.refresh.mockReset();
  session();
  window.history.replaceState(null, '', '/');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(timestamp));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-reduced-motion');
});

it('opens the exact linked quiz recipient even when it is already reviewed and another quiz has the same student', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  session(teacherId);
  window.history.replaceState(null, '', `/classroom/course/${workspaceId}?campus=pu&review=${studentId}#quiz-${quizId2}`);
  mocks.request.mockImplementation(async path => {
    if (path === listPath) return { quizzes: [quiz(), quiz({ id: quizId2, title: '第二份測驗' })] };
    if (path === `${listPath}/${quizId2}/responses`) return { responses: [answer({ quizId: quizId2,
      teacherFeedback: '已確認', reviewedAt: '2026-10-08T09:00:00.000Z' })] };
    throw new Error(`Unexpected request ${path}`);
  });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await screen.findByLabelText('給 林同學 的回饋');
  await waitFor(() => expect(document.activeElement).toBe(editor));
  // Exercise the ordering that occurs with a fast receipt response and a delayed activity frame.
  act(() => { frames.forEach(callback => callback(0)); });
  expect(document.activeElement).toBe(editor);
  expect(editor.closest('details')?.hasAttribute('open')).toBe(true);
  expect(editor.closest('li')?.hasAttribute('hidden')).toBe(false);
  expect(document.getElementById(quizReceiptDomId(workspaceId, quizId, studentId))).toBeNull();
  expect(mocks.request.mock.calls.filter(([path]) => String(path).endsWith('/responses'))).toHaveLength(1);
});

it('shows a missing quiz receipt after following a stale workspace link without any feedback write', async () => {
  session(teacherId);
  window.history.replaceState(null, '', `/classroom/course/${workspaceId}?review=${studentId}#quiz-${quizId}`);
  mocks.request.mockResolvedValueOnce({ quizzes: [quiz()] }).mockResolvedValueOnce({ responses: [] });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  expect(await screen.findByText('找不到指定的作答內容，請選擇其他學生。')).toBeTruthy();
  expect(mocks.request.mock.calls.every(call => call[2] === undefined)).toBe(true);
});

it('keeps loading, failure and an empty quiz list distinct and offers a real retry', async () => {
  const pending = deferred<unknown>();
  mocks.request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ quizzes: [] });
  render(<CourseQuizzes workspace={workspace()} />);
  expect(screen.getByText('正在讀取測驗…')).toBeTruthy();
  expect(screen.queryByText('老師還沒有發布測驗。')).toBeNull();
  await act(async () => pending.reject(new TypeError('offline')));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText('老師還沒有發布測驗。')).toBeNull();
  fireEvent.click(screen.getByText('重新讀取測驗'));
  await screen.findByText('老師還沒有發布測驗。');
});

it('preserves the original publish payload and key across an uncertain response and blocks duplicates', async () => {
  session(teacherId);
  const pending = deferred<unknown>();
  let published = false;
  mocks.request.mockImplementation(async (path, _context, input) => {
    if (path === listPath && !input) return { quizzes: [] };
    if (path === listPath && input) {
      if (!published) {
        published = true;
        return pending.promise;
      }
      return quiz({ title: '新的題目', prompt: '請提出一個研究問題。' });
    }
    throw new Error('Unexpected route');
  });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByText('還沒有測驗。可以先發布一個文字題目。');
  openPublish();
  expect(screen.getByText(/時間依台北時間顯示/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('建議完成時間（選填）'), {
    target: { value: '2026-10-09T14:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(requestsTo('/quizzes')).toHaveLength(0);
  const review = screen.getByRole('region', { name: '確認發布文字測驗' });
  expect(within(review).getByText('新的題目')).toBeTruthy();
  const button = screen.getByRole('button', { name: '發布測驗' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(button);
  fireEvent.click(button);
  expect(requestsTo('/quizzes')).toHaveLength(1);
  expect(screen.queryByText('測驗已發布。')).toBeNull();
  await act(async () => pending.reject(new TypeError('connection lost')));
  expect(screen.getByRole('heading', { name: '發布文字測驗未完成' })).toBeTruthy();
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect(
    (screen.getByLabelText('測驗名稱') as HTMLInputElement).closest('fieldset')?.disabled,
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('測驗名稱'), { target: { value: '不應另建的內容' } });
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('測驗已發布。');
  const writes = requestsTo('/quizzes');
  expect(writes).toHaveLength(2);
  expect(writes[1][2]).toEqual(writes[0][2]);
  expect(writes[1][2]).toEqual(
    expect.objectContaining({
      title: '新的題目',
      prompt: '請提出一個研究問題。',
      dueAt: '2026-10-09T14:00:00+08:00',
    }),
  );
  expect(screen.getAllByRole('article')).toHaveLength(1);
});

it('links a new quiz to its selected teaching chapter without replacing text quiz behavior', async () => {
  session(teacherId);
  const unitId = 'cwu_11111111-1111-4111-8111-111111111111';
  const unit = { id: unitId, workspaceId, title: '第三章', position: 2, createdAt: timestamp };
  mocks.request.mockImplementation(async (path, _context, input) => {
    if (path === listPath && !input) return { quizzes: [] };
    if (path === listPath && input) {
      return quiz({ title: input.title, prompt: input.prompt, unitId, unitTitle: unit.title });
    }
    throw new Error('Unexpected route');
  });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} units={[unit]} />);
  await screen.findByText('還沒有測驗。可以先發布一個文字題目。');
  openPublish();
  fireEvent.change(screen.getByLabelText('所屬章節（選填）'), { target: { value: unitId } });
  reviewAndPublish();
  await screen.findByText('測驗已發布。');
  expect(requestsTo('/quizzes')[0][2]).toEqual(
    expect.objectContaining({ unitId, idempotencyKey: expect.any(String) }),
  );
  expect(screen.getByText('章節：第三章')).toBeTruthy();
});

it('treats teacher permission rejection as a failed publish, retaining editable input', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [] })
    .mockRejectedValueOnce(new NuniError(403, 'TEACHER_REQUIRED'));
  render(<CourseQuizzes workspace={workspace('co-teacher')} />);
  await screen.findByText('還沒有測驗。可以先發布一個文字題目。');
  openPublish();
  reviewAndPublish();
  await screen.findByText('你目前沒有這項操作的權限。');
  expect(screen.queryByText('測驗已發布。')).toBeNull();
  expect((screen.getByLabelText('測驗名稱') as HTMLInputElement).value).toBe('新的題目');
  expect(
    (screen.getByLabelText('測驗名稱') as HTMLInputElement).closest('fieldset')?.disabled,
  ).toBe(false);
});

it('requires student confirmation then preserves the receipt and prefills an update form', async () => {
  mocks.request.mockResolvedValueOnce({ quizzes: [quiz()] }).mockResolvedValueOnce(
    quiz({
      responseCount: 1,
      myResponse: answer({ teacherFeedback: '請補充訪談對象。', reviewedAt: timestamp }),
    }),
  );
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  const textarea = screen.getByLabelText('你的回答');
  fireEvent.change(textarea, { target: { value: '先觀察使用情境，再確認問題。' } });
  fireEvent.submit(textarea.closest('form')!);
  await screen.findByRole('alert');
  expect(requestsTo('/submit')).toHaveLength(0);
  fireEvent.click(screen.getByLabelText(/我已檢查回答/));
  fireEvent.click(screen.getByRole('button', { name: '送出作答' }));
  await screen.findByText('已送出作答');
  expect(
    within(screen.getByText('已送出作答').parentElement!).getByText('先觀察使用情境，再確認問題。'),
  ).toBeTruthy();
  expect(screen.getByText('請補充訪談對象。')).toBeTruthy();
  expect((screen.getByLabelText('你的回答') as HTMLTextAreaElement).value).toBe(answer().answer);
  expect(screen.getByRole('button', { name: '更新回答' })).toBeTruthy();
  expect(screen.queryByText(/送出後無法修改/)).toBeNull();
  expect(screen.queryByText('查看作答')).toBeNull();
  expect(screen.queryByText('發布文字測驗')).toBeNull();
});

it('updates an existing answer, preserves an uncertain update key, and uses a fresh key for the next edit', async () => {
  const updated = answer({ answer: '補上訪談對象。', submittedAt: '2026-10-08T09:00:00.000Z' });
  const final = answer({ answer: '再補上訪談問題。', submittedAt: '2026-10-08T10:00:00.000Z' });
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ myResponse: answer(), responseCount: 1 })] })
    .mockRejectedValueOnce(new TypeError('reply lost'))
    .mockResolvedValueOnce(quiz({ myResponse: updated, responseCount: 1 }))
    .mockResolvedValueOnce(quiz({ myResponse: final, responseCount: 1 }));
  render(<CourseQuizzes workspace={workspace()} />);
  const editor = (await screen.findByLabelText('你的回答')) as HTMLTextAreaElement;
  expect(editor.value).toBe(answer().answer);
  fireEvent.change(editor, { target: { value: updated.answer } });
  fireEvent.click(screen.getByLabelText(/我已檢查回答/));
  fireEvent.click(screen.getByRole('button', { name: '更新回答' }));
  await screen.findByRole('button', { name: '確認送出結果' });
  expect(screen.getByText(answer().answer)).toBeTruthy();
  expect((editor.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('回答已更新。');
  expect(requestsTo('/submit')[1][2]).toEqual(requestsTo('/submit')[0][2]);
  expect(editor.value).toBe(updated.answer);
  fireEvent.change(editor, { target: { value: final.answer } });
  fireEvent.click(screen.getByLabelText(/我已檢查回答/));
  fireEvent.click(screen.getByRole('button', { name: '更新回答' }));
  await screen.findByText(final.answer);
  expect(requestsTo('/submit')[2][2].idempotencyKey).not.toBe(
    requestsTo('/submit')[1][2].idempotencyKey,
  );
});

it('does not overwrite a dirty draft when a refresh discovers another saved answer', async () => {
  const newer = answer({ answer: '另一個裝置的回答', submittedAt: '2026-10-08T09:00:00.000Z' });
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ myResponse: answer(), responseCount: 1 })] })
    .mockResolvedValueOnce({ quizzes: [quiz({ myResponse: newer, responseCount: 1 })] });
  render(<CourseQuizzes workspace={workspace()} />);
  const editor = (await screen.findByLabelText('你的回答')) as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: '本機未送出的草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '更新測驗' }));
  await screen.findByRole('region', { name: '回答內容已更新' });
  expect(editor.value).toBe('本機未送出的草稿');
  fireEvent.click(screen.getByLabelText(/我已檢查回答/));
  fireEvent.click(screen.getByRole('button', { name: '更新回答' }));
  await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
  expect(requestsTo('/submit')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '改用目前回答' }));
  expect(editor.value).toBe(newer.answer);
  expect(screen.queryByRole('region', { name: '回答內容已更新' })).toBeNull();
});

it('retries an uncertain answer with the same content and idempotency key', async () => {
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz()] })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(quiz({ responseCount: 1, myResponse: answer() }));
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fillAnswer();
  fireEvent.click(screen.getByRole('button', { name: '送出作答' }));
  await screen.findByRole('button', { name: '確認送出結果' });
  expect(screen.queryByText('已送出作答')).toBeNull();
  fireEvent.change(screen.getByLabelText('你的回答'), {
    target: { value: '新的回答不應替換原送出內容' },
  });
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('已送出作答');
  expect(requestsTo('/submit')[1][2]).toEqual(requestsTo('/submit')[0][2]);
});

it('shows a passed suggested date truthfully while an open quiz remains answerable', async () => {
  replyList([quiz({ dueAt: '2026-10-07T08:00:00.000Z' })]);
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByText('已過建議完成時間');
  expect(screen.getByLabelText('你的回答')).toBeTruthy();
  // Still answerable: the submit action is offered and not disabled.
  expect((screen.getByRole('button', { name: '送出作答' }) as HTMLButtonElement).disabled).toBe(false);
});

it('treats a quiz dueAt without offset as Taipei time', async () => {
  replyList([quiz({ dueAt: '2026-10-07T16:00:00' })]);
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByText('已過建議完成時間');
  expect(
    within(screen.getByRole('article', { name: '測驗：說明研究方法' })).getByText(
      '2026/10/7 下午4:00',
    ),
  ).toBeTruthy();
});

it('closed quizzes show the absence of an answer and cannot be submitted', async () => {
  replyList([quiz({ state: 'closed', closedAt: timestamp })]);
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByText('這份測驗已結束，沒有你的作答紀錄。');
  expect(screen.queryByLabelText('你的回答')).toBeNull();
});

it.each(['student', 'owner-teacher'] as const)(
  'archived %s views are read-only and do not call the unavailable teacher responses API',
  async (role) => {
    replyList([quiz()]);
    render(<CourseQuizzes workspace={workspace(role, 'archived')} />);
    await screen.findByRole('heading', { name: '說明研究方法' });
    expect(screen.queryByText('發布文字測驗')).toBeNull();
    expect(screen.queryByText('結束測驗')).toBeNull();
    expect(screen.queryByLabelText('你的回答')).toBeNull();
    expect(screen.queryByText('查看作答')).toBeNull();
    expect(mocks.request.mock.calls).toHaveLength(1);
  },
);

it('teacher response errors do not become empty responses, and feedback only changes after acknowledgment', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ responses: [answer()] })
    .mockRejectedValueOnce(new TypeError('lost feedback response'))
    .mockResolvedValueOnce(answer({ teacherFeedback: '請補充研究對象。', reviewedAt: timestamp }));
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fireEvent.click(screen.getByRole('button', { name: '查看作答' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('尚未收到作答。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看作答' }));
  await screen.findByText('林同學');
  fireEvent.click(screen.getByText('填寫回饋'));
  fireEvent.change(screen.getByLabelText('給 林同學 的回饋'), {
    target: { value: '請補充研究對象。' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存回饋' }));
  await screen.findByRole('button', { name: '確認送出結果' });
  expect(screen.queryByText('已儲存的回饋')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('回饋已儲存，學生現在可以查看。');
  expect(
    within(screen.getByText('已儲存的回饋').parentElement!).getByText('請補充研究對象。'),
  ).toBeTruthy();
  expect(requestsTo('/feedback')[1][2]).toEqual(requestsTo('/feedback')[0][2]);
});

it('discards an old account quiz response immediately when the session changes', async () => {
  const old = deferred<unknown>();
  mocks.request.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ quizzes: [] });
  const view = render(<CourseQuizzes workspace={workspace()} />);
  session(otherId, 'b'.repeat(43));
  view.rerender(<CourseQuizzes workspace={workspace()} />);
  await screen.findByText('老師還沒有發布測驗。');
  await act(async () => old.resolve({ quizzes: [quiz({ myResponse: answer() })] }));
  expect(screen.queryByText('先觀察使用情境，再確認問題。')).toBeNull();
  expect(screen.queryByText('說明研究方法')).toBeNull();
});

it('late teacher response lists cannot expose student answers in a new session', async () => {
  session(teacherId);
  const old = deferred<unknown>();
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ quizzes: [quiz()] });
  const view = render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fireEvent.click(screen.getByRole('button', { name: '查看作答' }));
  session(otherId, 'b'.repeat(43));
  view.rerender(<CourseQuizzes workspace={workspace()} />);
  await screen.findByLabelText('你的回答');
  await act(async () => old.resolve({ responses: [answer()] }));
  expect(screen.queryByText('林同學')).toBeNull();
  expect(screen.queryByText('先觀察使用情境，再確認問題。')).toBeNull();
});

it('late publish acknowledgment cannot add a quiz after account switch', async () => {
  session(teacherId);
  const old = deferred<unknown>();
  mocks.request
    .mockResolvedValueOnce({ quizzes: [] })
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ quizzes: [] });
  const view = render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByText('還沒有測驗。可以先發布一個文字題目。');
  openPublish();
  reviewAndPublish();
  session(otherId, 'b'.repeat(43));
  view.rerender(<CourseQuizzes workspace={workspace()} />);
  await screen.findByText('老師還沒有發布測驗。');
  await act(async () => old.resolve(quiz({ title: '前一個帳號發布的題目' })));
  expect(screen.queryByText('前一個帳號發布的題目')).toBeNull();
  expect(screen.queryByText('測驗已發布。')).toBeNull();
});

it('closing requires explicit confirmation and recovers a lost acknowledgment by reading actual state', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz()] })
    .mockRejectedValueOnce(new TypeError('lost close response'))
    .mockResolvedValueOnce({ quizzes: [quiz({ state: 'closed', closedAt: timestamp })] });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fireEvent.click(screen.getByText('結束測驗'));
  const checkbox = screen.getByLabelText('我確認結束這份測驗。');
  fireEvent.submit(checkbox.closest('form')!);
  await screen.findByRole('alert');
  expect(requestsTo('/close')).toHaveLength(0);
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: '確認結束測驗' }));
  await screen.findByRole('button', { name: '確認送出結果' });
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('已結束');
  expect(requestsTo('/close')).toHaveLength(1);
  expect(screen.queryByText('確認結束測驗')).toBeNull();
});

it('a close conflict is not success when the fresh server read still says open', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz()] })
    .mockRejectedValueOnce(new NuniError(409, 'CONFLICT'))
    .mockResolvedValueOnce({ quizzes: [quiz()] });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fireEvent.click(screen.getByText('結束測驗'));
  fireEvent.click(screen.getByLabelText('我確認結束這份測驗。'));
  fireEvent.click(screen.getByRole('button', { name: '確認結束測驗' }));
  await screen.findByText('資料已變更，請更新後確認目前狀態。');
  expect(screen.queryByText('已結束')).toBeNull();
  expect(screen.getByText('開放作答')).toBeTruthy();
});

it('a refresh started before a confirmed publish cannot erase the new quiz afterward', async () => {
  session(teacherId);
  const refresh = deferred<unknown>();
  mocks.request
    .mockResolvedValueOnce({ quizzes: [] })
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce(quiz({ id: quizId2, title: '已確認的新題目' }));
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  await screen.findByText('還沒有測驗。可以先發布一個文字題目。');
  fireEvent.click(screen.getByRole('button', { name: '更新測驗' }));
  openPublish();
  reviewAndPublish();
  await screen.findByRole('heading', { name: '已確認的新題目' });
  await act(async () => refresh.resolve({ quizzes: [] }));
  expect(screen.getByRole('heading', { name: '已確認的新題目' })).toBeTruthy();
});

async function openFeedbackEditor() {
  await screen.findByRole('heading', { name: '說明研究方法' });
  fireEvent.click(screen.getByRole('button', { name: '查看作答' }));
  const editor = await screen.findByLabelText('給 林同學 的回饋');
  fireEvent.click(screen.getByText('修改回饋'));
  return editor as HTMLTextAreaElement;
}
const reviewedAnswer = (feedback: string, reviewedAt = timestamp) =>
  answer({ teacherFeedback: feedback, reviewedAt });

it.each(['student', 'owner-teacher'] as const)(
  'marks earlier quiz feedback after a student edit for %s',
  async (role) => {
    const revised = answer({
      answer: '更新後的作答',
      submittedAt: '2026-10-08T10:00:00.000Z',
      teacherFeedback: '針對舊回答的回饋',
      reviewedAt: timestamp,
    });
    session(role === 'student' ? studentId : teacherId);
    mocks.request
      .mockResolvedValueOnce({
        quizzes: [quiz({ myResponse: role === 'student' ? revised : null, responseCount: 1 })],
      })
      .mockResolvedValueOnce({ responses: [revised] });
    render(<CourseQuizzes workspace={workspace(role)} />);
    if (role === 'owner-teacher') {
      fireEvent.click(await screen.findByRole('button', { name: '查看作答' }));
    }
    await screen.findByText('回饋早於最新繳交');
  },
);

it('requires a teacher to review a refreshed student answer before saving a dirty feedback draft', async () => {
  session(teacherId);
  const original = reviewedAnswer('已有回饋');
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [original] })
    .mockResolvedValueOnce({
      responses: [
        { ...original, answer: '學生已更新答案', submittedAt: '2026-10-08T10:00:00.000Z' },
      ],
    });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  fireEvent.change(editor, { target: { value: '針對舊稿寫的未送出回饋' } });
  fireEvent.click(screen.getByRole('button', { name: '更新作答' }));
  await screen.findByText('學生已更新答案');
  expect(screen.getByRole('region', { name: '回饋內容已更新' })).toBeTruthy();
  fireEvent.submit(editor.closest('form')!);
  await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
  expect(requestsTo('/feedback')).toHaveLength(0);
  expect(editor.value).toBe('針對舊稿寫的未送出回饋');
});

it('refreshes an untouched quiz feedback editor to the newest saved text', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('舊回饋')] })
    .mockResolvedValueOnce({
      responses: [reviewedAnswer('其他老師的新回饋', '2026-10-08T10:00:00.000Z')],
    });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  expect(editor.value).toBe('舊回饋');
  fireEvent.click(screen.getByRole('button', { name: '更新作答' }));
  await waitFor(() => expect(editor.value).toBe('其他老師的新回饋'));
  expect(screen.queryByRole('region', { name: '回饋內容已更新' })).toBeNull();
});

it('preserves a dirty quiz feedback draft and requires a choice before overwriting new feedback', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('舊回饋')] })
    .mockResolvedValueOnce({
      responses: [reviewedAnswer('其他老師的新回饋', '2026-10-08T10:00:00.000Z')],
    })
    .mockResolvedValueOnce(reviewedAnswer('自己的草稿', '2026-10-08T10:30:00.000Z'));
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  fireEvent.change(editor, { target: { value: '自己的草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '更新作答' }));
  await screen.findByRole('region', { name: '回饋內容已更新' });
  expect(editor.value).toBe('自己的草稿');
  fireEvent.submit(editor.closest('form')!);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '儲存回饋' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(requestsTo('/feedback')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '保留草稿，儲存時覆寫' }));
  fireEvent.submit(editor.closest('form')!);
  await screen.findByText('回饋已儲存，學生現在可以查看。');
  expect(requestsTo('/feedback')[0][2].feedback).toBe('自己的草稿');
});

it('lets teachers discard a conflicting quiz feedback draft without writing', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('舊回饋')] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('其他老師的新回饋')] });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  fireEvent.change(editor, { target: { value: '自己的草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '更新作答' }));
  await screen.findByRole('region', { name: '回饋內容已更新' });
  fireEvent.click(screen.getByRole('button', { name: '改用目前回饋' }));
  expect(editor.value).toBe('其他老師的新回饋');
  expect(screen.queryByRole('region', { name: '回饋內容已更新' })).toBeNull();
  expect(requestsTo('/feedback')).toHaveLength(0);
});

it('replays an uncertain quiz feedback attempt unchanged after refreshed feedback changes', async () => {
  session(teacherId);
  const latest = reviewedAnswer('其他老師的新回饋', '2026-10-08T10:00:00.000Z');
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('舊回饋')] })
    .mockRejectedValueOnce(new TypeError('acknowledgment lost'))
    .mockResolvedValueOnce({ responses: [latest] })
    .mockResolvedValueOnce(latest);
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  fireEvent.change(editor, { target: { value: '自己的草稿' } });
  fireEvent.submit(editor.closest('form')!);
  await screen.findByRole('button', { name: '確認送出結果' });
  const original = requestsTo('/feedback')[0][2];
  fireEvent.click(screen.getByRole('button', { name: '更新作答' }));
  await screen.findByRole('region', { name: '回饋內容已更新' });
  expect(editor.value).toBe('自己的草稿');
  expect(
    (screen.getByRole('button', { name: '改用目前回饋' }) as HTMLButtonElement).closest('fieldset')
      ?.disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('這份回饋已有新的內容，上方顯示目前儲存的版本。');
  expect(requestsTo('/feedback')[1][2]).toEqual(original);
  expect(editor.value).toBe(latest.teacherFeedback);
  expect(screen.queryByText('回饋已儲存，學生現在可以查看。')).toBeNull();
});

it('does not show a pending teacher feedback receipt after the course role changes', async () => {
  session(teacherId);
  const pending = deferred<unknown>();
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 1 })] })
    .mockResolvedValueOnce({ responses: [reviewedAnswer('舊回饋')] })
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ quizzes: [quiz()] });
  const view = render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const editor = await openFeedbackEditor();
  fireEvent.change(editor, { target: { value: '尚未確認的回饋' } });
  fireEvent.submit(editor.closest('form')!);
  view.rerender(<CourseQuizzes workspace={workspace('student')} />);
  await screen.findByLabelText('你的回答');
  await act(async () => pending.resolve(reviewedAnswer('尚未確認的回饋')));
  expect(screen.queryByText('林同學')).toBeNull();
  expect(screen.queryByText('尚未確認的回饋')).toBeNull();
  expect(screen.queryByText('回饋已儲存，學生現在可以查看。')).toBeNull();
});

it('counts answerable quizzes separately from submitted and closed quizzes even after a suggested date', async () => {
  replyList([
    quiz({ dueAt: '2026-10-07T08:00:00.000Z' }),
    quiz({
      id: quizId2,
      title: '已回饋的測驗',
      responseCount: 1,
      myResponse: answer({
        quizId: quizId2,
        teacherFeedback: '請補充觀察方式。',
        reviewedAt: timestamp,
      }),
    }),
    quiz({
      id: 'cwq_77777777-7777-4777-8777-777777777777',
      title: '結束的測驗',
      state: 'closed',
      closedAt: timestamp,
    }),
  ]);
  render(<CourseQuizzes workspace={workspace()} />);
  fireEvent.click(await screen.findByRole('button', { name: '待作答 1' }));
  expect(screen.getByRole('article', { name: '測驗：說明研究方法' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '測驗：結束的測驗' })).toBeNull();
  expect(screen.queryByRole('article', { name: '測驗：已回饋的測驗' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '老師回饋 1' }));
  expect(screen.getByRole('article', { name: '測驗：已回饋的測驗' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '測驗：說明研究方法' })).toBeNull();
  expect(screen.getByRole('button', { name: '已作答 1' })).toBeTruthy();
});

it('preserves a draft through filtering and a failed refresh, then reveals the acknowledged answer', async () => {
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz()] })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(quiz({ myResponse: answer(), responseCount: 1 }));
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fillAnswer();
  const editor = screen.getByLabelText('你的回答') as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole('button', { name: '老師回饋 0' }));
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.getByText('這個分類目前沒有測驗。選擇「全部」可查看其他內容。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '待作答 1' }));
  expect(screen.getByLabelText('你的回答')).toBe(editor);
  expect(editor.value).toBe('先觀察使用情境，再確認問題。');
  fireEvent.click(screen.getByRole('button', { name: '更新測驗' }));
  await screen.findByRole('alert');
  expect(editor.value).toBe('先觀察使用情境，再確認問題。');
  expect((screen.getByLabelText(/我已檢查回答/) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '送出作答' }));
  await screen.findByText('已送出作答');
  expect(screen.getByRole('article', { name: '測驗：說明研究方法' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '已作答 1' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('button', { name: '待作答 0' })).toBeTruthy();
});

it('retains an uncertain submission and its original key while a student switches task filters', async () => {
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz()] })
    .mockRejectedValueOnce(new TypeError('acknowledgment lost'))
    .mockResolvedValueOnce(quiz({ myResponse: answer(), responseCount: 1 }));
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fillAnswer();
  fireEvent.click(screen.getByRole('button', { name: '送出作答' }));
  await screen.findByRole('button', { name: '確認送出結果' });
  fireEvent.click(screen.getByRole('button', { name: '已作答 0' }));
  fireEvent.click(screen.getByRole('button', { name: '待作答 1' }));
  expect(
    (screen.getByLabelText('你的回答').closest('fieldset') as HTMLFieldSetElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '確認送出結果' }));
  await screen.findByText('已送出作答');
  expect(requestsTo('/submit')[1][2]).toEqual(requestsTo('/submit')[0][2]);
});

it('positions and focuses incoming quiz links after loading, and responds to another link while showing all', async () => {
  window.history.replaceState(null, '', `#quiz-${quizId}`);
  const pending = deferred<unknown>();
  mocks.request.mockReturnValueOnce(pending.promise);
  render(<CourseQuizzes workspace={workspace()} />);
  await act(async () =>
    pending.resolve({ quizzes: [quiz(), quiz({ id: quizId2, title: '第二份測驗' })] }),
  );
  const first = screen.getByRole('article', { name: '測驗：說明研究方法' });
  const second = screen.getByRole('article', { name: '測驗：第二份測驗' });
  first.scrollIntoView = vi.fn();
  second.scrollIntoView = vi.fn();
  await waitFor(() => expect(first.scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
  expect(document.activeElement).toBe(first);
  act(() => {
    window.history.replaceState(null, '', `#quiz-${quizId2}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await waitFor(() => expect(second.scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
  expect(document.activeElement).toBe(second);
  expect(first.scrollIntoView).toHaveBeenCalledTimes(1);
});

it('shows the submitted answer when a deep link opens an already answered quiz', async () => {
  window.history.replaceState(null, '', `#quiz-${quizId}`);
  replyList([quiz({ myResponse: answer(), responseCount: 1 })]);
  render(<CourseQuizzes workspace={workspace()} />);
  const card = await screen.findByRole('article', { name: '測驗：說明研究方法' });
  card.scrollIntoView = vi.fn();
  await waitFor(() => expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  expect(within(card).getByText('已送出作答')).toBeTruthy();
  expect(within(card).getByDisplayValue('先觀察使用情境，再確認問題。')).toBeTruthy();
});

it('explains a missing quiz link instead of a blank panel', async () => {
  window.history.replaceState(null, '', '#quiz-missing');
  replyList([quiz()]);
  render(<CourseQuizzes workspace={workspace()} />);
  expect(await screen.findByText(COURSE_WORK_MISSING_QUIZ)).toBeTruthy();
  expect(screen.getByRole('article', { name: '測驗：說明研究方法' })).toBeTruthy();
});

it('a linked quiz leaves a filtered view without erasing an answer draft', async () => {
  replyList([quiz()]);
  render(<CourseQuizzes workspace={workspace()} />);
  await screen.findByRole('heading', { name: '說明研究方法' });
  fillAnswer();
  fireEvent.click(screen.getByRole('button', { name: '老師回饋 0' }));
  act(() => {
    window.history.replaceState(null, '', `#quiz-${quizId}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(screen.getByRole('article', { name: '測驗：說明研究方法' })).toBeTruthy();
  expect((screen.getByLabelText('你的回答') as HTMLTextAreaElement).value).toBe(
    '先觀察使用情境，再確認問題。',
  );
  expect(screen.getByRole('button', { name: '全部 1' }).getAttribute('aria-pressed')).toBe('true');
});

it('teachers can find quizzes with received responses and publishing reveals a new quiz outside that filter', async () => {
  session(teacherId);
  mocks.request
    .mockResolvedValueOnce({
      quizzes: [quiz(), quiz({ id: quizId2, title: '已有學生作答', responseCount: 2 })],
    })
    .mockResolvedValueOnce(
      quiz({ id: 'cwq_77777777-7777-4777-8777-777777777777', title: '新的題目' }),
    );
  render(<CourseQuizzes workspace={workspace('co-teacher')} />);
  fireEvent.click(await screen.findByRole('button', { name: '已收到作答 1' }));
  expect(screen.getByRole('article', { name: '測驗：已有學生作答' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '測驗：說明研究方法' })).toBeNull();
  expect(screen.queryByRole('button', { name: /待作答/ })).toBeNull();
  openPublish();
  reviewAndPublish();
  await screen.findByRole('heading', { name: '新的題目' });
  expect(screen.getByRole('article', { name: '測驗：新的題目' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '全部 3' }).getAttribute('aria-pressed')).toBe('true');
});

it('does not describe an archived quiz as open or pending', async () => {
  replyList([quiz()]);
  render(<CourseQuizzes workspace={workspace('student', 'archived')} />);
  const article = await screen.findByRole('article', { name: '測驗：說明研究方法' });
  expect(within(article).getByText('課程已封存')).toBeTruthy();
  expect(within(article).queryByText('開放作答')).toBeNull();
  expect(screen.getByRole('button', { name: '待作答 0' })).toBeTruthy();
});

it('lets students open reference links from quiz prompts and feedback', async () => {
  replyList([
    quiz({
      prompt: '參考資料：https://example.edu/readings\n回答問題。',
      myResponse: answer({
        teacherFeedback: '請參考 https://example.edu/feedback。',
        reviewedAt: timestamp,
      }),
    }),
  ]);
  render(<CourseQuizzes workspace={workspace()} />);
  const article = await screen.findByRole('article', { name: '測驗：說明研究方法' });
  expect(
    within(article).getByRole('link', { name: 'https://example.edu/readings（另開分頁）' }).getAttribute('rel'),
  ).toBe('noopener noreferrer');
  expect(
    within(article)
      .getByRole('link', { name: 'https://example.edu/feedback（另開分頁）' })
      .getAttribute('href'),
  ).toBe('https://example.edu/feedback');
});

it.each([false, true])('saves quiz feedback and advances only after authoritative text matches (reduced motion: %s)', async (reduced) => {
  session(teacherId);
  const peer = answer({
    platformAccountId: otherId,
    displayName: '陳同學',
    answer: '第二份作答',
    submittedAt: '2026-10-08T07:00:00.000Z',
  });
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 2 })] })
    .mockResolvedValueOnce({ responses: [answer(), peer] })
    .mockResolvedValueOnce(
      answer({ teacherFeedback: '給林同學的回饋', reviewedAt: '2026-10-08T09:00:00.000Z' }),
    );
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看作答' }));
  const firstRow = await waitFor(() => {
    const node = document.getElementById(quizReceiptDomId(workspaceId, quizId, studentId));
    expect(node).toBeTruthy();
    return node!;
  });
  const peerRow = document.getElementById(quizReceiptDomId(workspaceId, quizId, otherId))!;
  const scroll = vi.fn();
  peerRow.scrollIntoView = scroll;
  document.documentElement.dataset.reducedMotion = String(reduced);
  fireEvent.click(within(firstRow).getByText('填寫回饋'));
  const first = within(firstRow).getByLabelText('給 林同學 的回饋');
  fireEvent.change(first, { target: { value: '給林同學的回饋' } });
  fireEvent.click(within(firstRow).getByRole('button', { name: '儲存回饋並查看下一份' }));
  await screen.findByText('回饋已儲存。已移到 陳同學 的作答。');
  expect(screen.getByText(/目前批改這一份/)).toBeTruthy();
  await waitFor(() =>
    expect(scroll).toHaveBeenLastCalledWith({
      block: 'nearest',
      behavior: reduced ? 'instant' : 'smooth',
    }),
  );
  expect(document.activeElement).toBe(within(peerRow).getByLabelText('給 陳同學 的回饋'));
});

it('keeps the quiz receipt visible and does not advance when replay returns different feedback', async () => {
  session(teacherId);
  const peer = answer({
    platformAccountId: otherId,
    displayName: '陳同學',
    answer: '第二份作答',
    submittedAt: '2026-10-08T07:00:00.000Z',
  });
  mocks.request
    .mockResolvedValueOnce({ quizzes: [quiz({ responseCount: 2 })] })
    .mockResolvedValueOnce({ responses: [answer(), peer] })
    .mockRejectedValueOnce(new TypeError('lost response'))
    .mockResolvedValueOnce(
      answer({
        teacherFeedback: '另一位老師已補充新的回饋',
        reviewedAt: '2026-10-08T10:00:00.000Z',
      }),
    );
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看作答' }));
  const firstRow = await waitFor(() => {
    const node = document.getElementById(quizReceiptDomId(workspaceId, quizId, studentId));
    expect(node).toBeTruthy();
    return node!;
  });
  fireEvent.click(within(firstRow).getByText('填寫回饋'));
  const editor = within(firstRow).getByLabelText('給 林同學 的回饋') as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: '原本送出的回饋' } });
  fireEvent.click(within(firstRow).getByRole('button', { name: '儲存回饋並查看下一份' }));
  await within(firstRow).findByRole('button', { name: '確認送出結果' });
  fireEvent.click(within(firstRow).getByRole('button', { name: '確認送出結果' }));
  expect(
    await within(firstRow).findByText('這份回饋已有新的內容，上方顯示目前儲存的版本。'),
  ).toBeTruthy();
  expect(screen.queryByText(/已移到 陳同學/)).toBeNull();
  expect(editor.value).toBe('另一位老師已補充新的回饋');
  expect(within(firstRow).getByText(/目前批改這一份/)).toBeTruthy();
});
it('scopes quiz save-and-next reveal to the activity that submitted feedback', async () => {
  session(teacherId);
  const peer = answer({
    platformAccountId: otherId,
    displayName: '陳同學',
    answer: '第二份作答',
    submittedAt: '2026-10-08T07:00:00.000Z',
  });
  const secondQuiz = quiz({
    id: quizId2,
    title: '另一份測驗',
    responseCount: 2,
  });
  mocks.request.mockImplementation(async (path, _context, input) => {
    if (path === listPath && !input) return { quizzes: [quiz({ responseCount: 2 }), secondQuiz] };
    if (path.endsWith(`/quizzes/${quizId}/responses`) && !input) {
      return { responses: [answer(), peer] };
    }
    if (path.endsWith(`/quizzes/${quizId2}/responses`) && !input) {
      return {
        responses: [answer({ quizId: quizId2 }), { ...peer, quizId: quizId2 }],
      };
    }
    if (path.endsWith('/feedback') && String(path).includes(quizId2)) {
      return answer({
        quizId: quizId2,
        teacherFeedback: '給林同學的回饋',
        reviewedAt: '2026-10-08T09:00:00.000Z',
      });
    }
    throw new Error(`Unexpected ${path}`);
  });
  render(<CourseQuizzes workspace={workspace('owner-teacher')} />);
  const openButtons = await screen.findAllByRole('button', { name: '查看作答' });
  for (const button of openButtons) fireEvent.click(button);
  await waitFor(() =>
    expect(document.getElementById(quizReceiptDomId(workspaceId, quizId2, studentId))).toBeTruthy(),
  );
  const firstPeer = document.getElementById(quizReceiptDomId(workspaceId, quizId, otherId))!;
  const secondPeer = document.getElementById(quizReceiptDomId(workspaceId, quizId2, otherId))!;
  const firstScroll = vi.fn();
  const secondScroll = vi.fn();
  firstPeer.scrollIntoView = firstScroll;
  secondPeer.scrollIntoView = secondScroll;
  const secondLin = document.getElementById(quizReceiptDomId(workspaceId, quizId2, studentId))!;
  const editor = within(secondLin).getByLabelText('給 林同學 的回饋');
  fireEvent.click(within(secondLin).getByText('填寫回饋'));
  fireEvent.change(editor, { target: { value: '給林同學的回饋' } });
  fireEvent.click(within(secondLin).getByRole('button', { name: '儲存回饋並查看下一份' }));
  await screen.findByText('回饋已儲存。已移到 陳同學 的作答。');
  await waitFor(() => expect(secondScroll).toHaveBeenCalled());
  expect(firstScroll).not.toHaveBeenCalled();
});
