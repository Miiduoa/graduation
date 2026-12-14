import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Animated } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CampusTabBarView, homeScreenForTab, type CampusTabItem } from '../app/CampusTabBar';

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

// The unread-messages badge lives on the 交流 tab; the bar itself is tested in isolation from permissions.
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ tabs: [] }) }));
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: () => 0 }));

// Figma 2026-12: 今天｜課務｜校園｜交流｜我的 (route keys 學習＝課務, 訊息＝交流).
const TABS: CampusTabItem[] = [
  { key: 'Today', label: '今天', icon: 'ic_tab_today' },
  { key: '學習', label: '課務', icon: 'ic_tab_study' },
  { key: '校園', label: '校園', icon: 'ic_tab_campus' },
  { key: '訊息', label: '交流', icon: 'ic_tab_messages' },
  { key: '我的', label: '我的', icon: 'ic_profile' },
];

function makeProps(
  index: number,
  options: {
    prevent?: boolean;
    tabState?: Record<string, { key?: string; index?: number; routes: Array<{ name: string }> }>;
  } = {},
) {
  const routes = TABS.map((tab) => ({
    key: `${tab.key}-key`,
    name: tab.key,
    state: options.tabState?.[tab.key],
  }));
  const navigation = {
    emit: jest.fn(() => ({ defaultPrevented: options.prevent === true })),
    navigate: jest.fn(),
    dispatch: jest.fn(),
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
    'home-outline',
  );
  expect(within(view.getByTestId('tab-校園')).getByTestId('tab-icon')).toHaveTextContent(
    'grid-outline',
  );
  expect(within(view.getByTestId('tab-訊息')).getByTestId('tab-icon')).toHaveTextContent(
    'chatbubble-ellipses-outline',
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

test('shows five tabs and no assistant tab: 問 nuni lives in the top bar', () => {
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  expect(view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual([
    '今天',
    '課務',
    '校園',
    '交流',
    '我的',
  ]);
  expect(view.queryByText('助理')).toBeNull();
});

test('names unread messages on 交流 and caps the badge at 99+', () => {
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={120} />);
  expect(view.getByRole('tab', { name: '交流，120 則未讀訊息' })).toBeTruthy();
  expect(view.getByRole('tab', { name: '我的' })).toBeTruthy();
  expect(within(view.getByTestId('tab-訊息')).getByTestId('tab-unread-badge')).toBeTruthy();
  expect(view.getByText('99+')).toBeTruthy();

  view.rerender(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  expect(view.getByRole('tab', { name: '交流' })).toBeTruthy();
  expect(view.queryByTestId('tab-unread-badge')).toBeNull();
});

test('each tab names its stack home for a first visit', () => {
  expect(homeScreenForTab('Today')).toBe('TodayHome');
  expect(homeScreenForTab('學習')).toBe('LearnHome');
  expect(homeScreenForTab('我的')).toBe('MeHome');
  expect(homeScreenForTab('訊息')).toBe('ConnectHome');
  expect(homeScreenForTab('校園')).toBe('CampusDirectory');
  expect(homeScreenForTab('助理')).toBe('AIChat');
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
  expect(navigation.navigate).toHaveBeenCalledWith('學習', { screen: 'LearnHome' });
  expect(mockSelection).toHaveBeenCalledTimes(1);
});

test('first visit to 我的 opens MeHome', () => {
  const { props, navigation } = makeProps(2);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  fireEvent.press(view.getByRole('tab', { name: '我的' }));
  expect(navigation.navigate).toHaveBeenCalledWith('我的', { screen: 'MeHome' });
});

test('returning to 我的 after MeHome was opened restores the existing stack', () => {
  const { props, navigation } = makeProps(0, {
    tabState: { 我的: { routes: [{ name: 'MeHome' }, { name: 'Settings' }] } },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  fireEvent.press(view.getByRole('tab', { name: '我的' }));
  expect(navigation.navigate).toHaveBeenCalledWith('我的');
  expect(navigation.navigate).not.toHaveBeenCalledWith('我的', { screen: 'MeHome' });
});

test('我的 whose only stack is 訊息 still opens MeHome on the tab press', () => {
  const { props, navigation } = makeProps(2, {
    tabState: { 我的: { routes: [{ name: '訊息' }] } },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  fireEvent.press(view.getByRole('tab', { name: '我的' }));
  expect(navigation.navigate).toHaveBeenCalledWith('我的', { screen: 'MeHome' });
});

test('a deep link that opened only a 校園 child screen does not steal the tab home', () => {
  const { props, navigation } = makeProps(0, {
    tabState: { 校園: { routes: [{ name: 'Dormitory' }] } },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);

  fireEvent.press(view.getByRole('tab', { name: '校園' }));
  expect(navigation.navigate).toHaveBeenCalledWith('校園', { screen: 'CampusDirectory' });
});

test('the selected tab sits on a soft-green pill, not a hairline', () => {
  const { props } = makeProps(1);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  act(() => layoutTabs(view));
  const pill = view.getByTestId('tab-indicator', { includeHiddenElements: true });
  expect(pill).toHaveStyle({ borderRadius: 16, width: 60, height: 50 });
});

test('while the hidden assistant route is focused no tab is selected', () => {
  const { props } = makeProps(0);
  const routes = [
    ...(props.state.routes as Array<{ key: string; name: string }>),
    { key: '助理-key', name: '助理' },
  ];
  const withAssistant = {
    ...props,
    state: { ...props.state, routes, index: routes.length - 1 },
    descriptors: { ...props.descriptors, '助理-key': { options: {} } },
  } as unknown as BottomTabBarProps;
  const view = render(<CampusTabBarView {...withAssistant} tabs={TABS} unreadMessages={0} />);
  expect(view.getAllByRole('tab')).toHaveLength(5);
  view.getAllByRole('tab').forEach((tab) => {
    expect(tab).not.toHaveAccessibilityState({ selected: true });
  });
  expect(view.queryByTestId('tab-indicator', { includeHiddenElements: true })).toBeNull();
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

test('pressing 課務 on a screen above its home pops back to 課務 home', () => {
  const { props, navigation } = makeProps(1, {
    tabState: {
      學習: {
        key: 'learn-stack',
        index: 2,
        routes: [{ name: 'LearnHome' }, { name: 'CourseHub' }, { name: 'PersonalCalendar' }],
      },
    },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  expect(navigation.dispatch).toHaveBeenCalledWith({
    type: 'POP_TO',
    payload: { name: 'LearnHome', params: undefined, merge: undefined },
    target: 'learn-stack',
  });
  expect(navigation.navigate).not.toHaveBeenCalled();
  expect(mockSelection).not.toHaveBeenCalled();
});

test('pressing 課務 when a cross-tab jump left only a child screen resets the tab to its home', () => {
  const { props, navigation } = makeProps(1, {
    tabState: { 學習: { key: 'learn-stack', index: 0, routes: [{ name: 'PersonalCalendar' }] } },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  expect(navigation.dispatch).toHaveBeenCalledWith({
    type: 'RESET',
    payload: { index: 0, routes: [{ name: 'LearnHome' }] },
    target: 'learn-stack',
  });
});

test('pressing the selected tab while already on its home leaves the stack alone', () => {
  const { props, navigation } = makeProps(1, {
    tabState: { 學習: { key: 'learn-stack', index: 0, routes: [{ name: 'LearnHome' }] } },
  });
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  expect(navigation.dispatch).not.toHaveBeenCalled();
  expect(navigation.navigate).not.toHaveBeenCalled();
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
    // Tab 3 at x 200, width 100 → centred 60dp pill at 220.
    expect.objectContaining({ toValue: 220, stiffness: 632, damping: 50, useNativeDriver: true }),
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
  expect(view.getAllByRole('tab')).toHaveLength(4);
  expect(view.queryByText('課務', { exact: true })).toBeNull();
});

test('tabs do not scale on press: switching is a 100+-times-a-day action', () => {
  const timing = jest.spyOn(Animated, 'timing');
  const { props } = makeProps(0);
  const view = render(<CampusTabBarView {...props} tabs={TABS} unreadMessages={0} />);
  fireEvent(view.getByRole('tab', { name: '課務' }), 'pressIn', {});
  expect(timing).not.toHaveBeenCalled();
});
