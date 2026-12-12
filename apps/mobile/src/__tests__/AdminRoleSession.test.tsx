import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { getDocs } from 'firebase/firestore';
import { updateSchoolMemberRole } from '../services/admin';
import { AdminDashboardScreen } from '../screens/AdminDashboardScreen';

const mockDb = {};
let mockSchoolId = 'school-a';
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'admin', email: 'admin@example.test' }, isAdmin: true, isEditor: false }),
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: mockSchoolId, name: '測試大學', code: 'LOCAL' } }),
}));
jest.mock('../firebase', () => ({ getDb: () => mockDb, getFunctionsInstance: () => ({}) }));
jest.mock('firebase/firestore', () => ({
  collection: (_: unknown, ...parts: string[]) => parts.join('/'),
  query: (path: string) => path,
  documentId: () => '__name__',
  startAfter: jest.fn(),
  orderBy: jest.fn(),
  limit: jest.fn(),
  getDocs: jest.fn(),
}));
jest.mock('../services/release', () => ({ isDevelopmentDemoSession: () => false }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn().mockResolvedValue([{ uid: 'member', displayName: '陳怡君' }]),
}));
jest.mock('../services/admin', () => ({ updateSchoolMemberRole: jest.fn() }));
jest.mock('../components/HeaderAvatarButton', () => ({ HeaderAvatarButton: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSchoolId = 'school-a';
  (getDocs as jest.Mock).mockImplementation(async (path: string) => ({
    docs: path.endsWith('/members') ? [{ id: 'member', data: () => ({ role: 'member' }) }] : [],
  }));
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

async function openMemberConfirmation(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByRole('tab', { name: '成員' }));
  await view.findByText('陳怡君');
  fireEvent.press(view.getByRole('button', { name: '設為管理員' }));
  const call = (Alert.alert as jest.Mock).mock.calls.find(([title]) => title === '確認變更權限');
  expect(call).toBeTruthy();
  expect(call[1]).toContain('陳怡君');
  return call[2].find((button: { text: string }) => button.text === '確認變更').onPress as () => void;
}

test('a role confirmation cannot dispatch after its admin screen unmounts', async () => {
  const view = render(<AdminDashboardScreen />);
  const confirm = await openMemberConfirmation(view);
  view.unmount();
  await act(async () => confirm());
  expect(updateSchoolMemberRole).not.toHaveBeenCalled();
});

test('returning to a school does not revive a confirmation from its previous session', async () => {
  const view = render(<AdminDashboardScreen />);
  const confirm = await openMemberConfirmation(view);
  mockSchoolId = 'school-b';
  view.rerender(<AdminDashboardScreen />);
  await waitFor(() => expect(getDocs).toHaveBeenCalledWith('schools/school-b/members'));
  mockSchoolId = 'school-a';
  view.rerender(<AdminDashboardScreen />);
  await view.findByText('陳怡君');
  await act(async () => confirm());
  expect(updateSchoolMemberRole).not.toHaveBeenCalled();
});

test('a pending role change from a previous school cannot disable the new school controls', async () => {
  (updateSchoolMemberRole as jest.Mock).mockReturnValue(new Promise(() => undefined));
  const view = render(<AdminDashboardScreen />);
  const confirm = await openMemberConfirmation(view);
  await act(async () => confirm());
  expect(updateSchoolMemberRole).toHaveBeenCalledWith({ schoolId: 'school-a', targetUid: 'member', role: 'admin' });
  mockSchoolId = 'school-b';
  view.rerender(<AdminDashboardScreen />);
  await view.findByText('陳怡君');
  expect(view.getByRole('button', { name: '設為管理員' }).props.accessibilityState.disabled).toBe(false);
});

test('a role change shows its receipt only for success: true, and unconfirmed otherwise', async () => {
  (updateSchoolMemberRole as jest.Mock)
    .mockResolvedValueOnce({ success: false })
    .mockResolvedValueOnce({ success: true });
  const view = render(<AdminDashboardScreen />);
  let confirm = await openMemberConfirmation(view);
  await act(async () => confirm());
  expect(view.getByText('會員權限尚未確認更新')).toBeTruthy();
  expect(view.queryByText('會員權限已更新')).toBeNull();
  fireEvent.press(view.getByText('清除錯誤提示'));
  (Alert.alert as jest.Mock).mockClear();
  confirm = await openMemberConfirmation(view);
  await act(async () => confirm());
  expect(view.getByText('會員權限已更新')).toBeTruthy();
  expect(Alert.alert).not.toHaveBeenCalledWith('成功', expect.anything());
  fireEvent.press(view.getByText('返回會員名單'));
  expect(view.queryByText('會員權限已更新')).toBeNull();
});

test('a member removed from the school is reported without claiming the role changed', async () => {
  (updateSchoolMemberRole as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('找不到成員'), { code: 'functions/not-found' }),
  );
  const view = render(<AdminDashboardScreen />);
  const confirm = await openMemberConfirmation(view);
  await act(async () => confirm());
  expect(view.getByText('會員已不在本校名單')).toBeTruthy();
  expect(view.getByText('重新讀取會員名單')).toBeTruthy();
});

test('a server refusal is shown as denied, not as an unconfirmed write', async () => {
  (updateSchoolMemberRole as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('只有學校管理員可以調整成員權限。'), { code: 'functions/permission-denied' }),
  );
  const view = render(<AdminDashboardScreen />);
  const confirm = await openMemberConfirmation(view);
  await act(async () => confirm());
  expect(view.getByText('目前帳號無法變更會員權限')).toBeTruthy();
  expect(view.getByText('只有學校管理員可以調整成員權限。')).toBeTruthy();
  expect(view.queryByText('會員權限尚未確認更新')).toBeNull();
  expect(view.queryByText('會員權限已更新')).toBeNull();
});

test('searching loaded members with no match offers to clear the search', async () => {
  const view = render(<AdminDashboardScreen />);
  fireEvent.press(view.getByRole('tab', { name: '成員' }));
  await view.findByText('陳怡君');
  fireEvent.changeText(view.getByPlaceholderText('搜尋目前已載入的姓名、系所、UID 或角色'), '不存在');
  expect(view.getByText('已載入會員中找不到結果')).toBeTruthy();
  fireEvent.press(view.getByText('清除搜尋'));
  expect(view.getByText('陳怡君')).toBeTruthy();
});
