import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { AppTopBar } from '../components/AppTopBar';
import { NuniShell } from '../components/NuniShell';

jest.mock('@expo/vector-icons', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return {
    Ionicons: ({ name }: { name: string }) =>
      mockReact.createElement(MockText, { testID: `icon-${name}` }, name),
  };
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
    fireEvent.press(view.getByRole('button', { name: '開啟通知' }));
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
    expect(view.getByRole('button', { name: '開啟通知' })).toBeTruthy();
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

test('school navigation uses a single top bar for notifications and assistant return', () => {
  const onAsk = jest.fn();
  const onNotifications = jest.fn();
  const shell = (asking: boolean) => (
    <NuniShell {...{ asking, onAsk, onNotifications }} unreadCount={3}>
      <Text>課務</Text>
    </NuniShell>
  );
  const view = render(shell(false));
  expect(view.getAllByTestId('app-top-bar')).toHaveLength(1);
  fireEvent.press(view.getByTestId('nuni-ask'));
  expect(onAsk).toHaveBeenCalledTimes(1);
  view.rerender(shell(true));
  expect(view.queryByRole('button', { name: '問 nuni' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '關閉問 nuni' }));
  expect(onAsk).toHaveBeenCalledTimes(2);
  fireEvent.press(view.getByRole('button', { name: '通知，3 則未讀' }));
  expect(onNotifications).toHaveBeenCalledTimes(1);
  expect(view.getByText('課務')).toBeTruthy();
});

test('a guest never sees a school unread count after switching sessions', () => {
  const view = render(
    <NuniShell guest asking={false} onAsk={jest.fn()} onNotifications={jest.fn()} unreadCount={3}>
      <Text>今天</Text>
    </NuniShell>,
  );
  expect(view.getByTestId('public-nuni-notifications')).toHaveAccessibleName('開啟通知');
  expect(view.queryByTestId('top-bar-unread', { includeHiddenElements: true })).toBeNull();
});
