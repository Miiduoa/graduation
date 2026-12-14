import React from 'react';
import { AccessibilityInfo, Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { BlockedUsersScreen } from '../screens/BlockedUsersScreen';
import { hasBlockedUser, listBlockedUsers, unblockUser } from '../services/friends';
import { fetchSchoolDirectoryProfileMap } from '../services/memberDirectory';

let mockAuth: { user: { uid: string } | null; loading: boolean };
let mockDemoMode = false;
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => mockDemoMode }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/friends', () => ({
  listBlockedUsers: jest.fn(),
  unblockUser: jest.fn(),
  hasBlockedUser: jest.fn(),
}));
jest.mock('../services/memberDirectory', () => ({ fetchSchoolDirectoryProfileMap: jest.fn() }));

const list = jest.mocked(listBlockedUsers);
const unblock = jest.mocked(unblockUser);
const recheck = jest.mocked(hasBlockedUser);
const profiles = jest.mocked(fetchSchoolDirectoryProfileMap);
const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
const navigation = { goBack: jest.fn() };

const day = (date: string) => new Date(`${date}T12:00:00`).getTime();
const lin = { blockedUid: 'uid-lin-0000000001', schoolId: 'pu', blockedAtMs: day('2026-12-01') };
const chen = { blockedUid: 'uid-chen-000000002', schoolId: 'pu', blockedAtMs: day('2026-11-20') };
const directory: Record<
  string,
  { uid: string; displayName: string; roleLabel?: string; department?: string }
> = {
  [lin.blockedUid]: {
    uid: lin.blockedUid,
    displayName: '小林',
    roleLabel: '學生',
    department: '資訊工程學系',
  },
  [chen.blockedUid]: { uid: chen.blockedUid, displayName: '小陳' },
};

async function show() {
  const view = render(<BlockedUsersScreen navigation={navigation} />);
  await act(async () => {});
  return view;
}

/** 開啟某人的移除確認，再按下頁面上的按鈕。 */
async function pressText(view: ReturnType<typeof render>, name: string) {
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name }));
  });
}

async function removeFrom(view: ReturnType<typeof render>, label: string) {
  await pressText(view, `移除對「${label}」的封鎖`);
  await pressText(view, `確認移除對「${label}」的封鎖`);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  mockAuth = { user: { uid: 'alice' }, loading: false };
  mockDemoMode = false;
  list.mockReset().mockResolvedValue([lin, chen]);
  unblock.mockReset().mockResolvedValue(undefined);
  recheck.mockReset().mockResolvedValue(true);
  profiles
    .mockReset()
    .mockImplementation(async (_schoolId, uids) =>
      Object.fromEntries(uids.filter((uid) => directory[uid]).map((uid) => [uid, directory[uid]])),
    );
});

test('lists the people I blocked with who they are and when, each opening its own removal', async () => {
  const view = await show();
  expect(list).toHaveBeenCalledWith('alice');
  expect(profiles).toHaveBeenCalledWith('pu', [lin.blockedUid, chen.blockedUid]);
  expect(view.getByText('小林')).toBeTruthy();
  expect(view.getByText('學生 · 資訊工程學系 · 封鎖日期：2026/12/1')).toBeTruthy();
  expect(view.getByText('小陳')).toBeTruthy();
  // 區塊說明已移除（DEVELOPMENT.md：不放 section blurb）
  expect(view.queryByText('被你封鎖的人不能再送好友邀請給你。')).toBeNull();
  expect(view.getByRole('button', { name: '移除對「小林」的封鎖' })).toBeTruthy();
  expect(view.getByRole('button', { name: '移除對「小陳」的封鎖' })).toBeTruthy();
  expect(view.queryByText(/uid-/)).toBeNull();
});

test('an empty list says nobody is blocked, without a hint line', async () => {
  list.mockResolvedValue([]);
  const view = await show();
  expect(view.getByText('你沒有封鎖任何人')).toBeTruthy();
  expect(view.queryByText('收到好友邀請時，可以選擇封鎖對方。')).toBeNull();
  expect(profiles).not.toHaveBeenCalled();
});

test('removing asks on the page first, then shows the update only after the server answers', async () => {
  const view = await show();
  await pressText(view, '移除對「小林」的封鎖');
  expect(view.getByText('移除封鎖？')).toBeTruthy();
  expect(view.getByText('對方可以再送好友邀請給你')).toBeTruthy();
  expect(unblock).not.toHaveBeenCalled();

  await pressText(view, '確認移除對「小林」的封鎖');
  expect(unblock).toHaveBeenCalledTimes(1);
  expect(unblock).toHaveBeenCalledWith('alice', lin.blockedUid);
  expect(view.getByTestId('blocked-users-done')).toBeTruthy();
  expect(view.getByText('封鎖名單已更新')).toBeTruthy();
  expect(alertSpy).not.toHaveBeenCalled();

  await pressText(view, '返回封鎖名單');
  expect(view.queryByText('小林')).toBeNull();
  expect(view.getByText('小陳')).toBeTruthy();
});

test('removing the last person leaves the empty message', async () => {
  list.mockResolvedValue([lin]);
  const view = await show();
  await removeFrom(view, '小林');
  await pressText(view, '返回封鎖名單');
  expect(view.getByText('你沒有封鎖任何人')).toBeTruthy();
});

test('cancelling keeps the person on the list', async () => {
  const view = await show();
  await pressText(view, '移除對「小林」的封鎖');
  await pressText(view, '取消');
  expect(unblock).not.toHaveBeenCalled();
  expect(view.getByText('小林')).toBeTruthy();
});

