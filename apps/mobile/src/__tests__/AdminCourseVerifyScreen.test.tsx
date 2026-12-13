import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { postNuniWebFn } from '../services/nuniWebFn';
import { AdminCourseVerifyScreen } from '../screens/AdminCourseVerifyScreen';
import {
  courseVerificationEntryAvailable,
  courseVerificationErrorMessage,
} from '../services/courseVerification';

let mockMockMode = false;
const mockDb = {};
const mockAuth = { user: { uid: 'admin-a', email: 'admin@example.test' }, isAdmin: true };
const mockCallables: Record<string, jest.Mock> = {
  listCourseVerifications: jest.fn(),
  decideCourseVerification: jest.fn(),
};

jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' } }),
}));
jest.mock('../firebase', () => ({
  getDb: () => mockDb,
  getAuthInstance: () => ({
    currentUser: { uid: 'admin-a', getIdToken: async () => 'token' },
  }),
  isFirebaseMockMode: () => mockMockMode,
}));
jest.mock('../services/nuniWebFn', () => ({
  postNuniWebFn: jest.fn((name: string, data: unknown) => mockCallables[name](data)),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn(async (_school: string, uids: string[]) =>
    uids.map((uid) => ({ uid, displayName: uid === 'teacher-a' ? '陳老師' : `名稱-${uid}` })),
  ),
}));

function course(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    description: null,
    createdBy: 'teacher-a',
    createdAt: '2026-11-01T00:00:00.000Z',
    memberCount: 1,
    verification: {
      status: 'unverified',
      decidedBy: null,
      decidedAt: null,
      note: null,
      rejectionReason: null,
    },
    ...overrides,
  };
}

function callableError(code: string, reason?: string) {
  return Object.assign(new Error('internal message that must not be shown'), {
    code: `functions/${code}`,
    details: reason ? { reason } : undefined,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockMockMode = false;
  mockAuth.isAdmin = true;
  mockCallables.listCourseVerifications.mockResolvedValue({
    courses: [course('course-1', '資料庫系統'), course('course-2', '作業系統')],
    truncated: false,
  });
  mockCallables.decideCourseVerification.mockResolvedValue({
    success: true,
    groupId: 'course-1',
    status: 'verified_teacher',
    alreadyDecided: false,
  });
});

afterEach(() => jest.restoreAllMocks());

test('the entry follows school admin membership, not the data mode', () => {
  expect(courseVerificationEntryAvailable({ isAdmin: true })).toBe(true);
  expect(courseVerificationEntryAvailable({ isAdmin: false })).toBe(false);
  expect(courseVerificationEntryAvailable({})).toBe(false);
});

test('each server reason has its own explanation and unknown failures do not leak internals', () => {
  const cases: Array<[string, string, RegExp]> = [
    ['permission-denied', 'not-school-admin', /只有本校的有效管理員/],
    ['not-found', 'course-not-found', /找不到這門課/],
    ['permission-denied', 'self-review-forbidden', /不能認證自己建立的課程/],
    ['aborted', 'verification-state-changed', /剛被其他管理員更新/],
    ['failed-precondition', 'course-already-verified', /已經通過認證/],
    ['failed-precondition', 'course-members-joined', /已有其他成員加入/],
    ['failed-precondition', 'course-owner-changed', /已不是這門課的擁有者/],
    ['failed-precondition', 'course-owner-inactive', /已不是本校的有效成員/],
    ['failed-precondition', 'account-deletion', /帳號正在刪除或已停用/],
  ];
  const messages = cases.map(([code, reason, pattern]) => {
    const message = courseVerificationErrorMessage(callableError(code, reason));
    expect(message).toMatch(pattern);
    return message;
  });
  expect(new Set(messages).size).toBe(cases.length);
  expect(courseVerificationErrorMessage(callableError('unauthenticated'))).toMatch(/重新登入/);
  expect(courseVerificationErrorMessage(callableError('unavailable'))).toMatch(/連不上伺服器/);
  expect(courseVerificationErrorMessage(callableError('not-found'))).toBe(
    '課程認證暫時無法處理，請稍後再試。',
  );
  expect(courseVerificationErrorMessage(callableError('not-found'))).not.toMatch(/找不到這門課/);
  const unknown = courseVerificationErrorMessage(callableError('internal'));
  expect(unknown).toBe('課程認證暫時無法處理，請稍後再試。');
  expect(unknown).not.toContain('internal message');
});

test('lists courses through the callable and approves with the status the admin saw', async () => {
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('資料庫系統');
  expect(postNuniWebFn).toHaveBeenCalledWith('listCourseVerifications', { schoolId: 'pu' }, 'admin-a');
  expect(mockCallables.listCourseVerifications).toHaveBeenCalledWith({ schoolId: 'pu' });
  expect(view.queryByText(/加入代碼/)).toBeNull();
  expect(view.queryByText(/admin@example\.test/)).toBeNull();
  expect(view.queryByText(/共 \d+ 個/)).toBeNull();

  fireEvent.press(view.getByText('資料庫系統'));
  expect(view.getByText('核對課程認證')).toBeTruthy();
  fireEvent.press(view.getByText('認證為老師課程'));
  expect(view.getByText('確認認證為老師課程')).toBeTruthy();
  // 確認之前不送出
  expect(mockCallables.decideCourseVerification).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認認證')));
  expect(mockCallables.decideCourseVerification).toHaveBeenCalledWith({
    schoolId: 'pu',
    groupId: 'course-1',
    decision: 'approve',
    expectedStatus: 'unverified',
    note: null,
  });
  expect(view.getByText('課程已通過認證')).toBeTruthy();
  await waitFor(() => expect(mockCallables.listCourseVerifications).toHaveBeenCalledTimes(2));
});

test('a refused approval shows the server reason as its own state and reloads', async () => {
  mockCallables.decideCourseVerification.mockRejectedValueOnce(
    callableError('failed-precondition', 'self-review-forbidden'),
  );
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByText('資料庫系統'));
  fireEvent.press(view.getByText('認證為老師課程'));
  await act(async () => fireEvent.press(view.getByText('確認認證')));
  expect(view.getByText('無法認證自己建立的課程')).toBeTruthy();
  expect(view.queryByText('課程已通過認證')).toBeNull();
  await waitFor(() => expect(mockCallables.listCourseVerifications).toHaveBeenCalledTimes(2));
});

