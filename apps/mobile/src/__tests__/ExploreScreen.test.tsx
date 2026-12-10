import React from 'react';
import { Linking, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { ExploreScreen } from '../screens/ExploreScreen';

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
  getState: () => ({ routeNames: [...(mockCampusUser ? ['CampusHome'] : []), 'Explore', 'PlatformLostFound', 'BusSchedule', 'AIChat', 'NuniTimetableAssistant', 'Library', 'Map'] }),
};
beforeEach(() => { jest.clearAllMocks(); mockBottomPadding = 32; mockSchoolId = 'pu'; mockAccount = null; mockCampusUser = false; });

test.each([32, 66])('explore preserves the full %i dp scroll-end padding without adding the tab bar twice', (padding) => {
  mockBottomPadding = padding;
  const view = render(<ExploreScreen navigation={navigation} />);
  expect(StyleSheet.flatten(view.getByTestId('explore-screen').props.contentContainerStyle).paddingBottom).toBe(
    padding,
  );
});

test('campus users can still reach the full existing services directory', () => {
  mockCampusUser = true;
  const view = render(<ExploreScreen navigation={navigation} />);
  expect(view.getByTestId('header-avatar-button')).toBeTruthy();
  fireEvent.press(view.getByText('查看全部校園服務'));
  expect(navigation.navigate).toHaveBeenCalledWith('CampusHome', undefined);
});

test('a guest can explore with no school selected and prefill a question without signing in', () => {
  mockSchoolId = '';
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByLabelText('試著問 nuni：下一堂課的教室與時間'));
  expect(navigation.navigate).toHaveBeenCalledWith('AIChat', expect.objectContaining({ prompt: '下一堂課在哪裡', taskProfile: 'student' }));
});

test('platform teaching starts a supported native work plan instead of claiming an overview read', () => {
  mockAccount = { platformAccountId: 'account-a', context: 'platform-context' };
  const view = render(<ExploreScreen navigation={navigation} route={{ params: { workContext: 'teacher' } }} />);
  expect(view.getByLabelText('試著問 nuni：安排備課時段').props.accessibilityHint).toBe(
    '依自己的課表與個人行程找備課時段，核對後再建立行程。',
  );
  fireEvent.press(view.getByLabelText('試著問 nuni：安排備課時段'));
  expect(navigation.navigate).toHaveBeenCalledWith('NuniTimetableAssistant', expect.objectContaining({ prompt: '安排明天下午一小時備課', taskProfile: 'teacher' }));
  expect(view.queryByText('從授課概況回到課程，處理作業與測驗。')).toBeNull();
});

test('filters recover from an empty result and clear when the campus changes', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋校園服務與 nuni 用法'), '沒有這個情境');
  expect(view.getByText('還沒有符合的用法')).toBeTruthy();
  fireEvent.press(view.getByText('顯示全部用法'));
  expect(view.getByText('查看門市營運')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務與 nuni 用法'), 'bus');
  expect(view.queryByText('查看門市營運')).toBeNull();
  mockSchoolId = 'nthu';
  view.rerender(<ExploreScreen navigation={navigation} />);
  expect(view.getByLabelText('搜尋校園服務與 nuni 用法').props.value).toBe('');
});

test('direct native services keep the current app campus and web fallbacks explicitly carry the chosen campus', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByLabelText('開啟圖書館，查圖書館館藏'));
  expect(navigation.navigate).toHaveBeenCalledWith('Library', undefined);
  fireEvent.press(view.getByLabelText('開啟校園活動網頁，查近期活動'));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/events?schoolId=pu');
  open.mockRestore();
});


test('guest service search opens a registered native page even when no assistant example matches', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('button', { name: '查看全部校園服務' }));
  expect(view.getByRole('button', { name: '開啟失物招領' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '收合服務' }));
  expect(view.queryByRole('button', { name: '開啟失物招領' })).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務與 nuni 用法'), '拾獲');
  fireEvent.press(view.getByRole('button', { name: '開啟失物招領' }));
  expect(navigation.navigate).toHaveBeenCalledWith('PlatformLostFound', undefined);
  expect(view.queryByText(/在完整服務目錄搜尋/)).toBeNull();
  expect(view.queryByText('還沒有符合的用法')).toBeNull();
});

