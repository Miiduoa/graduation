import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { HealthScreen } from '../screens/HealthScreen';

let mockSchool = { id: 'pu' };
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').getCurrentTheme() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSchool = { id: 'pu' };
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test('lists PU health services as name-only entry rows', () => {
  const view = render(<HealthScreen />);
  for (const name of ['諮商申請', '特約醫院', '學生健康檢查', '校園 AED 位置', '諮商暨健康中心']) {
    expect(view.getByText(name)).toBeTruthy();
  }
  expect(view.queryByText(/請以現場為準|看診與掛號|個人檢查結果|來源：/)).toBeNull();
});

test('opens the official counselling instructions without inventing a booking or health record', async () => {
  const view = render(<HealthScreen />);
  fireEvent.press(view.getByText('諮商申請'));
  expect(view.getByText('靜宜大學')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('開啟校方服務')));
  expect(Linking.openURL).toHaveBeenCalledWith('https://osachc.pu.edu.tw/p/412-1067-1754.php?Lang=zh-tw');
  expect(view.queryByText(/BMI|疫苗紀錄|預約成功|症狀自評|運動處方|已開啟/)).toBeNull();
  // Back on the detail, not a success receipt.
  expect(view.getByText('諮商申請')).toBeTruthy();
});

test('shows an opening state while the device handles the link and opens it once', async () => {
  let resolve!: (value: unknown) => void;
  jest.mocked(Linking.openURL).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const view = render(<HealthScreen />);
  fireEvent.press(view.getByText('特約醫院'));
  fireEvent.press(view.getByTestId('health-open'));
  expect(view.getByText('正在開啟校方服務')).toBeTruthy();
  fireEvent.press(view.getByTestId('health-open'));
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  await act(async () => resolve(undefined));
  expect(view.queryByText('正在開啟校方服務')).toBeNull();
});

test('keeps failed external navigation recoverable', async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  const view = render(<HealthScreen />);
  fireEvent.press(view.getByText('特約醫院'));
  await act(async () => fireEvent.press(view.getByText('開啟校方服務')));
  expect(view.getByTestId('health-link-unavailable')).toHaveTextContent(/校方網頁無法開啟/);
  // In the PU directory the way out goes back to the list, and says so.
  expect(view.getByText('返回健康服務')).toBeTruthy();
  expect(view.queryByText('返回校園')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('重試')));
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
  expect(view.queryByTestId('health-link-unavailable')).toBeNull();
});

test('does not expose PU services or late errors after the school changes', async () => {
  let reject!: (error: Error) => void;
  jest.mocked(Linking.openURL).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const navigate = jest.fn();
  const view = render(<HealthScreen navigation={{ navigate }} />);
  fireEvent.press(view.getByText('學生健康檢查'));
  fireEvent.press(view.getByText('開啟校方服務'));
  mockSchool = { id: 'another-school' };
  view.rerender(<HealthScreen navigation={{ navigate }} />);
  expect(view.queryByText('學生健康檢查')).toBeNull();
  await act(async () => reject(new Error('offline')));
  expect(view.queryByTestId('health-link-unavailable')).toBeNull();
  expect(view.getByText('學校健康服務尚未提供')).toBeTruthy();
  fireEvent.press(view.getByText('查看學校資訊'));
  expect(navigate).toHaveBeenCalledWith('SchoolInfo');
});
