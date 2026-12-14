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

test('交流首頁照 Figma M31：校園／社團／訊息、貼文、發布貼文與社群服務，不顯示說明文字', () => {
  const navigate = jest.fn();
  const view = render(
    <MessagesLandingScreen
      navigation={{
        navigate,
        getState: () => ({ routeNames: ['ConnectHome', 'ConnectServices', 'Inbox', 'Dms', 'Clubs', 'PostCompose'] }),
      }}
    />,
  );
  const tabs = view.getByTestId('community-tabs');
  expect(tabs.props.accessibilityLabel).toBe('社群分類');
  expect(view.getByRole('tab', { name: '校園' })).toHaveAccessibilityState({ selected: true });
  expect(view.getByText('feed:campus')).toBeTruthy();
  expect(view.queryByRole('tab', { name: '跨校' })).toBeNull();
  expect(view.queryByRole('tab', { name: '追蹤' })).toBeNull();
  expect(view.queryByText('動態 · 看板 · 即時 · 學伴')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '訊息，2 則未讀' }));
  expect(navigate).toHaveBeenCalledWith('Dms', undefined);
  fireEvent.press(view.getByRole('tab', { name: '社團' }));
  expect(navigate).toHaveBeenCalledWith('Clubs', undefined);
  expect(view.getByRole('tab', { name: '校園' })).toHaveAccessibilityState({ selected: true });
  fireEvent.press(view.getByRole('button', { name: '發布貼文' }));
  expect(navigate).toHaveBeenCalledWith('PostCompose', undefined);
  fireEvent.press(view.getByRole('button', { name: '限時動態與社群服務' }));
  expect(navigate).toHaveBeenCalledWith('ConnectServices', undefined);
});

test('舊連結的追蹤／跨校仍在交流首頁開啟，並可回到校園貼文', () => {
  const setParams = jest.fn();
  const navigation = { navigate: jest.fn(), setParams };
  const view = render(
    <MessagesLandingScreen navigation={navigation} route={{ name: 'ConnectHome', params: { tab: 'following' } }} />,
  );
  expect(view.getByRole('header', { name: '追蹤的動態' })).toBeTruthy();
  expect(view.getByText('feed:following')).toBeTruthy();
  expect(setParams).toHaveBeenCalledWith({ tab: undefined });
  fireEvent.press(view.getByRole('button', { name: '追蹤的動態，校園貼文' }));
  expect(view.getByText('feed:campus')).toBeTruthy();
  expect(view.queryByRole('header', { name: '追蹤的動態' })).toBeNull();

  view.rerender(
    <MessagesLandingScreen navigation={navigation} route={{ name: 'ConnectHome', params: { tab: 'public' } }} />,
  );
  expect(view.getByRole('header', { name: '跨校交流' })).toBeTruthy();
  expect(view.getByText('feed:public')).toBeTruthy();
  expect(view.getByRole('button', { name: '跨校發表（網頁）' })).toBeTruthy();
});

test.each([
  ['following', '追蹤的動態', 'feed:following'],
  ['public', '跨校交流', 'feed:public'],
] as const)('從 %s 動態按上方「校園」回到校園貼文，選取狀態跟著內容', (tab, heading, feed) => {
  const navigate = jest.fn();
  const navigation = {
    navigate,
    setParams: jest.fn(),
    getState: () => ({ routeNames: ['ConnectHome', 'ConnectServices', 'Inbox', 'Dms', 'Clubs', 'PostCompose'] }),
  };
  const view = render(
    <MessagesLandingScreen navigation={navigation} route={{ name: 'ConnectHome', params: { tab } }} />,
  );
  expect(view.getByText(feed)).toBeTruthy();
  expect(view.getByRole('tab', { name: '校園' })).toHaveAccessibilityState({ selected: false });
  fireEvent.press(view.getByRole('tab', { name: '校園' }));
  expect(view.getByText('feed:campus')).toBeTruthy();
  expect(view.queryByRole('header', { name: heading })).toBeNull();
  expect(view.getByRole('tab', { name: '校園' })).toHaveAccessibilityState({ selected: true });
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('tab', { name: '社團' }));
  expect(navigate).toHaveBeenCalledWith('Clubs', undefined);
  fireEvent.press(view.getByRole('tab', { name: /^訊息/ }));
  expect(navigation.setParams).toHaveBeenCalledWith({ tab: undefined });
  expect(navigate).toHaveBeenCalledWith('Dms', undefined);

  // setParams cleared the link; the same link again opens that feed again.
  view.rerender(<MessagesLandingScreen navigation={navigation} route={{ name: 'ConnectHome', params: {} }} />);
  expect(view.getByText('feed:campus')).toBeTruthy();
  view.rerender(
    <MessagesLandingScreen navigation={navigation} route={{ name: 'ConnectHome', params: { tab } }} />,
  );
  expect(view.getByText(feed)).toBeTruthy();
  expect(view.getByRole('tab', { name: '校園' })).toHaveAccessibilityState({ selected: false });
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