test('the campus directory receives the search and campus even for an assistant miss', () => {
  mockCampusUser = true;
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋校園服務與 nuni 用法'), '  輪椅  ');
  fireEvent.press(view.getByRole('button', { name: '在完整服務目錄搜尋「輪椅」' }));
  expect(navigation.navigate).toHaveBeenCalledWith('CampusHome', { query: '輪椅', schoolId: 'pu' });
});


test('a direct service match keeps assistant filters available for the same search', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('button', { name: '處理課業' }));
  fireEvent.changeText(view.getByLabelText('搜尋校園服務與 nuni 用法'), '公車');
  expect(view.getByRole('button', { name: '開啟公車查詢' })).toBeTruthy();
  expect(view.queryByText('查公車到站時間')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '全部用法' }));
  expect(view.getByText('查公車到站時間')).toBeTruthy();
  expect(view.getByLabelText('搜尋校園服務與 nuni 用法').props.value).toBe('公車');
});

test('the native stack owns the guest heading and top inset while a headerless tab keeps both', () => {
  const insets = jest.spyOn(require('react-native-safe-area-context'), 'useSafeAreaInsets')
    .mockReturnValue({ top: 54, right: 0, bottom: 34, left: 0 });
  try {
    const view = render(<ExploreScreen navigation={navigation} nativeHeaderShown />);
    const paddingTop = () => StyleSheet.flatten(view.getByTestId('explore-screen').props.contentContainerStyle).paddingTop;
    expect(view.queryByRole('header', { name: '探索' })).toBeNull();
    expect(view.getByTestId('header-avatar-button')).toBeTruthy();
    expect(paddingTop()).toBe(0);
    view.rerender(<ExploreScreen navigation={navigation} />);
    expect(view.getByRole('header', { name: '探索' })).toBeTruthy();
    expect(paddingTop()).toBe(54);
  } finally {
    insets.mockRestore();
  }
});

test('who you ask as sits behind one disclosure pill in the same row as the categories', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  expect(view.getByRole('header', { name: '可以請 nuni 做的事' })).toBeTruthy();
  const disclosure = view.getByRole('button', { name: '選擇用法情境：學生與個人' });
  // The trigger names the current context; it is not a second selected category.
  expect(disclosure.props.accessibilityState).toEqual({ expanded: false });
  expect(view.queryByRole('button', { name: '用法情境：店家' })).toBeNull();
  fireEvent.press(disclosure);
  expect(view.getByRole('button', { name: '選擇用法情境：學生與個人' }).props.accessibilityState)
    .toMatchObject({ expanded: true });
  expect(view.getByRole('button', { name: '用法情境：學生與個人' }).props.accessibilityState)
    .toMatchObject({ selected: true });
  expect(view.queryByText('查看門市營運')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '用法情境：店家' }));
  // Choosing closes the list and the pill now names the chosen context.
  expect(view.queryByRole('button', { name: '用法情境：店家' })).toBeNull();
  expect(view.getByRole('button', { name: '選擇用法情境：店家' }).props.accessibilityState)
    .toEqual({ expanded: false });
  expect(view.getByText('查看門市營運')).toBeTruthy();
  expect(view.getByRole('button', { name: '全部用法' }).props.accessibilityState)
    .toMatchObject({ selected: true });
});

test('a web-only related service is marked as leaving the app without changing its name', () => {
  const view = render(<ExploreScreen navigation={navigation} />);
  const link = view.getByLabelText('開啟校園活動網頁，查近期活動');
  expect(link.props.accessibilityRole).toBe('link');
  expect(link.props.accessibilityHint).toBe('在瀏覽器開啟');
  expect(view.queryByText(/（網頁）/)).toBeNull();
  expect(view.getAllByText('↗').length).toBeGreaterThan(0);
});
