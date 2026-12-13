import React from 'react';
import { Alert, Switch } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { MenuSubscriptionScreen, menuReminderTrigger } from '../screens/MenuSubscriptionScreen';
import { schedulePushNotification, cancelNotification } from '../services/notifications';

let mockUid = 'student';
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockUid } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../hooks/useDataSource', () => {
  const data = { listMenus: async () => [{ cafeteria: '第二餐廳' }] };
  return { useDataSource: () => data };
});
jest.mock('../services/analytics', () => ({ analytics: { logEvent: jest.fn() } }));
jest.mock('../services/notifications', () => ({
  schedulePushNotification: jest.fn(),
  cancelNotification: jest.fn(),
}));

const subscriptionsKey = '@menu_subscriptions_student';
const settingsKey = '@menu_subscription_settings_student';
const subscription = {
  id: 's1',
  cafeteriaId: 'c1',
  cafeteriaName: '第一餐廳',
  days: ['mon'],
  times: ['breakfast', 'lunch'],
  enabled: true,
  notificationIds: ['old'],
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockUid = 'student';
  await AsyncStorage.clear();
  await AsyncStorage.setItem(subscriptionsKey, JSON.stringify([subscription]));
  await AsyncStorage.setItem(settingsKey, JSON.stringify({ pushEnabled: true, notifyTime: 30 }));
  jest
    .mocked(schedulePushNotification)
    .mockReset()
    .mockResolvedValueOnce('breakfast')
    .mockResolvedValueOnce('lunch');
  jest.mocked(cancelNotification).mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('weekly lead time can cross midnight and the start of a week', () => {
  expect(menuReminderTrigger('sun', 0, 15, 30)).toEqual({
    weekday: 7,
    hour: 23,
    minute: 45,
    repeats: true,
  });
  expect(menuReminderTrigger('tue', 0, 0, 60)).toEqual({
    weekday: 2,
    hour: 23,
    minute: 0,
    repeats: true,
  });
});

test('changing lead time schedules the new time before replacing existing reminders', async () => {
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '提醒設定' }));
  fireEvent.press(view.getByText('15 分鐘'));
  await waitFor(() => expect(cancelNotification).toHaveBeenCalledWith('old'));
  expect(schedulePushNotification).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      trigger: { weekday: 2, hour: 6, minute: 45, repeats: true },
      data: { uid: 'student', type: 'menu_subscription', cafeteriaId: 'c1', meal: 'breakfast' },
    }),
  );
  expect(schedulePushNotification).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      trigger: { weekday: 2, hour: 11, minute: 15, repeats: true },
    }),
  );
  await waitFor(async () => {
    expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!)).toEqual({
      pushEnabled: true,
      notifyTime: 15,
    });
    expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[0].notificationIds).toEqual([
      'breakfast',
      'lunch',
    ]);
  });
});

test('re-enabling saved disabled reminders uses the chosen value and preserves settings on mount', async () => {
  const settings = { pushEnabled: false, notifyTime: 60 };
  await AsyncStorage.setItem(settingsKey, JSON.stringify(settings));
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '提醒設定' }));
  expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!)).toEqual(settings);
  expect(view.UNSAFE_getByType(Switch).props.value).toBe(false);
  fireEvent(view.UNSAFE_getByType(Switch), 'valueChange', true);
  expect(await view.findByText('菜單提醒設定已套用')).toBeTruthy();
  expect(schedulePushNotification).toHaveBeenCalledWith(
    expect.objectContaining({
      trigger: { weekday: 2, hour: 6, minute: 0, repeats: true },
    }),
  );
});

test('a partially rejected schedule cancels newly created reminders and keeps the old settings', async () => {
  jest
    .mocked(schedulePushNotification)
    .mockReset()
    .mockResolvedValueOnce('temporary')
    .mockRejectedValueOnce(new Error('scheduler unavailable'));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '提醒設定' }));
  fireEvent.press(view.getByText('60 分鐘'));
  // A rejected schedule never applied the new settings: it is a failure, not a partial update.
  expect(await view.findByText('菜單提醒設定未套用')).toBeTruthy();
  expect(view.queryByText('提醒尚未全部更新')).toBeNull();
  expect(view.queryByText('菜單提醒設定已套用')).toBeNull();
  expect(cancelNotification).toHaveBeenCalledWith('temporary');
  expect(cancelNotification).not.toHaveBeenCalledWith('old');
  expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!).notifyTime).toBe(30);
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)).toEqual([subscription]);
});

