import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { RelationshipButtons } from '../components/RelationshipButtons';
import { blockUser, hasBlockedUser, unblockUser, type Friendship } from '../services/friends';

let mockDemoMode = false;
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => mockDemoMode }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/friends', () => ({
  sendFriendRequest: jest.fn(),
  acceptFriendRequest: jest.fn(),
  removeFriendship: jest.fn(),
  declineFriendRequest: jest.fn(),
  getFriendshipBetween: jest.fn(async () => null),
  blockUser: jest.fn(),
  unblockUser: jest.fn(),
  hasBlockedUser: jest.fn(),
  friendshipDeclinedAtMs: () => 0,
}));

const lookup = jest.mocked(hasBlockedUser);
const unblock = jest.mocked(unblockUser);
const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
const onFriendshipChange = jest.fn();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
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
  mockDemoMode = false;
  lookup.mockReset().mockResolvedValue(false);
  unblock.mockReset().mockResolvedValue(undefined);
  jest.mocked(blockUser).mockReset().mockResolvedValue(undefined);
});

test('tells me I blocked this person and offers only to remove the block', async () => {
  lookup.mockResolvedValue(true);
  const view = await show();
  expect(lookup).toHaveBeenCalledWith('alice', 'bob');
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
  lookup.mockResolvedValue(true);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  expect(alertSpy).toHaveBeenCalledWith(
    '移除封鎖',
    '移除後，對方可以再送好友邀請給你。',
    expect.any(Array),
  );
  expect(unblock).not.toHaveBeenCalled();

  await answer('移除封鎖');
  expect(unblock).toHaveBeenCalledTimes(1);
  expect(unblock).toHaveBeenCalledWith('alice', 'bob');
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.getByText('加好友')).toBeTruthy();
  expect(alertSpy).toHaveBeenCalledTimes(1);
});

test('cancelling the confirmation keeps the block', async () => {
  lookup.mockResolvedValue(true);
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  await answer('取消');
  expect(unblock).not.toHaveBeenCalled();
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
});

test.each([
  ['the block is still there', async () => true],
  ['the server cannot be asked again', async () => Promise.reject(new Error('offline'))],
])('a removal that fails while %s is reported and stays blocked', async (_case, recheck) => {
  lookup.mockResolvedValueOnce(true).mockImplementationOnce(recheck);
  unblock.mockRejectedValueOnce(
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
  lookup.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  unblock.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  const view = await show();
  fireEvent.press(view.getByRole('button', { name: '移除封鎖' }));
  await answer('移除封鎖');

  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.getByText('加好友')).toBeTruthy();
});

test('says so when the block cannot be checked, and checks again on request', async () => {
  lookup.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  const view = await show();
  expect(view.getByText('無法確認你是否已封鎖此對象')).toBeTruthy();
  expect(view.queryByText('你已封鎖此對象')).toBeNull();
  expect(view.queryByText(/offline|unavailable/)).toBeNull();
  const retry = view.getByRole('button', { name: '重新確認' });
  expect(retry).toHaveStyle({ minHeight: 44 });

  lookup.mockResolvedValueOnce(true);
  await act(async () => {
    fireEvent.press(retry);
  });
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.queryByText('無法確認你是否已封鎖此對象')).toBeNull();
});

test('blocking an incoming invitation shows the block right away', async () => {
  const invite: Friendship = {
    id: 'req_pu_bob_alice',
    schoolId: 'pu',
    fromUid: 'bob',
    toUid: 'alice',
    status: 'pending',
  };
  const view = await show('bob', invite);
  fireEvent.press(view.getByText('封鎖'));
  expect(alertSpy).toHaveBeenLastCalledWith(
    '封鎖對方',
    '封鎖後，對方不能再送好友邀請給你，也不能和你開始新的私訊。已經有的私訊對話不受影響。',
    expect.any(Array),
  );
  await answer('封鎖');
  expect(blockUser).toHaveBeenCalledWith('pu', 'alice', 'bob', 'req_pu_bob_alice');
  expect(onFriendshipChange).toHaveBeenCalledWith('bob', null);
  expect(view.getByText('你已封鎖此對象')).toBeTruthy();
  expect(view.getByRole('button', { name: '移除封鎖' })).toBeTruthy();
  expect(view.queryByText('接受好友')).toBeNull();
});

test('a late answer about the previous person is not shown for the next one', async () => {
  const bob = deferred<boolean>();
  lookup.mockReturnValueOnce(bob.promise).mockResolvedValueOnce(false);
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
  expect(lookup).not.toHaveBeenCalled();
  expect(view.getByText('模擬模式')).toBeTruthy();
});
