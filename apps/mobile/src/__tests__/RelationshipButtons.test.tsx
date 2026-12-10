import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockBlockUser = jest.fn();
const mockGetFriendshipBetween = jest.fn();
const mockHasBlockedUser = jest.fn();
const mockUnblockUser = jest.fn();
let mockDemoMode = false;

jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../firebase', () => ({ getDb: () => 'db', isFirebaseMockMode: () => mockDemoMode }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/friends', () => ({
  sendFriendRequest: jest.fn(),
  acceptFriendRequest: jest.fn(),
  removeFriendship: jest.fn(),
  declineFriendRequest: jest.fn(),
  friendshipDeclinedAtMs: () => 0,
  getFriendshipBetween: (...args: unknown[]) => mockGetFriendshipBetween(...args),
  blockUser: (...args: unknown[]) => mockBlockUser(...args),
  unblockUser: (...args: unknown[]) => mockUnblockUser(...args),
  hasBlockedUser: (...args: unknown[]) => mockHasBlockedUser(...args),
}));

import { RelationshipButtons } from '../components/RelationshipButtons';
import type { Friendship } from '../services/friends';

type AlertButton = { text?: string; style?: string; onPress?: () => unknown };

const incoming = {
  id: 'req_pu_bob_alice',
  schoolId: 'pu',
  fromUid: 'bob',
  toUid: 'alice',
  status: 'pending',
} as unknown as Friendship;

let alertSpy: jest.SpyInstance;
const onFriendshipChange = jest.fn();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderIncomingRequest() {
  return render(
    <RelationshipButtons
      profileUid="bob"
      myUid="alice"
      friendship={incoming}
      loadingRel={false}
      navigation={{ navigate: jest.fn() }}
      onFriendshipChange={onFriendshipChange}
    />,
  );
}

const buttons = (profileUid = 'bob', friendship: Friendship | null = null) => (
  <RelationshipButtons
    profileUid={profileUid}
    myUid="alice"
    friendship={friendship}
    loadingRel={false}
    navigation={{ navigate: jest.fn() }}
    onFriendshipChange={onFriendshipChange}
  />
);

async function show(profileUid = 'bob', friendship: Friendship | null = null) {
  const view = render(buttons(profileUid, friendship));
  await act(async () => {});
  return view;
}

/** 按下「封鎖」後跳出的確認視窗：[標題, 說明, 按鈕]。 */
async function openBlockConfirmation() {
  const view = renderIncomingRequest();
  await act(async () => {});
  fireEvent.press(view.getByText('封鎖'));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const [title, message, buttons] = alertSpy.mock.calls[0] as [string, string, AlertButton[]];
  return { title, message, buttons, view };
}

