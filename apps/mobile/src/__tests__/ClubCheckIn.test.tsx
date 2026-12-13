import React from 'react';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { ClubCheckIn } from '../screens/ClubCheckIn';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { callClubPortal } from '../services/clubPortal';
const mockStorage = new Map<string, string>();
let mockOnline = false,
  mockNetworkListener: (value: { isConnected: boolean }) => void;
jest.mock('../services/clubPortal', () => ({ callClubPortal: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockStorage.get(key) || null),
  setItem: jest.fn(async (key: string, value: string) => {
    mockStorage.set(key, value);
  }),
}));
jest.mock('@react-native-community/netinfo', () => ({
  fetch: async () => ({ isConnected: mockOnline }),
  addEventListener: (listener: typeof mockNetworkListener) => {
    mockNetworkListener = listener;
    return jest.fn();
  },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false }, jest.fn()],
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('../ui/components', () => {
  const { Text, Pressable } = require('react-native');
  return {
    Button: ({ text, onPress, disabled }: any) => (
      <Pressable onPress={onPress} disabled={disabled}>
        <Text>{text}</Text>
      </Pressable>
    ),
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  jest
    .mocked(AsyncStorage.getItem)
    .mockReset()
    .mockImplementation(async (key) => mockStorage.get(key) || null);
  mockOnline = false;
  jest
    .mocked(callClubPortal)
    .mockResolvedValue({ success: true, office: false, message: '社員 已簽到' });
});
test('手機離線輸入先暫存；恢復連線後確認成功才移除', async () => {
  const confirmed = jest.fn();
  render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={confirmed}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('0 筆待送出');
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), '1234');
  fireEvent.press(screen.getByText('確認簽到碼'));
  await screen.findByText('1 筆待送出');
  expect(screen.getByText('簽到已暫存於此裝置')).toBeTruthy();
  expect(screen.getByText('尚未送至伺服器')).toBeTruthy();
  expect(callClubPortal).not.toHaveBeenCalled();
  await act(async () => {
    mockOnline = true;
    mockNetworkListener({ isConnected: true });
  });
  await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1));
  expect(screen.getByText('0 筆待送出')).toBeTruthy();
  expect(screen.getByText('社員 已簽到')).toBeTruthy();
  expect(screen.getByText('簽到已由伺服器確認')).toBeTruthy();
  expect(screen.queryByText('簽到已暫存於此裝置')).toBeNull();
});
test('伺服器拒絕時保留待送出，其他帳號不讀取該佇列', async () => {
  mockStorage.set(
    JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']),
    JSON.stringify(['1234']),
  );
  jest.mocked(callClubPortal).mockRejectedValue(new Error('沒有社團管理權限'));
  const confirmed = jest.fn();
  const view = render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={confirmed}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('1 筆待送出');
  fireEvent.press(screen.getByText('重送待送出簽到'));
  await screen.findByText(/沒有社團管理權限/);
  expect(confirmed).not.toHaveBeenCalled();
  view.unmount();
  render(
    <ClubCheckIn
      uid="two"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={confirmed}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('0 筆待送出');
  expect(mockStorage.get(JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']))).toBe(
    '["1234"]',
  );
});

test('連續輸入在暫存尚未完成時依序保留所有簽到碼', async () => {
  let finish!: () => void;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(
    (key, value) =>
      new Promise<void>((resolve) => {
        finish = () => {
          mockStorage.set(key, value);
          resolve();
        };
      }),
  );
  render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), '1234');
  fireEvent.press(screen.getByText('確認簽到碼'));
  await waitFor(() => expect(finish).toBeDefined());
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), '5678');
  fireEvent.press(screen.getByText('確認簽到碼'));
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await screen.findByText('2 筆待送出');
  expect(mockStorage.get(JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']))).toBe(
    '["1234","5678"]',
  );
  await act(async () => {
    mockOnline = true;
    mockNetworkListener({ isConnected: true });
  });
  await screen.findByText('0 筆待送出');
  expect(jest.mocked(callClubPortal).mock.calls.map((args) => args[2]?.checkInCode)).toEqual([
    '1234',
    '5678',
  ]);
});