test('a lost response is shown as awaiting confirmation, never as success', async () => {
  mockCallables.decideCourseVerification.mockRejectedValueOnce(callableError('unavailable'));
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByText('資料庫系統'));
  fireEvent.press(view.getByText('認證為老師課程'));
  await act(async () => fireEvent.press(view.getByText('確認認證')));
  expect(view.getByText('認證結果待確認')).toBeTruthy();
  expect(view.getByText('重新讀取目前認證')).toBeTruthy();
  expect(view.queryByText('課程已通過認證')).toBeNull();
});

test('rejecting goes through a reason form and a confirmation before writing', async () => {
  mockCallables.decideCourseVerification.mockResolvedValueOnce({
    success: true,
    groupId: 'course-1',
    status: 'rejected',
    alreadyDecided: false,
  });
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByText('資料庫系統'));
  fireEvent.press(view.getByText('拒絕認證'));
  fireEvent.changeText(view.getByTestId('course-verify-reject-reason'), '不是本學期課程');
  fireEvent.press(view.getByText('核對拒絕內容'));
  expect(view.getByText('確認拒絕課程認證')).toBeTruthy();
  expect(mockCallables.decideCourseVerification).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認拒絕')));
  expect(mockCallables.decideCourseVerification).toHaveBeenCalledWith({
    schoolId: 'pu',
    groupId: 'course-1',
    decision: 'reject',
    expectedStatus: 'unverified',
    reason: '不是本學期課程',
  });
  expect(view.getByText('已拒絕課程認證')).toBeTruthy();
});

test('a course with other members cannot be approved directly', async () => {
  mockCallables.listCourseVerifications.mockResolvedValue({
    courses: [course('course-3', '演算法導論', { memberCount: 30 })],
    truncated: false,
  });
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('演算法導論');
  expect(view.getByText('已有其他成員')).toBeTruthy();
  fireEvent.press(view.getByText('演算法導論'));
  expect(view.getByText('已有其他成員加入')).toBeTruthy();
  expect(view.queryByText('認證為老師課程')).toBeNull();
});

test('a non-admin result from the server is shown instead of an empty list', async () => {
  mockCallables.listCourseVerifications.mockRejectedValue(
    callableError('permission-denied', 'not-school-admin'),
  );
  const view = render(<AdminCourseVerifyScreen />);
  expect(await view.findByText('沒有課程認證權限')).toBeTruthy();
  expect(view.getByText(/只有本校的有效管理員可以處理課程認證/)).toBeTruthy();
  expect(view.queryByText('目前沒有課程')).toBeNull();
});

test('a failed read is distinct from the permission state', async () => {
  mockCallables.listCourseVerifications.mockRejectedValue(callableError('unavailable'));
  const view = render(<AdminCourseVerifyScreen />);
  expect(await view.findByText('無法讀取課程認證')).toBeTruthy();
  expect(view.queryByText('沒有課程認證權限')).toBeNull();
});

test('batch approval reports every course that was not approved', async () => {
  mockCallables.decideCourseVerification.mockImplementation(async ({ groupId }) => {
    if (groupId === 'course-2') throw callableError('permission-denied', 'self-review-forbidden');
    return { success: true, groupId, status: 'verified_teacher', alreadyDecided: false };
  });
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByText('批次認證'));
  fireEvent.press(view.getByTestId('course-verify-batch-course-1'));
  fireEvent.press(view.getByTestId('course-verify-batch-course-2'));
  fireEvent.press(view.getByText('核對 2 門課程'));
  expect(view.getByText('確認批次認證')).toBeTruthy();
  expect(mockCallables.decideCourseVerification).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認認證')));
  await view.findByText('部分課程尚未認證');
  expect(mockCallables.decideCourseVerification).toHaveBeenCalledTimes(2);
  expect(view.getAllByText('1 門')).toHaveLength(2);
  expect(view.getByTestId('course-verify-batch-failure-course-2')).toBeTruthy();
  expect(view.getByText(/不能認證自己建立的課程/)).toBeTruthy();
  expect(view.getByText('重新選擇未完成項目')).toBeTruthy();
});

test('demo data never calls the server and follows the same members rule', async () => {
  mockMockMode = true;
  const view = render(<AdminCourseVerifyScreen />);
  await view.findByText('演算法導論');
  expect(view.getAllByText('示範資料').length).toBeGreaterThan(0);
  fireEvent.press(view.getByText('演算法導論'));
  expect(view.getByText('已有其他成員加入')).toBeTruthy();
  fireEvent.press(view.getByText('返回清單'));
  fireEvent.press(view.getByText('資料庫系統'));
  fireEvent.press(view.getByText('認證為老師課程'));
  await act(async () => fireEvent.press(view.getByText('確認認證')));
  expect(view.getByText('課程已通過認證')).toBeTruthy();
  expect(mockCallables.listCourseVerifications).not.toHaveBeenCalled();
  expect(mockCallables.decideCourseVerification).not.toHaveBeenCalled();
});