/** 按下確認視窗裡的某個按鈕（最後一次跳出的視窗）。 */
async function answer(text: string) {
  const options = (alertSpy.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  const option = options.find((item) => item.text === text);
  if (!option) throw new Error(`視窗裡沒有「${text}」`);
  await act(async () => {
    await option.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDemoMode = false;
  mockBlockUser.mockReset().mockResolvedValue(undefined);
  mockGetFriendshipBetween.mockReset().mockResolvedValue(null);
  mockHasBlockedUser.mockReset().mockResolvedValue(false);
  mockUnblockUser.mockReset().mockResolvedValue(undefined);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
});

describe('封鎖送出好友邀請的人', () => {
  test('確認視窗寫出封鎖後的實際效果：不能再送好友邀請、不能開始新的私訊，已經有的對話不受影響', async () => {
    const { title, message, buttons } = await openBlockConfirmation();
    expect(title).toBe('封鎖對方');
    expect(message).toBe(
      '封鎖後，對方不能再送好友邀請給你，也不能和你開始新的私訊。已經有的私訊對話不受影響。',
    );
    expect(buttons.map((button) => button.text)).toEqual(['取消', '封鎖']);
    expect(mockBlockUser).not.toHaveBeenCalled();
  });

  test('按下確認才封鎖，之後依最新的關係更新畫面', async () => {
    const { buttons } = await openBlockConfirmation();
    await act(async () => {
      await buttons[1].onPress?.();
    });
    expect(mockBlockUser).toHaveBeenCalledTimes(1);
    expect(mockBlockUser).toHaveBeenCalledWith('pu', 'alice', 'bob', 'req_pu_bob_alice');
    expect(mockGetFriendshipBetween).toHaveBeenCalledWith('pu', 'alice', 'bob');
    expect(onFriendshipChange).toHaveBeenCalledWith('bob', null);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  test('取消就不封鎖', async () => {
    const { buttons } = await openBlockConfirmation();
    expect(buttons[0]).toEqual({ text: '取消', style: 'cancel' });
    expect(mockBlockUser).not.toHaveBeenCalled();
    expect(onFriendshipChange).not.toHaveBeenCalled();
  });

  test('封鎖失敗時說明失敗，不更新成已封鎖的畫面', async () => {
    mockBlockUser.mockRejectedValue(new Error('網路連線中斷'));
    const { buttons } = await openBlockConfirmation();
    await act(async () => {
      await buttons[1].onPress?.();
    });
    expect(alertSpy).toHaveBeenCalledTimes(2);
    expect(alertSpy.mock.calls[1][0]).toBe('封鎖失敗');
    expect(alertSpy.mock.calls[1][1]).toBe('網路連線中斷');
    expect(mockGetFriendshipBetween).not.toHaveBeenCalled();
    expect(onFriendshipChange).not.toHaveBeenCalled();
  });
});

test('tells me I blocked this person and offers only to remove the block', async () => {
  mockHasBlockedUser.mockResolvedValue(true);
  const view = await show();
  expect(mockHasBlockedUser).toHaveBeenCalledWith('alice', 'bob');
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.getByRole('button', { name: '移除封鎖' })).toHaveStyle({ minHeight: 44 });
  expect(view.queryByText('加好友')).toBeNull();
  expect(view.queryByText('私訊')).toBeNull();
});

test('someone I have not blocked keeps the usual actions and no block notice', async () => {
  const view = await show();
  expect(view.getByText('加好友')).toBeTruthy();
  expect(view.getByText('私訊')).toBeTruthy();
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.queryByText('無法確認你是否已封鎖此對象')).toBeNull();
});

test('removing a block asks first, then returns the usual actions without a success alert', async () => {
  mockHasBlockedUser.mockResolvedValue(true);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  expect(alertSpy).toHaveBeenCalledWith(
    '移除封鎖',
    '移除後，對方可以再送好友邀請給你。',
    expect.any(Array),
  );
  expect(mockUnblockUser).not.toHaveBeenCalled();

  await answer('移除封鎖');
  expect(mockUnblockUser).toHaveBeenCalledTimes(1);
  expect(mockUnblockUser).toHaveBeenCalledWith('alice', 'bob');
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.getByText('加好友')).toBeTruthy();
  expect(alertSpy).toHaveBeenCalledTimes(1);
});

test('cancelling the confirmation keeps the block', async () => {
  mockHasBlockedUser.mockResolvedValue(true);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  await answer('取消');
  expect(mockUnblockUser).not.toHaveBeenCalled();
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
});

test.each([
  ['the block is still there', async () => true],
  ['the server cannot be asked again', async () => Promise.reject(new Error('offline'))],
])('a removal that fails while %s is reported and stays blocked', async (_case, recheck) => {
  mockHasBlockedUser.mockResolvedValueOnce(true).mockImplementationOnce(recheck);
  mockUnblockUser.mockRejectedValueOnce(
    Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
  );
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  await answer('移除封鎖');

  expect(alertSpy).toHaveBeenLastCalledWith(
    '移除封鎖失敗',
    '這次沒有移除成功，請確認網路後再試一次。',
  );
  expect(JSON.stringify(alertSpy.mock.calls)).not.toMatch(/permission|insufficient|offline/i);
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.getByRole('button', { name: '移除封鎖' }).props.accessibilityState.disabled).toBe(
    false,
  );
  expect(view.queryByText('加好友')).toBeNull();
});

test('a block already removed on another device is not reported as a failure', async () => {
  mockHasBlockedUser.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  mockUnblockUser.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  await answer('移除封鎖');

  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.getByText('加好友')).toBeTruthy();
});

test('says so when the block cannot be checked, and checks again on request', async () => {
  mockHasBlockedUser.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  const view = await show();
  expect(view.getByText('無法確認你是否已封鎖此對象')).toBeTruthy();
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.queryByText(/offline|unavailable/)).toBeNull();
  const retry = view.getByRole('button', { name: '重新確認' });
  expect(retry).toHaveStyle({ minHeight: 44 });

  mockHasBlockedUser.mockResolvedValueOnce(true);
  await act(async () => {
    fireEvent.press(retry);
  });
  expect(mockHasBlockedUser).toHaveBeenCalledTimes(2);
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.queryByText('無法確認你是否已封鎖此對象')).toBeNull();
});

test('blocking an incoming invitation shows the block right away', async () => {
  const view = await show('bob', incoming);
  fireEvent.press(view.getByText('封鎖'));
  await answer('封鎖');
  expect(mockBlockUser).toHaveBeenCalledWith('pu', 'alice', 'bob', 'req_pu_bob_alice');
  expect(onFriendshipChange).toHaveBeenCalledWith('bob', null);
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.getByRole('button', { name: '移除封鎖' })).toBeTruthy();
  expect(view.queryByText('接受好友')).toBeNull();
});

test('a late answer about the previous person is not shown for the next one', async () => {
  const bob = deferred<boolean>();
  mockHasBlockedUser.mockReturnValueOnce(bob.promise).mockResolvedValueOnce(false);
  const view = render(buttons('bob'));
  view.rerender(buttons('carol'));
  await act(async () => {});
  expect(view.getByText('加好友')).toBeTruthy();
  await act(async () => {
    bob.resolve(true);
  });
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.getByText('加好友')).toBeTruthy();
});

test('demo mode never reads block records', async () => {
  mockDemoMode = true;
  const view = await show();
  expect(mockHasBlockedUser).not.toHaveBeenCalled();
  expect(view.getByText('模擬模式')).toBeTruthy();
});
