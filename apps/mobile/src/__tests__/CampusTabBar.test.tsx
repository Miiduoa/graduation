import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Animated } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CampusTabBarView, type CampusTabItem } from '../app/CampusTabBar';

let mockReducedMotion = false;
jest.mock('../hooks/useReducedMotion', () => ({
  useReducedMotion: () => mockReducedMotion,
}));

const mockSelection = jest.fn();
jest.mock('../ui/haptics', () => ({
  useHaptics: () => ({ enabled: true, selection: mockSelection }),
}));

jest.mock('@expo/vector-icons', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return {
    Ionicons: ({ name }: { name: string }) =>
      mockReact.createElement(MockText, { testID: 'tab-icon' }, name),
  };
});

// Messages used by tabsWithMessages; the bar itself is tested in isolation from permissions.
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ tabs: [] }) }));
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: () => 0 }));

const TABS: CampusTabItem[] = [
  { key: 'Today', label: '今天', icon: 'ic_tab_today' },
  { key: '學習', label: '課務', icon: 'ic_tab_study' },
  { key: '訊息', label: '交流', icon: 'ic_tab_messages' },
];

function makeProps(index: number, options: { prevent?: boolean } = {}) {
  const routes = TABS.map((tab) => ({ key: `${tab.key}-key`, name: tab.key }));
  const navigation = {
    emit: jest.fn(() => ({ defaultPrevented: options.prevent === true })),
    navigate: jest.fn(),
  };
  const descriptors = Object.fromEntries(routes.map((route) => [route.key, { options: {} }]));
  return {
    navigation,
    props: {
      state: { index, routes, key: 'tabs', routeNames: routes.map((r) => r.name), type: 'tab' },
      descriptors,
      navigation,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    } as unknown as BottomTabBarProps,
  };
}

function layoutTabs(view: ReturnType<typeof render>) {
  TABS.forEach((tab, index) => {
    fireEvent(view.getByTestId(`tab-${tab.key}`), 'layout', {
      nativeEvent: { layout: { x: index * 100, y: 0, width: 100, height: 52 } },
    });
  });
}

beforeEach(() => {
  mockReducedMotion = false;
  mockSelection.mockClear();
});
afterEach(() => jest.restoreAllMocks());

test('exposes a tab list with one selected tab and a filled icon for it', () => {
  const { props } = makeProps(1);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  expect(view.UNSAFE_getByProps({ accessibilityRole: 'tablist' })).toBeTruthy();
  const study = view.getByRole('tab', { name: '課務' });
  expect(study).toHaveAccessibilityState({ selected: true });
  expect(view.getByRole('tab', { name: '今天' })).not.toHaveAccessibilityState({ selected: true });

  expect(within(view.getByTestId('tab-學習')).getByTestId('tab-icon')).toHaveTextContent(
    /^school$/,
  );
  expect(within(view.getByTestId('tab-Today')).getByTestId('tab-icon')).toHaveTextContent(
    'calendar-outline',
  );

  // Labels keep one weight and grow at most 1.3× so the bar never covers content.
  const labels = TABS.map((tab) => view.getByText(tab.label));
  labels.forEach((label) => {
    expect(label.props.maxFontSizeMultiplier).toBe(1.3);
    expect(label).toHaveStyle({ fontWeight: '500' });
  });
});

test('the production Today route keeps testID tab-Today rather than a Chinese label id', () => {
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  expect(view.getByTestId('tab-Today')).toBeTruthy();
  expect(view.queryByTestId('tab-今天')).toBeNull();
});

test('names unread messages in the tab and caps the badge at 99+', () => {
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={120} />);
  expect(view.getByRole('tab', { name: '交流，120 則未讀訊息' })).toBeTruthy();
  expect(view.getByTestId('tab-unread-badge')).toBeTruthy();
  expect(view.getByText('99+')).toBeTruthy();

  view.rerender(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  expect(view.getByRole('tab', { name: '交流' })).toBeTruthy();
  expect(view.queryByTestId('tab-unread-badge')).toBeNull();
});

test('switching tabs emits tabPress, navigates and plays one selection haptic', () => {
  const { props, navigation } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  expect(navigation.emit).toHaveBeenCalledWith({
    type: 'tabPress',
    target: '學習-key',
    canPreventDefault: true,
  });
  expect(navigation.navigate).toHaveBeenCalledWith('學習');
  expect(mockSelection).toHaveBeenCalledTimes(1);
});

test('pressing the selected tab or a prevented press does not navigate or buzz', () => {
  const selected = makeProps(0);
  const view = render(<CampusTabBarView {...selected.props} tabs={TABS} unreadMessages={0} />);
  fireEvent.press(view.getByRole('tab', { name: '今天' }));
  // The navigator still hears it (scroll-to-top, refresh).
  expect(selected.navigation.emit).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'tabPress' }),
  );
  expect(selected.navigation.navigate).not.toHaveBeenCalled();

  const prevented = makeProps(0, { prevent: true });
  view.rerender(<CampusTabBarView {...prevented.props} tabs={TABS} unreadMessages={0} />);
  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  expect(prevented.navigation.navigate).not.toHaveBeenCalled();
  expect(mockSelection).not.toHaveBeenCalled();

  fireEvent(view.getByRole('tab', { name: '課務' }), 'longPress');
  expect(prevented.navigation.emit).toHaveBeenCalledWith({
    type: 'tabLongPress',
    target: '學習-key',
  });
});

