import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  meHomePopFromMessages,
  MessagesLandingScreen,
} from '../screens/MessagesLandingScreen';

jest.mock('../screens/DmsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, DmsScreen: () => React.createElement(Text, null, 'DmsScreen') };
});

test('meHomePopFromMessages 只在父堆疊仍有 MeHome 且可返回時提供 pop', () => {
  const goBack = jest.fn();
  expect(meHomePopFromMessages(undefined)).toBeNull();
  expect(meHomePopFromMessages({ getParent: () => undefined })).toBeNull();
  expect(
    meHomePopFromMessages({
      getParent: () => ({
        canGoBack: () => true,
        goBack,
        getState: () => ({ routes: [{ name: '訊息' }] }),
      }),
    }),
  ).toBeNull();
  expect(
    meHomePopFromMessages({
      getParent: () => ({
        canGoBack: () => false,
        goBack,
        getState: () => ({ routes: [{ name: 'MeHome' }, { name: '訊息' }] }),
      }),
    }),
  ).toBeNull();
  const pop = meHomePopFromMessages({
    getParent: () => ({
      canGoBack: () => true,
      goBack,
      getState: () => ({ routes: [{ name: 'MeHome' }, { name: '訊息' }] }),
    }),
  });
  expect(pop).toEqual(expect.any(Function));
  pop?.();
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('父堆疊可返回 MeHome 時顯示返回並交給父堆疊', () => {
  const goBack = jest.fn();
  const view = render(
    <MessagesLandingScreen
      navigation={{
        navigate: jest.fn(),
        getParent: () => ({
          canGoBack: () => true,
          goBack,
          getState: () => ({ routes: [{ name: 'MeHome' }, { name: '訊息' }] }),
        }),
      }}
    />,
  );
  expect(view.getByRole('header', { name: '交流' })).toBeTruthy();
  fireEvent.press(view.getByTestId('messages-back'));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('沒有 MeHome 返回路徑時不顯示返回', () => {
  const view = render(<MessagesLandingScreen navigation={{ navigate: jest.fn() }} />);
  expect(view.getByRole('header', { name: '交流' })).toBeTruthy();
  expect(view.queryByTestId('messages-back')).toBeNull();
});
