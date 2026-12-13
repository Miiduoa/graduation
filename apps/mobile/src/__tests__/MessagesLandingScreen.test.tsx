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

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' }, selectionReady: true }) }));
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: () => 2 }));
jest.mock('../screens/social/CampusFeedSection', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CampusFeedSection: ({ mode }: { mode: string }) => React.createElement(Text, null, `feed:${mode}`),
  };
});

jest.mock('../screens/social/PublicSocialFeed', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    openPublicSocial: jest.fn(),
    PublicSocialFeed: () => React.createElement(Text, null, 'feed:public'),
  };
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

test('交流首頁提供發表、訊息、分頁與社團／朋友入口，不顯示說明文字', () => {
  const navigate = jest.fn();
  const view = render(
    <MessagesLandingScreen
      navigation={{
        navigate,
        getState: () => ({ routeNames: ['ConnectHome', 'Inbox', 'Dms'] }),
      }}
    />,
  );
  expect(view.getByText('feed:campus')).toBeTruthy();
  expect(view.getByLabelText('訊息，2 則未讀')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '跨校' }));
  expect(view.getByText('feed:public')).toBeTruthy();
  expect(view.queryByText('跨校交流尚未在 App 開放')).toBeNull();
  expect(view.getByLabelText('跨校發表（網頁）')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '追蹤' }));
  expect(view.getByText('feed:following')).toBeTruthy();
  expect(view.getByTestId('community-clubs')).toBeTruthy();
  expect(view.getByTestId('community-friends')).toBeTruthy();
  expect(view.queryByText('動態 · 看板 · 即時 · 學伴')).toBeNull();
  fireEvent.press(view.getByTestId('community-messages'));
  expect(navigate).toHaveBeenCalledWith('Dms', undefined);
});

test('收件匣只在前一分頁停在我的首頁時顯示跨分頁返回', () => {
  const goBack = jest.fn();
  const fromTab = (previous: string, page: string) =>
    meHomePopFromMessages({
      getParent: () => ({
        canGoBack: () => true,
        goBack,
        getState: () => ({
          type: 'tab',
          history: [{ type: 'route', key: previous }, { type: 'route', key: 'connect' }],
          routes: [
            { key: 'campus', name: '校園' },
            { key: 'me', name: '我的', state: { index: 0, routes: [{ name: page }] } },
            { key: 'connect', name: '訊息' },
          ],
        }),
      }),
    });
  expect(fromTab('campus', 'MeHome')).toBeNull();
  expect(fromTab('me', 'Settings')).toBeNull();
  fromTab('me', 'MeHome')?.();
  expect(goBack).toHaveBeenCalledTimes(1);
});
