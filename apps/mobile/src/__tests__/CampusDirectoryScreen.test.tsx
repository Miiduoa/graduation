import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { CampusDirectoryScreen } from '../screens/CampusDirectoryScreen';
import { theme } from '../ui/theme';

let mockBottomPadding = 32;
let mockSchoolId = 'pu';
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => ({ session: null }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId }, selectionReady: true }) }));
jest.mock('../components/SchoolBrowsingControl', () => {
  const { Text } = require('react-native');
  return { SchoolBrowsingControl: () => <Text testID="school-browsing-control">school</Text> };
});
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => mockBottomPadding }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const SCHOOL_ROUTES = [
  'CampusDirectory', 'CampusHome', 'Explore', 'MapV2', 'BusSchedule', 'BusV2', '餐廳總覽', 'Library', 'Dormitory',
  'LostFound', 'PlatformLostFound', '活動總覽', 'Clubs', 'Career', 'SchoolInfo', '公告總覽', 'LeaveRequest',
];
const GUEST_ROUTES = [
  'CampusDirectory', 'SchoolConnection', 'Explore', 'Map', 'BusSchedule', 'Library', 'Dormitory',
  'PlatformLostFound', '活動總覽', 'Career', 'SchoolInfo', '公告總覽',
];
const nav = (routeNames: string[]) => ({ navigate: jest.fn(), getState: () => ({ routeNames }) });
// Figma M20: 生活 then 校務; every earlier tile keeps a row.
const LIFE_NAMES = ['校園餐飲', '圖書館', '校園地圖', '公車', '宿舍', '失物招領'];
const SCHOOL_NAMES = ['活動', '請假', '社團', '職涯與實習', '學校資訊', '全部服務'];
const rowLabels = (view: ReturnType<typeof render>, list: string) =>
  within(view.getByTestId(list)).getAllByRole('button').map((row) => row.props.accessibilityLabel);

beforeEach(() => {
  mockBottomPadding = 32;
  mockSchoolId = 'pu';
});

test('the campus tab home follows Figma M20: title, campus picker, one search, 生活 and 校務 lists, name only', () => {
  const navigation = nav(SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} />);
  expect(view.getByTestId('campus-directory')).toBeTruthy();
  expect(view.getByRole('header', { name: '校園' })).toBeTruthy();
  expect(view.getByTestId('school-browsing-control')).toBeTruthy();
  expect(view.getByLabelText('找服務、地點或店家')).toBeTruthy();
  expect(view.getAllByRole('header').map((heading) => heading.props.children)).toEqual(['校園', '生活', '校務']);
  expect(rowLabels(view, 'campus-list-life')).toEqual(LIFE_NAMES.map((name) => `開啟${name}`));
  expect(rowLabels(view, 'campus-list-school')).toEqual([...SCHOOL_NAMES, '探索'].map((name) => `開啟${name}`));
  expect(view.queryByText(/共 \d+ 項服務/)).toBeNull();
  expect(view.queryByText(/找到 \d+ 項/)).toBeNull();
  expect(StyleSheet.flatten(view.getByTestId('campus-directory').props.contentContainerStyle).paddingBottom).toBe(
    32 + theme.space.xl,
  );
});

test('signed-in rows open the campus stack routes the tiles had', () => {
  const navigation = nav(SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} />);
  const expected: [string, string][] = [
    ['校園地圖', 'MapV2'], ['校園餐飲', '餐廳總覽'], ['圖書館', 'Library'], ['宿舍', 'Dormitory'],
    ['活動', '活動總覽'], ['請假', 'LeaveRequest'], ['社團', 'Clubs'], ['職涯與實習', 'Career'], ['學校資訊', 'SchoolInfo'],
    ['全部服務', 'CampusHome'], ['探索', 'Explore'],
  ];
  for (const [name, route] of expected) {
    fireEvent.press(view.getByRole('button', { name: `開啟${name}` }));
    expect(navigation.navigate).toHaveBeenLastCalledWith(route, undefined);
  }
});

test.each([false, true])('the earlier names still find their rows, as on the web (guest: %s)', (guest) => {
  const navigation = nav(guest ? GUEST_ROUTES : SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} guest={guest} />);
  const search = view.getByLabelText('找服務、地點或店家');
  for (const [old, name] of [
    ['附近餐廳', '校園餐飲'], ['校園活動', '活動'], ['查看所有服務', '全部服務'],
    ['搜尋校園服務', '全部服務'], ['搜尋　校園服務', '全部服務'], ['地圖', '校園地圖'],
  ]) {
    fireEvent.changeText(search, old);
    expect(view.getByRole('button', { name: `開啟${name}` })).toBeTruthy();
  }
});

