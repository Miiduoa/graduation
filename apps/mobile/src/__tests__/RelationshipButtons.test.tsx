import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockBlockUser = jest.fn();
const mockGetFriendshipBetween = jest.fn();

jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../firebase', () => ({ getDb: () => 'db', isFirebaseMockMode: () => false }));
jest.mock('../services/friends', () => ({
  sendFriendRequest: jest.fn(),
  acceptFriendRequest: jest.fn(),
  removeFriendship: jest.fn(),
  declineFriendRequest: jest.fn(),
  friendshipDeclinedAtMs: () => 0,
  getFriendshipBetween: (...args: unknown[]) => mockGetFriendshipBetween(...args),
  blockUser: (...args: unknown[]) => mockBlockUser(...args),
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

/** 按下「封鎖」後跳出的確認視窗：[標題, 說明, 按鈕]。 */
function openBlockConfirmation() {
  const view = renderIncomingRequest();
  fireEvent.press(view.getByText('封鎖'));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const [title, message, buttons] = alertSpy.mock.calls[0] as [string, string, AlertButton[]];
  return { title, message, buttons };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockBlockUser.mockReset().mockResolvedValue(undefined);
  mockGetFriendshipBetween.mockReset().mockResolvedValue(null);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
});

describe('封鎖送出好友邀請的人', () => {
  test('確認視窗寫出封鎖後的實際效果：不能再送好友邀請、不能開始新的私訊，已經有的對話不受影響', () => {
    const { title, message, buttons } = openBlockConfirmation();
    expect(title).toBe('封鎖對方');
    expect(message).toBe(
      '封鎖後，對方不能再送好友邀請給你，也不能和你開始新的私訊。已經有的私訊對話不受影響。',
    );
    expect(buttons.map((button) => button.text)).toEqual(['取消', '封鎖']);
    expect(mockBlockUser).not.toHaveBeenCalled();
  });

  test('按下確認才封鎖，之後依最新的關係更新畫面', async () => {
    const { buttons } = openBlockConfirmation();
    await act(async () => {
      await buttons[1].onPress?.();
    });
    expect(mockBlockUser).toHaveBeenCalledTimes(1);
    expect(mockBlockUser).toHaveBeenCalledWith('pu', 'alice', 'bob', 'req_pu_bob_alice');
    expect(mockGetFriendshipBetween).toHaveBeenCalledWith('pu', 'alice', 'bob');
    expect(onFriendshipChange).toHaveBeenCalledWith('bob', null);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  test('取消就不封鎖', () => {
    const { buttons } = openBlockConfirmation();
    expect(buttons[0]).toEqual({ text: '取消', style: 'cancel' });
    expect(mockBlockUser).not.toHaveBeenCalled();
    expect(onFriendshipChange).not.toHaveBeenCalled();
  });

  test('封鎖失敗時說明失敗，不更新成已封鎖的畫面', async () => {
    mockBlockUser.mockRejectedValue(new Error('網路連線中斷'));
    const { buttons } = openBlockConfirmation();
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
