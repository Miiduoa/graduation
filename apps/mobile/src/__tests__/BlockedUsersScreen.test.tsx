import React from 'react';
import { Alert } from 'react-native';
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

/** 按下確認視窗裡的某個按鈕（最後一次跳出的視窗）。 */
async function answer(text: string) {
  const options = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const option = options.find((item) => item.text === text);
  if (!option) throw new Error(`視窗裡沒有「${text}」`);
  await act(async () => {
    await option.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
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

test('lists the people I blocked with who they are and when, each with its own remove button', async () => {
  const view = await show();
  expect(list).toHaveBeenCalledWith('alice');
  expect(profiles).toHaveBeenCalledWith('pu', [lin.blockedUid, chen.blockedUid]);
  expect(view.getByText('小林')).toBeTruthy();
  expect(view.getByText('學生 · 資訊工程學系')).toBeTruthy();
  expect(view.getByText('封鎖日期：2026/12/1')).toBeTruthy();
  expect(view.getByText('小陳')).toBeTruthy();
  expect(view.getByText('被你封鎖的人不能再送好友邀請給你。')).toBeTruthy();
  const removeLin = view.getByRole('button', { name: '移除對「小林」的封鎖' });
  expect(removeLin).toHaveStyle({ minHeight: 44 });
  expect(view.getByRole('button', { name: '移除對「小陳」的封鎖' })).toBeTruthy();
  expect(view.queryByText(/uid-/)).toBeNull();
});

test('an empty list says nobody is blocked', async () => {
  list.mockResolvedValue([]);
  const view = await show();
  expect(view.getByText('你沒有封鎖任何人')).toBeTruthy();
  expect(profiles).not.toHaveBeenCalled();
});

test('removing asks first, then drops only that person without a success alert', async () => {
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
  expect(alertSpy).toHaveBeenCalledWith(
    '移除封鎖',
    '移除後，對方可以再送好友邀請給你。',
    expect.any(Array),
  );
  expect(unblock).not.toHaveBeenCalled();

  await answer('移除封鎖');
  expect(unblock).toHaveBeenCalledTimes(1);
  expect(unblock).toHaveBeenCalledWith('alice', lin.blockedUid);
  expect(view.queryByText('小林')).toBeNull();
  expect(view.getByText('小陳')).toBeTruthy();
  expect(alertSpy).toHaveBeenCalledTimes(1);
});

test('removing the last person leaves the empty message', async () => {
  list.mockResolvedValue([lin]);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
  await answer('移除封鎖');
  expect(view.getByText('你沒有封鎖任何人')).toBeTruthy();
});

test('cancelling keeps the person on the list', async () => {
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
  await answer('取消');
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
    fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
    await answer('移除封鎖');

    expect(recheck).toHaveBeenCalledWith('alice', lin.blockedUid);
    expect(alertSpy).toHaveBeenLastCalledWith(
      '移除封鎖失敗',
      '這次沒有移除成功，請確認網路後再試一次。',
    );
    expect(JSON.stringify(alertSpy.mock.calls)).not.toMatch(/permission|insufficient|offline/i);
    expect(view.getByText('小林')).toBeTruthy();
    const retry = view.getByRole('button', { name: '移除對「小林」的封鎖' });
    expect(retry.props.accessibilityState.disabled).toBe(false);
  },
);

test('a block already removed on another device just leaves the list', async () => {
  unblock.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  recheck.mockResolvedValueOnce(false);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
  await answer('移除封鎖');
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(view.queryByText('小林')).toBeNull();
});

test('other people cannot be removed while one removal is still running', async () => {
  let finish!: () => void;
  unblock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除對「小林」的封鎖' }));
  const options = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  let pending!: Promise<void>;
  await act(async () => {
    pending = Promise.resolve(options.find((item) => item.text === '移除封鎖')?.onPress?.());
  });
  expect(
    view.getByRole('button', { name: '移除對「小陳」的封鎖' }).props.accessibilityState.disabled,
  ).toBe(true);
  await act(async () => {
    finish();
    await pending;
  });
  expect(
    view.getByRole('button', { name: '移除對「小陳」的封鎖' }).props.accessibilityState.disabled,
  ).toBe(false);
});

test('a failed load says so, never claims the list is empty, and can be retried', async () => {
  list.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  const view = await show();
  expect(view.getByText('無法讀取封鎖名單，請確認網路後再試一次。')).toBeTruthy();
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
  fireEvent.press(view.getByRole('button', { name: '移除對「無法顯示名稱的帳號」的封鎖' }));
  await answer('移除封鎖');
  expect(unblock).toHaveBeenCalledWith('alice', gone.blockedUid);
});

test('a failed name lookup does not hide the list', async () => {
  profiles.mockRejectedValue(new Error('offline'));
  const view = await show();
  expect(view.getAllByText('無法顯示名稱的帳號')).toHaveLength(2);
  expect(view.queryByText('無法讀取封鎖名單，請確認網路後再試一次。')).toBeNull();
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