test.each(['簽到碼無效', '網路暫時中斷'])(
  '%s 保留失敗項目，後續仍送出並可個別刪除',
  async (message) => {
    const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
    mockStorage.set(key, JSON.stringify(['bad', 'good']));
    jest.mocked(callClubPortal).mockRejectedValueOnce(new Error(message));
    const confirmed = jest.fn();
    render(
      <ClubCheckIn
        uid="one"
        schoolId="pu"
        groupId="club"
        eventId="event"
        officer
        onConfirmed={confirmed}
      />,
    );
    fireEvent.press(screen.getByText('開始簽到'));
    await screen.findByText('2 筆待送出');
    fireEvent.press(screen.getByText('重送待送出簽到'));
    await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1));
    expect(jest.mocked(callClubPortal).mock.calls.map((args) => args[2]?.checkInCode)).toEqual([
      'bad',
      'good',
    ]);
    expect(mockStorage.get(key)).toBe('["bad"]');
    expect(screen.getByText(new RegExp(message))).toBeTruthy();
    fireEvent.press(screen.getByText('刪除第 1 筆失敗簽到'));
    expect(screen.getByText('確認移除失敗簽到紀錄')).toBeTruthy();
    expect(mockStorage.get(key)).toBe('["bad"]');
    fireEvent.press(screen.getByText('移除此筆暫存'));
    await screen.findByText('0 筆待送出');
    expect(screen.getByText('失敗簽到暫存已移除')).toBeTruthy();
    expect(mockStorage.get(key)).toBe('[]');
  },
);

test('暫時失敗紀錄可在重載後重送成功', async () => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  mockStorage.set(key, '["1234"]');
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('網路暫時中斷'));
  const props = {
    uid: 'one',
    schoolId: 'pu',
    groupId: 'club',
    eventId: 'event',
    officer: true,
    onConfirmed: jest.fn(),
  };
  const view = render(<ClubCheckIn {...props} />);
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('1 筆待送出');
  fireEvent.press(screen.getByText('重送待送出簽到'));
  await screen.findByText(/網路暫時中斷/);
  view.unmount();
  render(<ClubCheckIn {...props} />);
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('1 筆待送出');
  fireEvent.press(screen.getByText('重送待送出簽到'));
  await waitFor(() => expect(props.onConfirmed).toHaveBeenCalledTimes(1));
  expect(mockStorage.get(key)).toBe('[]');
});

test('活動結束時關閉新增與相機，重載仍可重送、查看拒絕並清除佇列', async () => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  mockStorage.set(key, '["1234"]');
  jest.mocked(callClubPortal).mockRejectedValue(new Error('活動已結束'));
  const props = {
    uid: 'one',
    schoolId: 'pu',
    groupId: 'club',
    eventId: 'event',
    officer: true,
    onConfirmed: jest.fn(),
  };
  const view = render(<ClubCheckIn {...props} />);
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('1 筆待送出');
  view.rerender(<ClubCheckIn {...props} acceptingCheckIns={false} />);
  expect(screen.queryByLabelText('學號後四碼或簽到碼')).toBeNull();
  expect(screen.queryByText('相機掃描 QR')).toBeNull();
  view.unmount();
  render(<ClubCheckIn {...props} acceptingCheckIns={false} />);
  fireEvent.press(screen.getByText('管理待送出簽到'));
  await screen.findByText('1 筆待送出');
  fireEvent.press(screen.getByText('重送待送出簽到'));
  await screen.findByText(/活動已結束/);
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
    action: 'checkIn',
    groupId: 'club',
    eventId: 'event',
    checkInCode: '1234',
  });
  expect(props.onConfirmed).not.toHaveBeenCalled();
  expect(screen.getByText('活動已停止現場簽到')).toBeTruthy();
  fireEvent.press(screen.getByText('清除待送出紀錄'));
  expect(screen.getByText('確認清除尚未送出簽到')).toBeTruthy();
  expect(mockStorage.get(key)).toBe('["1234"]');
  await act(async () => {
    fireEvent.press(screen.getByText('確認清除待送出紀錄'));
  });
  await screen.findByText('0 筆待送出');
  expect(screen.getByText('待送出暫存已清除')).toBeTruthy();
  expect(mockStorage.get(key)).toBe('[]');
});

test('暫存讀取完成前停用新增、相機與重送，完成後保留新舊紀錄', async () => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  mockStorage.set(key, '["old-code"]');
  let finish!: (value: string) => void;
  jest.mocked(AsyncStorage.getItem).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.getByText('確認簽到碼')).toBeDisabled();
  expect(screen.getByText('相機掃描 QR')).toBeDisabled();
  expect(screen.getByText('重送待送出簽到')).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), 'new-code');
  fireEvent.press(screen.getByText('確認簽到碼'));
  await act(async () => mockNetworkListener({ isConnected: true }));
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(callClubPortal).not.toHaveBeenCalled();
  await act(async () => finish('["old-code"]'));
  await screen.findByText('1 筆待送出');
  expect(screen.getByText('確認簽到碼')).toBeEnabled();
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), 'new-code');
  fireEvent.press(screen.getByText('確認簽到碼'));
  await screen.findByText('2 筆待送出');
  expect(mockStorage.get(key)).toBe('["old-code","new-code"]');
  await act(async () => {
    mockOnline = true;
    mockNetworkListener({ isConnected: true });
  });
  await screen.findByText('0 筆待送出');
  expect(jest.mocked(callClubPortal).mock.calls.map((args) => args[2]?.checkInCode)).toEqual([
    'old-code',
    'new-code',
  ]);
});