test('switching accounts hides previous subscriptions and never writes loaded defaults', async () => {
  const view = render(<MenuSubscriptionScreen />);
  await view.findByText('第一餐廳');
  mockUid = 'second';
  view.rerender(<MenuSubscriptionScreen />);
  expect(view.queryByText('第一餐廳')).toBeNull();
  expect(await view.findByText('尚未設定菜單提醒')).toBeTruthy();
  expect(await AsyncStorage.getItem('@menu_subscription_settings_second')).toBeNull();
});

test('failed cancellation retains every outstanding native ID so a retry can clear it', async () => {
  const original = { ...subscription, notificationIds: ['old', 'busy'] };
  await AsyncStorage.setItem(subscriptionsKey, JSON.stringify([original]));
  jest.mocked(cancelNotification).mockImplementation(async (id) => {
    if (id === 'busy') throw new Error('device busy');
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '提醒設定' }));
  fireEvent.press(view.getByText('15 分鐘'));
  expect(await view.findByText('提醒尚未全部更新')).toBeTruthy();
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[0].notificationIds).toEqual([
    'breakfast',
    'lunch',
    'busy',
  ]);
  expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!).notifyTime).toBe(30);
  jest.mocked(cancelNotification).mockResolvedValue(undefined);
  fireEvent(view.UNSAFE_getByType(Switch), 'valueChange', false);
  expect(await view.findByText('菜單通知已關閉')).toBeTruthy();
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[0].notificationIds).toEqual(
    [],
  );
  expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!).pushEnabled).toBe(false);
});

test('new reminders use the signed-in account and the school that supplied the cafeteria', async () => {
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '新增提醒' }));
  fireEvent.press(view.getByText('第二餐廳'));
  fireEvent.press(view.getByRole('checkbox', { name: '週日' }));
  fireEvent.press(view.getByText('晚餐 17:00'));
  fireEvent.press(view.getByRole('button', { name: '建立提醒' }));
  expect(await view.findByText('菜單提醒已建立')).toBeTruthy();
  expect(schedulePushNotification).toHaveBeenCalledWith(
    expect.objectContaining({
      data: {
        uid: 'student',
        schoolId: 'pu',
        type: 'menu_subscription',
        cafeteriaId: '第二餐廳',
        meal: 'dinner',
      },
    }),
  );
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[1]).toMatchObject({
    schoolId: 'pu',
    cafeteriaName: '第二餐廳',
  });
});

test('a failed settings save retains the issued IDs for the next attempt after remount', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(AsyncStorage, 'multiSet').mockRejectedValueOnce(new Error('storage unavailable'));
  const first = render(<MenuSubscriptionScreen />);
  fireEvent.press(await first.findByRole('button', { name: '提醒設定' }));
  fireEvent.press(first.getByText('15 分鐘'));
  expect(await first.findByText('菜單提醒設定未套用')).toBeTruthy();
  first.unmount();

  const retry = render(<MenuSubscriptionScreen />);
  fireEvent.press(await retry.findByRole('button', { name: '提醒設定' }));
  fireEvent(retry.UNSAFE_getByType(Switch), 'valueChange', false);
  expect(await retry.findByText('菜單通知已關閉')).toBeTruthy();
  expect(cancelNotification).toHaveBeenCalledWith('breakfast');
  expect(cancelNotification).toHaveBeenCalledWith('lunch');
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[0].notificationIds).toEqual(
    [],
  );
  expect(JSON.parse((await AsyncStorage.getItem(settingsKey))!).pushEnabled).toBe(false);
});

test('creating without every choice shows the required-selection state instead of saving', async () => {
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByRole('button', { name: '新增提醒' }));
  fireEvent.press(view.getByRole('button', { name: '建立提醒' }));
  expect(await view.findByText('請選擇餐廳、星期與時段')).toBeTruthy();
  expect(view.getAllByText('請完成選擇').length).toBe(3);
  expect(schedulePushNotification).not.toHaveBeenCalled();
});

test('a failed delete leaves the reminder and reports that nothing changed', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.mocked(cancelNotification).mockRejectedValue(new Error('device busy'));
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByText('第一餐廳'));
  expect(view.getByText('管理菜單提醒')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '刪除提醒' }));
  expect(view.getByText('刪除這則菜單提醒')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '確認刪除' }));
  expect(await view.findByText('菜單提醒尚未變更')).toBeTruthy();
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)).toEqual([subscription]);
});

test('disabling a reminder cancels its device notifications and shows the disabled state', async () => {
  const view = render(<MenuSubscriptionScreen />);
  fireEvent.press(await view.findByText('第一餐廳'));
  fireEvent.press(view.getByRole('button', { name: '停用提醒' }));
  expect(await view.findByText('菜單提醒已停用')).toBeTruthy();
  expect(cancelNotification).toHaveBeenCalledWith('old');
  expect(JSON.parse((await AsyncStorage.getItem(subscriptionsKey))!)[0].enabled).toBe(false);
});
