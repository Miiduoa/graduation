import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { NuniError } from '@campus/shared/src/nuni';
import { PublicSocialFeed } from '../screens/social/PublicSocialFeed';

const mockRequest = jest.fn();
const mockSession = {
  session: { platformAccountId: 'id', context: 'context' },
  pendingLogout: false,
  request: mockRequest,
  isSessionCurrent: (account: string, context: string) =>
    account === mockSession.session.platformAccountId && context === mockSession.session.context,
};
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => mockSession }));
const post = {
  tenantId: 'pu',
  tenantName: '靜宜',
  communityId: 'board',
  communityName: '交流',
  id: 'one',
  author: { displayName: '同學', isSelf: false },
  text: '分享活動',
  version: 1,
  publishedAt: '2026-05-21T04:00:00.000Z',
};
beforeEach(() => {
  mockRequest.mockReset();
  mockSession.session = { platformAccountId: 'id', context: 'context' };
  mockSession.pendingLogout = false;
});
const feed = () => <PublicSocialFeed onCampus={jest.fn()} />;

it('reads only platform public posts, paginates and deduplicates by school, board and post', async () => {
  mockRequest
    .mockResolvedValueOnce({ items: [post], nextCursor: 'next' })
    .mockResolvedValueOnce({
      items: [post, { ...post, tenantId: 'other', tenantName: '外校', text: '跨校活動' }],
      nextCursor: null,
    });
  const view = render(feed());
  expect(await view.findByText('分享活動')).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledWith('social/feed', 'context', undefined, undefined, {
    limit: '20',
  });
  fireEvent.press(view.getByText('載入更多'));
  expect(await view.findByText('跨校活動')).toBeTruthy();
  expect(mockRequest).toHaveBeenLastCalledWith('social/feed', 'context', undefined, undefined, {
    cursor: 'next',
    limit: '20',
  });
  expect(view.getAllByText('分享活動')).toHaveLength(1);
  expect(view.queryByText('載入更多')).toBeNull();
});

it('discards late results from the previous account and unmounts when signing out', async () => {
  let finish!: (value: unknown) => void;
  mockRequest
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  const view = render(feed());
  mockSession.session = { platformAccountId: 'other', context: 'new' };
  view.rerender(feed());
  expect(await view.findByText('目前沒有公開貼文。')).toBeTruthy();
  await act(async () => finish({ items: [post], nextCursor: null }));
  expect(view.queryByText('分享活動')).toBeNull();
  mockSession.pendingLogout = true;
  view.rerender(feed());
  expect(view.getByText('正在確認登入狀態…')).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it('hides earlier posts if permission is withdrawn and offers the public website', async () => {
  mockRequest
    .mockResolvedValueOnce({ items: [post], nextCursor: 'next' })
    .mockRejectedValueOnce(new NuniError(403, 'FORBIDDEN'))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const view = render(feed());
  fireEvent.press(await view.findByText('載入更多'));
  expect(await view.findByText(/目前沒有瀏覽權限/)).toBeTruthy();
  expect(view.queryByText('分享活動')).toBeNull();
  fireEvent.press(view.getByText('開啟跨校交流網頁'));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/social');
  open.mockRestore();
  fireEvent.press(view.getByText('重試'));
  expect(await view.findByText('目前沒有公開貼文。')).toBeTruthy();
});
