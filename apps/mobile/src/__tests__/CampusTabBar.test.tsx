import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CampusTabBar } from '../app/CampusTabBar';
import { UnreadMessagingProvider } from '../app/unreadMessagingBadge';
import { getTabsForRole, type AppRole } from '../services/permissions';
import { applyTheme, clearSchoolTheme, createDarkTheme, createLightTheme } from '../ui/theme';

let mockRole: AppRole = 'student';
let mockUnread = 0;
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ tabs: require('../services/permissions').getTabsForRole(mockRole) }),
}));
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: () => mockUnread }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const ROUTE_NAMES = ['Today', 'Nuni', '校園', '學習', '訊息', '我的'];

function renderBar(focused: string) {
  const routes = ROUTE_NAMES.map((name) => ({ key: `${name}-key`, name, params: undefined }));
  const navigation = {
    emit: jest.fn(() => ({ defaultPrevented: false })),
    navigate: jest.fn(),
  };
  const props = {
    state: { index: ROUTE_NAMES.indexOf(focused), routes, key: 'tabs', routeNames: ROUTE_NAMES },
    descriptors: Object.fromEntries(routes.map((route) => [route.key, { options: {} }])),
    navigation,
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
  } as unknown as BottomTabBarProps;
  const view = render(
    <UnreadMessagingProvider>
      <CampusTabBar {...props} />
    </UnreadMessagingProvider>,
  );
  return { view, navigation };
}

beforeEach(() => {
  mockRole = 'student';
  mockUnread = 0;
  clearSchoolTheme();
  applyTheme('light');
});
afterEach(() => act(() => applyTheme('light')));

test.each(['student', 'teacher', 'staff', 'admin', 'vendor'] as const)(
  '%s 的分頁列只顯示 今天｜nuni｜我，其他 route 不出現在分頁列',
  (role) => {
    mockRole = role;
    const { view } = renderBar('Nuni');
    const tabs = view.getAllByRole('tab');
    expect(tabs.map((tab) => tab.props.testID)).toEqual(['tab-Today', 'tab-Nuni', 'tab-我的']);
    expect(view.getByRole('tab', { name: 'nuni 對話' })).toHaveAccessibilityState({ selected: true });
    for (const hidden of ['tab-校園', 'tab-學習', 'tab-訊息']) expect(view.queryByTestId(hidden)).toBeNull();
    expect(getTabsForRole(role).length).toBeGreaterThan(3);
  },
);

test('在收進「我」的應用時以「我」標示位置，點「我」回到應用清單', () => {
  const { view, navigation } = renderBar('學習');
  const me = view.getByTestId('tab-我的');
  expect(me).toHaveAccessibilityState({ selected: true });
  expect(view.getByTestId('tab-Nuni')).not.toHaveAccessibilityState({ selected: true });
  fireEvent.press(me);
  expect(navigation.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'tabPress', target: '我的-key' }));
  expect(navigation.navigate).toHaveBeenCalledWith('我的');
});

test('已在目前分頁時再點不會重新導頁', () => {
  const { view, navigation } = renderBar('Today');
  fireEvent.press(view.getByTestId('tab-Today'));
  expect(navigation.emit).toHaveBeenCalledTimes(1);
  expect(navigation.navigate).not.toHaveBeenCalled();
  fireEvent.press(view.getByTestId('tab-Nuni'));
  expect(navigation.navigate).toHaveBeenCalledWith('Nuni');
});

test('未讀私訊數移到「我」，讀屏一起念出', () => {
  mockUnread = 3;
  const { view } = renderBar('Nuni');
  expect(view.getByRole('tab', { name: '我，3 則未讀訊息' })).toBeTruthy();
  expect(view.getByTestId('tab-unread-badge', { includeHiddenElements: true })).toBeTruthy();
  expect(view.getByText('3', { includeHiddenElements: true })).toBeTruthy();
});

test('超過 99 則顯示 99+；沒有未讀時不顯示徽章', () => {
  mockUnread = 120;
  const many = renderBar('Nuni');
  expect(many.view.getByText('99+', { includeHiddenElements: true })).toBeTruthy();
  many.view.unmount();
  mockUnread = 0;
  const none = renderBar('Nuni');
  expect(none.view.queryByTestId('tab-unread-badge', { includeHiddenElements: true })).toBeNull();
  expect(none.view.getByRole('tab', { name: '我' })).toBeTruthy();
});

test('分頁列採單色：選取的文字用主文字色，不用品牌綠', () => {
  const { view } = renderBar('Today');
  expect(view.getByText('今天')).toHaveStyle({ color: createLightTheme().colors.text });
  expect(view.getByText('我')).toHaveStyle({ color: createLightTheme().colors.textSecondary });
  act(() => applyTheme('dark'));
  expect(view.getByText('今天')).toHaveStyle({ color: createDarkTheme().colors.text });
  expect(view.getByTestId('campus-tab-bar')).toHaveStyle({ backgroundColor: createDarkTheme().colors.bg });
});