test('the indicator is placed directly, then springs only when the tab changes', () => {
  const spring = jest.spyOn(Animated, 'spring');
  const first = makeProps(0);
  const view = render(<CampusTabBarView {...first.props} tabs={TABS} unreadMessages={0} />);
  act(() => layoutTabs(view));
  const indicator = view.getByTestId('tab-indicator', { includeHiddenElements: true });
  expect(indicator.props.accessibilityElementsHidden).toBe(true);
  expect(spring).not.toHaveBeenCalled();

  const next = makeProps(2);
  view.rerender(<CampusTabBarView {...next.props} tabs={TABS} unreadMessages={0} />);
  expect(spring).toHaveBeenCalledWith(
    expect.anything(),
    // Tab 3 at x 200, width 100 → centred 24dp indicator at 238.
    expect.objectContaining({ toValue: 238, stiffness: 632, damping: 50, useNativeDriver: true }),
  );
});

test('with reduced motion the indicator moves without a spring', () => {
  mockReducedMotion = true;
  const spring = jest.spyOn(Animated, 'spring');
  const first = makeProps(0);
  const view = render(<CampusTabBarView {...first.props} tabs={TABS} unreadMessages={0} />);
  act(() => layoutTabs(view));
  view.rerender(<CampusTabBarView {...makeProps(1).props} tabs={TABS} unreadMessages={3} />);
  expect(spring).not.toHaveBeenCalled();
  expect(view.getByTestId('tab-indicator', { includeHiddenElements: true })).toBeTruthy();
});

test('renders only tabs the role can use', () => {
  const { props } = makeProps(0);
  const view = render(
    <CampusTabBarView
      {...props}
      tabs={TABS.filter((tab) => tab.key !== '學習')}
      unreadMessages={0}
    />,
  );
  expect(view.queryByTestId('tab-學習')).toBeNull();
  expect(view.queryByTestId('tab-Today')).toBeTruthy();
  expect(view.getAllByRole('tab')).toHaveLength(2);
  expect(view.queryByText('課務', { exact: true })).toBeNull();
});

test('tabs do not scale on press: switching is a 100+-times-a-day action', () => {
  const timing = jest.spyOn(Animated, 'timing');
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  fireEvent(view.getByRole('tab', { name: '課務' }), 'pressIn', {});
  expect(timing).not.toHaveBeenCalled();
});

test('maps navigator routes to shell tabs for the public shell (own testID prefix, no unread)', () => {
  const routes = [
    { key: 'PublicToday-key', name: 'PublicToday' },
    { key: 'PublicConnect-key', name: 'PublicConnect' },
    { key: 'Hidden-key', name: 'Hidden' },
  ];
  const navigation = { emit: jest.fn(() => ({ defaultPrevented: false })), navigate: jest.fn() };
  const props = {
    state: { index: 0, routes, key: 'tabs', routeNames: routes.map((r) => r.name), type: 'tab' },
    descriptors: Object.fromEntries(routes.map((route) => [route.key, { options: {} }])),
    navigation,
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
  } as unknown as BottomTabBarProps;
  const shellTabOf = (name: string) =>
    ({ PublicToday: 'Today', PublicConnect: '訊息' } as Record<string, string>)[name] ?? null;
  const view = render(
    <CampusTabBarView {...props} tabs={TABS} shellTabOf={shellTabOf} testIDPrefix="public-tab-" />,
  );
  expect(view.getAllByRole('tab')).toHaveLength(2);
  expect(view.getByTestId('public-tab-Today')).toHaveAccessibilityState({ selected: true });
  expect(view.queryByTestId('tab-unread-badge')).toBeNull();
  fireEvent.press(view.getByTestId('public-tab-訊息'));
  expect(navigation.navigate).toHaveBeenCalledWith('PublicConnect');
});

test('campusTabBarHeight matches the bar: tab row capped at 1.3× text, inset padding and hairline', () => {
  const { campusTabBarHeight } =
    require('../app/CampusTabBar') as typeof import('../app/CampusTabBar');
  const { StyleSheet } = require('react-native') as typeof import('react-native');
  // Default text: the 52 dp touch target wins; no home indicator keeps a 4 dp minimum.
  expect(campusTabBarHeight(1, 0)).toBe(52 + 4 + StyleSheet.hairlineWidth);
  // A home indicator replaces the minimum padding.
  expect(campusTabBarHeight(1, 34)).toBe(52 + 34 + StyleSheet.hairlineWidth);
  // Larger text grows the label line only up to the chrome cap (1.3×).
  const capped = campusTabBarHeight(1.3, 34);
  expect(capped).toBeGreaterThan(campusTabBarHeight(1, 34));
  expect(campusTabBarHeight(3, 34)).toBe(capped);
  // Nonsense font scales fall back to 1.
  expect(campusTabBarHeight(0, 0)).toBe(campusTabBarHeight(1, 0));
});
