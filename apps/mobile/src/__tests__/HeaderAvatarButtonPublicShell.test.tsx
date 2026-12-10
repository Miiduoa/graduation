import React from 'react';
import { View } from 'react-native';
import { cleanup, fireEvent, render } from '@testing-library/react-native';
import { HeaderAvatarButton } from '../components/HeaderAvatarButton';
import { headerDrawer } from '../components/HeaderDrawer';

const mockNavigate = jest.fn();
let mockRouteNames: string[] = [];
let mockReady = true;

jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: null, profile: null }),
}));
jest.mock('../state/notifications', () => ({ useOptionalNotifications: () => null }));
jest.mock('../app/publicNavigation', () => ({
  isPublicNavigationReady: () => mockReady,
  publicNavigationRef: {
    getRootState: () => ({ routeNames: mockRouteNames }),
    navigate: (...args: unknown[]) => mockNavigate(...args),
  },
}));

afterEach(() => {
  cleanup();
  mockNavigate.mockReset();
  mockRouteNames = [];
  mockReady = true;
});

// 公開殼層沒有掛抽屜：頭像不能再是按了沒反應的按鈕，也不能把抽屜狀態設成開啟。
test('公開殼層的頭像改去「我的」分頁，不打開不存在的抽屜', () => {
  mockRouteNames = ['PublicToday', 'PublicExplore', 'PublicLearn', 'PublicConnect', 'PublicMe'];
  const view = render(
    <View>
      <HeaderAvatarButton />
    </View>,
  );
  fireEvent.press(view.getByRole('button', { name: '前往我的' }));
  expect(mockNavigate).toHaveBeenCalledWith('PublicMe');
  expect(headerDrawer.isOpen()).toBe(false);
});

test.each([
  ['公開導覽尚未就緒', false, ['PublicMe']],
  ['公開導覽不是分頁殼層', true, ['LoginLanding']],
])('%s時不導覽', (_label, ready, routeNames) => {
  mockReady = ready;
  mockRouteNames = routeNames;
  const view = render(
    <View>
      <HeaderAvatarButton />
    </View>,
  );
  fireEvent.press(view.getByRole('button', { name: '前往我的' }));
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(headerDrawer.isOpen()).toBe(false);
});
