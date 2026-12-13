import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { CourseVerificationDesk } from './CourseVerificationDesk';
import { decideCourseVerificationForWeb, listCourseVerificationsForWeb } from './courseVerificationService';

vi.mock('./courseVerificationService', () => ({
  listCourseVerificationsForWeb: vi.fn(),
  decideCourseVerificationForWeb: vi.fn(),
}));

function course(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    description: null,
    createdBy: 'teacher-a-uid',
    createdAt: '2026-11-01T00:00:00.000Z',
    memberCount: 1,
    verification: { status: 'unverified', decidedBy: null, decidedAt: null, note: null, rejectionReason: null },
    ...overrides,
  } as never;
}

function callableError(code: string, reason?: string) {
  return Object.assign(new Error('internal'), { code: `functions/${code}`, details: reason ? { reason } : undefined });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listCourseVerificationsForWeb).mockResolvedValue({
    courses: [course('c1', '資料庫系統'), course('c2', '演算法導論', { memberCount: 30 })],
    truncated: false,
  });
  vi.mocked(decideCourseVerificationForWeb).mockResolvedValue({
    success: true,
    groupId: 'c1',
    status: 'verified_teacher',
    alreadyDecided: false,
    decidedAt: '2026-12-01T00:00:00.000Z',
  });
});

const renderDesk = () => render(<CourseVerificationDesk uid="admin" schoolId="pu" schoolName="靜宜大學" />);

test('核對與確認之後才送出，並只在伺服器回覆後顯示通過', async () => {
  renderDesk();
  fireEvent.click(await screen.findByText('資料庫系統'));
  expect(screen.getByRole('heading', { name: '核對課程認證' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '認證為老師課程' }));
  expect(decideCourseVerificationForWeb).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '確認認證' })));
  expect(decideCourseVerificationForWeb).toHaveBeenCalledWith('admin', {
    schoolId: 'pu',
    groupId: 'c1',
    decision: 'approve',
    expectedStatus: 'unverified',
    note: null,
  });
  expect(await screen.findByRole('heading', { name: '課程已通過認證' })).toBeTruthy();
});

test('已有其他成員的課程不能直接認證', async () => {
  renderDesk();
  expect(await screen.findByText('已有其他成員')).toBeTruthy();
  fireEvent.click(screen.getByText('演算法導論'));
  expect(screen.getByText('已有其他成員加入')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '認證為老師課程' })).toBeNull();
});

test('沒有收到回應時顯示待確認，不顯示成功', async () => {
  vi.mocked(decideCourseVerificationForWeb).mockRejectedValueOnce(callableError('unavailable'));
  renderDesk();
  fireEvent.click(await screen.findByText('資料庫系統'));
  fireEvent.click(screen.getByRole('button', { name: '認證為老師課程' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '確認認證' })));
  expect(await screen.findByText('認證結果待確認')).toBeTruthy();
  expect(screen.queryByText('課程已通過認證')).toBeNull();
});

test('伺服器擋下的原因各自顯示', async () => {
  vi.mocked(decideCourseVerificationForWeb).mockRejectedValueOnce(
    callableError('permission-denied', 'self-review-forbidden'),
  );
  renderDesk();
  fireEvent.click(await screen.findByText('資料庫系統'));
  fireEvent.click(screen.getByRole('button', { name: '認證為老師課程' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '確認認證' })));
  expect(await screen.findByText('無法認證自己建立的課程')).toBeTruthy();
});

test('權限不足與讀取失敗分開顯示', async () => {
  vi.mocked(listCourseVerificationsForWeb).mockRejectedValueOnce(
    callableError('permission-denied', 'not-school-admin'),
  );
  const first = renderDesk();
  expect(await screen.findByText('沒有課程認證權限')).toBeTruthy();
  first.unmount();
  vi.mocked(listCourseVerificationsForWeb).mockRejectedValueOnce(callableError('unavailable'));
  renderDesk();
  expect(await screen.findByText('無法讀取課程認證')).toBeTruthy();
  expect(screen.queryByText('沒有課程認證權限')).toBeNull();
});

test('批次認證逐筆列出未完成原因', async () => {
  vi.mocked(listCourseVerificationsForWeb).mockResolvedValue({
    courses: [course('c1', '資料庫系統'), course('c3', '資訊安全')],
    truncated: false,
  });
  vi.mocked(decideCourseVerificationForWeb).mockImplementation(async (_uid, input) => {
    if (input.groupId === 'c3') throw callableError('failed-precondition', 'course-owner-inactive');
    return { success: true, groupId: input.groupId, status: 'verified_teacher', alreadyDecided: false };
  });
  renderDesk();
  await screen.findByText('資料庫系統');
  fireEvent.click(screen.getByRole('button', { name: '批次認證' }));
  fireEvent.click(screen.getByLabelText(/資料庫系統/));
  fireEvent.click(screen.getByLabelText(/資訊安全/));
  fireEvent.click(screen.getByRole('button', { name: '核對 2 門課程' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '確認認證' })));
  await waitFor(() => expect(screen.getByRole('heading', { name: '部分課程尚未認證' })).toBeTruthy());
  expect(screen.getByText('建立者已不是本校有效成員或帳號已停用，無法認證。')).toBeTruthy();
});

test('清單被截斷時可打開已載入範圍，搜尋只涵蓋已載入課程', async () => {
  vi.mocked(listCourseVerificationsForWeb).mockResolvedValue({
    courses: [course('c1', '資料庫系統'), course('c3', '資訊安全')],
    truncated: true,
  });
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: '目前顯示 2 門課程' }));
  expect(screen.getByRole('heading', { name: '目前顯示 2 門課程' })).toBeTruthy();
  expect(screen.getByText('2 門')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('搜尋已載入課程'), { target: { value: '資訊' } });
  expect(screen.getByText('資訊安全')).toBeTruthy();
  expect(screen.queryByText('資料庫系統')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回清單' }));
  expect(screen.getByRole('heading', { name: '課程認證' })).toBeTruthy();
});
