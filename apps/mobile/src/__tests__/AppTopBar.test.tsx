import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AppTopBar, useAppStackChrome } from '../components/AppTopBar';

jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));

let mockUnread = 0;
jest.mock('../state/notifications', () => ({
  useOptionalNotifications: () => ({ unreadCount: mockUnread }),
}));

jest.mock('@expo/vector-icons', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return {
    Ionicons: ({ name }: { name: string }) =>
      mockReact.createElement(MockText, { testID: `icon-${name}` }, name),
  };
});

afterEach(() => {
  mockUnread = 0;
});

describe('AppTopBar (Figma Phone chrome)', () => {
  test('a tab root shows the nuni wordmark, 問 nuni and the bell; no back', () => {
    const onAsk = jest.fn();
    const onNotifications = jest.fn();
    const view = render(
      <AppTopBar leading="brand" onAsk={onAsk} onNotifications={onNotifications} />,
    );
    expect(view.getByTestId('top-bar-wordmark')).toHaveTextContent('nuni');
    expect(view.queryByRole('button', { name: '返回' })).toBeNull();

    fireEvent.press(view.getByRole('button', { name: '問 nuni' }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByRole('button', { name: '通知' }));
    expect(onNotifications).toHaveBeenCalledTimes(1);
  });

  test('a pushed screen shows back instead of the wordmark', () => {
    const onBack = jest.fn();
    const view = render(<AppTopBar leading="back" onBack={onBack} onAsk={jest.fn()} />);
    expect(view.queryByTestId('top-bar-wordmark')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '返回' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('without onAsk there is no 問 nuni pill (the assistant screen itself, sign-in)', () => {
    const view = render(<AppTopBar leading="back" onBack={jest.fn()} onNotifications={jest.fn()} />);
    expect(view.queryByRole('button', { name: '問 nuni' })).toBeNull();
    expect(view.getByRole('button', { name: '通知' })).toBeTruthy();
  });

  test('the bell names unread notifications and caps the badge at 99+', () => {
    const view = render(<AppTopBar leading="brand" onNotifications={jest.fn()} unreadCount={120} />);
    expect(view.getByRole('button', { name: '通知，120 則未讀' })).toBeTruthy();
    // The count is announced on the bell; the badge itself is hidden from screen readers.
    expect(view.getByText('99+', { includeHiddenElements: true })).toBeTruthy();
  });

  test('the 問 nuni pill is not labelled AI and has no caption', () => {
    const view = render(<AppTopBar leading="brand" onAsk={jest.fn()} />);
    const ask = view.getByRole('button', { name: '問 nuni' });
    expect(within(ask).getAllByText(/./).map((node) => node.props.children)).toEqual(['問 nuni']);
    expect(view.queryByText(/AI/)).toBeNull();
  });
});

/* ── Wired into the school stacks ─────────────────────────────── */

const Tabs = createBottomTabNavigator<Record<string, undefined>, undefined>();

function Screen({ route }: { route: { name: string } }) {
  return <Text>{`screen:${route.name}`}</Text>;
}

function makeStack(
  initialRouteName: string,
  screens: Array<{ name: string; headerShown?: boolean; title?: string }>,
) {
  const Stack = createNativeStackNavigator<Record<string, undefined>, undefined>();
  return function ChromeStack() {
    const chrome = useAppStackChrome();
    return (
      <Stack.Navigator
        id={undefined}
        initialRouteName={initialRouteName}
        screenOptions={chrome.screenOptions}
        screenLayout={chrome.screenLayout}
      >
        {screens.map((screen) => (
          <Stack.Screen
            key={screen.name}
            name={screen.name}
            component={Screen}
            options={{ headerShown: screen.headerShown ?? false, title: screen.title }}
          />
        ))}
      </Stack.Navigator>
    );
  };
}

const TodayStack = makeStack('TodayHome', [
  { name: 'TodayHome' },
  { name: '公告總覽', headerShown: true, title: '公告' },
]);
const MessagesStack = makeStack('Inbox', [{ name: 'Inbox' }, { name: 'Notifications' }]);
const AssistantStack = makeStack('AIChat', [{ name: 'AIChat' }]);

function mountApp() {
  const navigation = createNavigationContainerRef<Record<string, undefined>>();
  const view = render(
    <NavigationContainer ref={navigation}>
      <Tabs.Navigator id={undefined} backBehavior="history" screenOptions={{ headerShown: false }}>
        <Tabs.Screen name="Today" component={TodayStack} />
        <Tabs.Screen name="訊息" component={MessagesStack} />
        <Tabs.Screen name="助理" component={AssistantStack} />
      </Tabs.Navigator>
    </NavigationContainer>,
  );
  return { view, navigation };
}

test('tab roots show the wordmark; 問 nuni opens the assistant, which has back and no pill', async () => {
  const { view, navigation } = mountApp();
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
  expect(view.getByTestId('top-bar-wordmark')).toBeTruthy();
  expect(view.queryByRole('button', { name: '返回' })).toBeNull();

  fireEvent.press(view.getByRole('button', { name: '問 nuni' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('AIChat'));
  expect(view.queryByRole('button', { name: '問 nuni' })).toBeNull();
  expect(view.getByRole('button', { name: '通知' })).toBeTruthy();

  fireEvent.press(view.getByRole('button', { name: '返回' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
});

test('the bell opens notifications in 交流 when the current stack has none', async () => {
  mockUnread = 3;
  const { view, navigation } = mountApp();
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
  fireEvent.press(view.getByRole('button', { name: '通知，3 則未讀' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Notifications'));
  const root = navigation.getRootState();
  expect(root.routes[root.index].name).toBe('訊息');
  // Notifications was pushed over the 交流 home, so back returns to Inbox.
  fireEvent.press(view.getByRole('button', { name: '返回' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Inbox'));
});

test('a pushed screen with a native title gets back, the top bar and its page title', async () => {
  const { view, navigation } = mountApp();
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
  act(() => navigation.navigate('Today', { screen: '公告總覽' } as never));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('公告總覽'));
  expect(view.getByRole('header', { name: '公告' })).toBeTruthy();
  expect(view.getByRole('button', { name: '問 nuni' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '返回' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
});