test.each([false, true])('every row name finds its own row in the one search (guest: %s)', (guest) => {
  const navigation = nav(guest ? GUEST_ROUTES : SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} guest={guest} />);
  const search = view.getByLabelText('找服務、地點或店家');
  for (const name of ['請假', '全部服務', '校園餐飲', '職涯與實習', '校園地圖', '活動']) {
    fireEvent.changeText(search, name);
    expect(view.getByRole('button', { name: `開啟${name}` })).toBeTruthy();
  }
});

test('a guest sees every row; school-only services lead to the school connection page', () => {
  const navigation = nav(GUEST_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} guest />);
  expect(rowLabels(view, 'campus-list-life')).toEqual(LIFE_NAMES.map((name) => `開啟${name}`));
  expect(rowLabels(view, 'campus-list-school')).toEqual(SCHOOL_NAMES.map((name) => `開啟${name}`));
  fireEvent.press(view.getByRole('button', { name: '開啟校園地圖' }));
  expect(navigation.navigate).toHaveBeenLastCalledWith('Map', undefined);
  fireEvent.press(view.getByRole('button', { name: '開啟失物招領' }));
  expect(navigation.navigate).toHaveBeenLastCalledWith('PlatformLostFound', undefined);
  for (const name of ['校園餐飲', '社團', '請假']) {
    const tile = view.getByRole('button', { name: `開啟${name}` });
    expect(tile.props.accessibilityHint).toBe('需要連接學校帳號');
    fireEvent.press(tile);
    expect(navigation.navigate).toHaveBeenLastCalledWith('SchoolConnection', { feature: name });
  }
  // The condition lives in the hint, not on the tile.
  expect(view.queryByText('需要連接學校帳號')).toBeNull();
  expect(view.queryByRole('button', { name: '開啟探索' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '開啟全部服務' }));
  expect(navigation.navigate).toHaveBeenLastCalledWith('Explore', undefined);
});

test('search filters services, offers a map search and submits a single match', () => {
  const navigation = nav(SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} />);
  const search = view.getByLabelText('找服務、地點或店家');
  fireEvent.changeText(search, '借書');
  expect(view.getByRole('button', { name: '開啟圖書館' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '開啟公車' })).toBeNull();
  expect(view.getByText(/找到 \d+ 項/)).toBeTruthy();
  fireEvent.press(view.getByTestId('campus-map-search'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('MapV2', { query: '借書', schoolId: 'pu' });
  fireEvent.changeText(search, '社課');
  fireEvent(search, 'submitEditing');
  expect(navigation.navigate).toHaveBeenLastCalledWith('Clubs', undefined);
});

test('a guest search keeps the school connection gate and uses the public map', () => {
  const navigation = nav(GUEST_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} guest />);
  const search = view.getByLabelText('找服務、地點或店家');
  fireEvent.changeText(search, '點餐');
  fireEvent.press(view.getByRole('button', { name: '開啟校園餐飲' }));
  expect(navigation.navigate).toHaveBeenLastCalledWith('SchoolConnection', { feature: '校園餐飲' });
  fireEvent.changeText(search, '理學院');
  fireEvent(search, 'submitEditing');
  expect(navigation.navigate).toHaveBeenLastCalledWith('Map', { query: '理學院', schoolId: 'pu' });
});

test('no match offers clearing the search and the full directory', () => {
  const navigation = nav(SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('找服務、地點或店家'), '沒有這個服務zz');
  expect(view.getByTestId('campus-search-empty')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋' }));
  expect(view.getByLabelText('找服務、地點或店家').props.value).toBe('');
  expect(view.getByRole('button', { name: '開啟圖書館' })).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('找服務、地點或店家'), '沒有這個服務zz');
  fireEvent.press(view.getByRole('button', { name: '查看所有服務' }));
  expect(navigation.navigate).toHaveBeenLastCalledWith('CampusHome', undefined);
});

test('changing campus clears the search', () => {
  const navigation = nav(SCHOOL_ROUTES);
  const view = render(<CampusDirectoryScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('找服務、地點或店家'), 'bus');
  mockSchoolId = 'nthu';
  view.rerender(<CampusDirectoryScreen navigation={navigation} />);
  expect(view.getByLabelText('找服務、地點或店家').props.value).toBe('');
});