test.each(['read', 'parse', 'shape'])('暫存讀取失敗時保留原紀錄且停用寫入（%s）', async (failure) => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  const stored = failure === 'parse' ? '{invalid' : failure === 'shape' ? '{}' : '["old-code"]';
  mockStorage.set(key, stored);
  if (failure === 'read') {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('storage unavailable'));
  }
  render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('無法讀取暫存，請重新讀取後再操作');
  expect(screen.getByText('待送出簽到尚未讀取')).toBeTruthy();
  expect(screen.getByText('尚未讀取')).toBeTruthy();
  expect(screen.queryByText('正在載入待送出紀錄…')).toBeNull();
  expect(screen.getByText('確認簽到碼')).toBeDisabled();
  expect(screen.getByText('相機掃描 QR')).toBeDisabled();
  expect(screen.getByText('重送待送出簽到')).toBeDisabled();
  expect(screen.getByText('清除待送出紀錄')).toBeDisabled();
  fireEvent.press(screen.getByText('確認簽到碼'));
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(mockStorage.get(key)).toBe(stored);
  if (failure === 'read') {
    // 讀取暫時失敗時，「重新讀取暫存」會再讀一次並恢復寫入。
    fireEvent.press(screen.getByText('重新讀取暫存'));
    await screen.findByText('1 筆待送出');
    expect(screen.queryByText('待送出簽到尚未讀取')).toBeNull();
    expect(screen.getByText('確認簽到碼')).toBeEnabled();
  }
});

test('暫存寫入失敗時顯示錯誤並保留原佇列', async () => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  mockStorage.set(key, '["old-code"]');
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('storage full'));
  render(
    <ClubCheckIn
      uid="one"
      schoolId="pu"
      groupId="club"
      eventId="event"
      officer
      onConfirmed={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('1 筆待送出');
  fireEvent.changeText(screen.getByLabelText('學號後四碼或簽到碼'), 'new-code');
  fireEvent.press(screen.getByText('確認簽到碼'));
  await screen.findByText('無法暫存，請確認裝置儲存空間');
  expect(screen.getByText('無法保留離線簽到')).toBeTruthy();
  expect(screen.queryByText('簽到已暫存於此裝置')).toBeNull();
  expect(mockStorage.get(key)).toBe('["old-code"]');
  expect(screen.getByText('1 筆待送出')).toBeTruthy();
  expect(callClubPortal).not.toHaveBeenCalled();
});

test('相機權限被拒時顯示獨立狀態並可改用手動輸入', async () => {
  render(
    <ClubCheckIn uid="one" schoolId="pu" groupId="club" eventId="event" officer onConfirmed={jest.fn()} />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('0 筆待送出');
  await waitFor(() => expect(screen.queryByText('正在載入待送出紀錄…')).toBeNull());
  await act(async () => {
    fireEvent.press(screen.getByText('相機掃描 QR'));
  });
  expect(await screen.findByText('無法開啟簽到相機')).toBeTruthy();
  expect(screen.getByText('未取得權限')).toBeTruthy();
  fireEvent.press(screen.getByText('手動輸入簽到'));
  expect(screen.queryByText('無法開啟簽到相機')).toBeNull();
  expect(screen.getByLabelText('學號後四碼或簽到碼')).toBeTruthy();
});

test('部分簽到失敗時不顯示完成，並提供重試', async () => {
  const key = JSON.stringify(['club-check-in', 'one', 'pu', 'club', 'event']);
  mockStorage.set(key, JSON.stringify(['bad', 'good']));
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('找不到有效社員'));
  render(
    <ClubCheckIn uid="one" schoolId="pu" groupId="club" eventId="event" officer onConfirmed={jest.fn()} />,
  );
  fireEvent.press(screen.getByText('開始簽到'));
  await screen.findByText('2 筆待送出');
  fireEvent.press(screen.getByText('重送待送出簽到'));
  expect(await screen.findByText('部分簽到尚未確認')).toBeTruthy();
  expect(screen.queryByText('待送出簽到已完成同步')).toBeNull();
  expect(screen.getByText('重試未完成紀錄')).toBeTruthy();
});
