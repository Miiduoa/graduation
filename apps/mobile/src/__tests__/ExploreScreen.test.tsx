import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { ExploreScreen } from '../screens/ExploreScreen';
import { theme } from '../ui/theme';

let mockBottomPadding = 32;
let mockSchoolId = 'pu';
let mockAccount: { platformAccountId: string; context: string } | null = null;
let mockCampusUser = false;
jest.mock('../state/auth', () => ({ useAuth: () => ({
  user: mockCampusUser ? { uid: 'campus-user' } : null,
  profile: mockCampusUser ? { uid: 'campus-user', role: 'student' } : null,
  loading: false,
}) }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => ({ session: mockAccount }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId }, selectionReady: true }) }));
jest.mock('../components/SchoolBrowsingControl', () => ({ SchoolBrowsingControl: () => null }));
jest.mock('../state/notifications', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
  useOptionalNotifications: () => ({ unreadCount: 0 }),
}));
jest.mock('../components/HeaderDrawer', () => ({
  headerDrawer: { open: jest.fn() },
  useHeaderDrawerAvailable: () => true,
}));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => mockBottomPadding }));

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const navigation = {
  navigate: jest.fn(),
  getState: () => ({ routeNames: [...(mockCampusUser ? ['CampusHome', 'MapV2', '餐廳總覽', 'Dormitory', '活動總覽', 'Clubs', 'Career', 'SchoolInfo', '公告總覽'] : []), 'Explore', 'PlatformLostFound', 'BusSchedule', 'AIChat', 'NuniTimetableAssistant', 'Library', 'Map'] }),
};
beforeEach(() => { jest.clearAllMocks(); mockBottomPadding = 32; mockSchoolId = 'pu'; mockAccount = null; mockCampusUser = false; });

test.each([32, 66, 80])('explore preserves the full %i dp scroll-end padding without adding the tab bar twice', (padding) => {
  mockBottomPadding = padding;
  const view = render(<ExploreScreen navigation={navigation} />);
  expect(StyleSheet.flatten(view.getByTestId('explore-screen').props.contentContainerStyle).paddingBottom).toBe(
    padding + theme.space.xl,
  );
});

const TILE_NAMES = ['地圖', '公車', '附近餐廳', '圖書館', '宿舍', '失物招領', '校園活動', '社團', '職涯與實習', '學校資訊'];

test('the campus tab shows its title and the ten service tiles in order, name only', () => {
  mockCampusUser = true;
  const view = render(<ExploreScreen navigation={navigation} />);
  expect(view.getByRole('header', { name: '校園' })).toBeTruthy();
  expect(view.queryByRole('header', { name: '探索' })).toBeNull();
  const names = view.getAllByRole('button', { name: /^開啟/ }).map((tile) => tile.props.accessibilityLabel);
  expect(names).toEqual(TILE_NAMES.map((name) => `開啟${name}`));
  expect(view.getByLabelText('搜尋')).toBeTruthy();
  expect(view.getByPlaceholderText('搜尋地點、餐廳與服務')).toBeTruthy();
  // The assistant examples, per-item captions and standing counts are gone.
  expect(view.queryByText('可以請 nuni 做的事')).toBeNull();
  expect(view.queryByText('找大樓與教室')).toBeNull();
  expect(view.queryByText(/共 \d+ 項服務/)).toBeNull();
  expect(view.queryByText(/找到 \d+ 項/)).toBeNull();
  expect(view.queryByTestId('header-avatar-button')).toBeNull();
});

test('tiles open their own routes and campus users can reach the full directory', () => {
  mockCampusUser = true;
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('button', { name: '開啟地圖' }));
  expect(navigation.navigate).toHaveBeenCalledWith('MapV2', undefined);
  fireEvent.press(view.getByRole('button', { name: '開啟校園活動' }));
  expect(navigation.navigate).toHaveBeenCalledWith('活動總覽', undefined);
  fireEvent.press(view.getByRole('button', { name: '查看所有服務' }));
  expect(navigation.navigate).toHaveBeenCalledWith('CampusHome', undefined);
});

test('a guest only sees tiles whose route is registered, without disabled tiles', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('button', { name: '開啟地圖' }));
  expect(navigation.navigate).toHaveBeenCalledWith('Map', undefined);
  expect(view.getByRole('button', { name: '開啟失物招領' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '開啟附近餐廳' })).toBeNull();
  expect(view.queryByRole('button', { name: '開啟社團' })).toBeNull();
  expect(view.queryByRole('button', { name: '查看所有服務' })).toBeNull();
});

test('searching lists matches from the full catalog with a count only while searching', () => {
  mockCampusUser = true;
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋'), '公告');
  expect(view.getByText('找到 1 項')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '開啟校方公告' }));
  expect(navigation.navigate).toHaveBeenCalledWith('公告總覽', undefined);
  fireEvent.changeText(view.getByLabelText('搜尋'), '拾獲');
  fireEvent.press(view.getByRole('button', { name: '開啟失物招領' }));
  expect(navigation.navigate).toHaveBeenCalledWith('PlatformLostFound', undefined);
  // Access conditions stay out of sight.
  expect(view.queryByText('需登入 Google 帳號')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋'), '');
  expect(view.queryByText(/找到 \d+ 項/)).toBeNull();
});

test('the 失物招領 tile opens the school lost-and-found list when the stack has it', () => {
  const schoolNavigation = {
    navigate: jest.fn(),
    getState: () => ({ routeNames: ['Explore', 'LostFound', 'PlatformLostFound'] }),
  };
  const view = render(<ExploreScreen navigation={schoolNavigation} />);
  fireEvent.press(view.getByRole('button', { name: '開啟失物招領' }));
  expect(schoolNavigation.navigate).toHaveBeenCalledWith('LostFound', undefined);
});

test('no match shows the not-found state, which leads back to all services', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋'), '沒有這個服務');
  expect(view.getByText('找不到相關服務')).toBeTruthy();
  expect(view.getByText('試試「圖書館」、「公車」或「公告」。')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '查看所有服務' }));
  expect(view.getByLabelText('搜尋').props.value).toBe('');
  expect(view.getByRole('button', { name: '開啟圖書館' })).toBeTruthy();
});

test('changing campus clears the search', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋'), 'bus');
  mockSchoolId = 'nthu';
  view.rerender(<ExploreScreen navigation={navigation} />);
  expect(view.getByLabelText('搜尋').props.value).toBe('');
});

test('the native stack owns the guest heading when Explore is pushed', () => {
  const view = render(<ExploreScreen navigation={navigation} nativeHeaderShown />);
  expect(view.queryByRole('header', { name: '校園' })).toBeNull();
  expect(StyleSheet.flatten(view.getByTestId('explore-screen').props.contentContainerStyle).paddingTop).toBe(0);
  view.rerender(<ExploreScreen navigation={navigation} />);
  expect(view.getByRole('header', { name: '校園' })).toBeTruthy();
});