test.each([
  ['the block is still there', async () => true],
  ['the server cannot be asked again', async () => Promise.reject(new Error('offline'))],
])(
  'a removal that fails while %s is reported and the person stays listed',
  async (_case, again) => {
    unblock.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      }),
    );
    recheck.mockImplementationOnce(again);
    const view = await show();
    await removeFrom(view, '小林');

    expect(recheck).toHaveBeenCalledWith('alice', lin.blockedUid);
    expect(view.getByTestId('blocked-users-failed')).toBeTruthy();
    expect(view.getByText('移除封鎖失敗')).toBeTruthy();
    expect(view.getByText('這次沒有移除成功，請確認網路後再試一次。')).toBeTruthy();
    expect(view.queryByText('封鎖名單已更新')).toBeNull();
    expect(view.queryByText(/permission|insufficient|offline/i)).toBeNull();

    await pressText(view, '返回封鎖名單');
    expect(view.getByText('小林')).toBeTruthy();
  },
);

test('retrying a failed removal from the failure panel can succeed', async () => {
  unblock.mockRejectedValueOnce(new Error('offline'));
  const view = await show();
  await removeFrom(view, '小林');
  expect(view.getByText('移除封鎖失敗')).toBeTruthy();
  await pressText(view, '重新確認移除');
  expect(unblock).toHaveBeenCalledTimes(2);
  expect(view.getByText('封鎖名單已更新')).toBeTruthy();
});

test('a block already removed on another device counts as removed', async () => {
  unblock.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  recheck.mockResolvedValueOnce(false);
  const view = await show();
  await removeFrom(view, '小林');
  expect(view.getByText('封鎖名單已更新')).toBeTruthy();
  await pressText(view, '返回封鎖名單');
  expect(view.queryByText('小林')).toBeNull();
});

test('the confirm buttons stay disabled while a removal is still running', async () => {
  let finish!: () => void;
  unblock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const view = await show();
  await pressText(view, '移除對「小林」的封鎖');
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '確認移除對「小林」的封鎖' }));
  });
  expect(view.queryByText('封鎖名單已更新')).toBeNull();
  expect(view.getByRole('button', { name: '取消' }).props.accessibilityState.disabled).toBe(true);
  await act(async () => {
    finish();
  });
  expect(view.getByText('封鎖名單已更新')).toBeTruthy();
});

test('a failed load says so, never claims the list is empty, and can be retried', async () => {
  list.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  const view = await show();
  expect(view.getByText('無法讀取封鎖名單')).toBeTruthy();
  expect(view.queryByText('你沒有封鎖任何人')).toBeNull();
  expect(view.queryByText(/offline|unavailable/)).toBeNull();
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '重新載入' }));
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(view.getByText('小林')).toBeTruthy();
});

test('someone whose name cannot be found is still listed and removable, without showing an account ID', async () => {
  const gone = { blockedUid: 'uid-gone-000000003', schoolId: 'pu', blockedAtMs: day('2026-10-05') };
  list.mockResolvedValue([gone]);
  // 通訊錄查不到人時，名字欄會是帳號編號的前 8 碼
  profiles.mockResolvedValue({
    [gone.blockedUid]: { uid: gone.blockedUid, displayName: 'uid-gone' },
  });
  const view = await show();
  expect(view.getByText('無法顯示名稱的帳號')).toBeTruthy();
  expect(view.getByText('封鎖日期：2026/10/5')).toBeTruthy();
  expect(view.queryByText(/uid-gone/)).toBeNull();
  await removeFrom(view, '無法顯示名稱的帳號');
  expect(unblock).toHaveBeenCalledWith('alice', gone.blockedUid);
});

test('a failed name lookup does not hide the list', async () => {
  profiles.mockRejectedValue(new Error('offline'));
  const view = await show();
  expect(view.getAllByText('無法顯示名稱的帳號')).toHaveLength(2);
  expect(view.queryByText('無法讀取封鎖名單')).toBeNull();
});

test('names are looked up in the school each block was made in', async () => {
  const other = {
    blockedUid: 'uid-wang-000000004',
    schoolId: 'nthu',
    blockedAtMs: day('2026-09-01'),
  };
  list.mockResolvedValue([lin, other]);
  await show();
  expect(profiles).toHaveBeenCalledWith('pu', [lin.blockedUid]);
  expect(profiles).toHaveBeenCalledWith('nthu', [other.blockedUid]);
});

test.each([
  ['signed out', () => (mockAuth = { user: null, loading: false }), '登入後才能查看封鎖名單'],
  [
    'still confirming sign-in',
    () => (mockAuth = { user: { uid: 'alice' }, loading: true }),
    '正在確認登入狀態…',
  ],
  ['in demo mode', () => (mockDemoMode = true), '示範模式沒有封鎖名單'],
])('reads nothing while %s', async (_case, arrange, message) => {
  arrange();
  const view = await show();
  expect(list).not.toHaveBeenCalled();
  expect(view.getByText(message)).toBeTruthy();
});

test('switching account drops the previous account’s list and loads the new one', async () => {
  const view = await show();
  expect(view.getByText('小林')).toBeTruthy();
  list.mockResolvedValueOnce([]);
  mockAuth = { user: { uid: 'bob' }, loading: false };
  view.rerender(<BlockedUsersScreen navigation={navigation} />);
  expect(view.queryByText('小林')).toBeNull();
  await act(async () => {});
  expect(list).toHaveBeenLastCalledWith('bob');
  expect(view.getByText('你沒有封鎖任何人')).toBeTruthy();
});
