import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import MeAiFirstScreen from '../screens/MeAiFirstScreen';
import { UnreadMessagingProvider } from '../app/unreadMessagingBadge';
import type { AppRole } from '../services/permissions';

const mockNavigation = { goBack: jest.fn(), navigate: jest.fn() };
let mockRole: AppRole = 'student';
let mockUnread = 0;

jest.mock('../state/auth', () => ({
  useAuth: () => ({
    user: { uid: 'u1', email: 'u1@example.edu' },
    profile: { uid: 'u1', schoolId: 'pu', role: mockRole, displayName: '陳同學' },
    profileLoading: false,
    error: null,
    signOutWithWarning: jest.fn(),
  }),
}));
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({ session: null, loading: false, pendingLogout: false, error: null }),
}));
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isStudent: mockRole === 'student',
    tabs: require('../services/permissions').getTabsForRole(mockRole),
  }),
}));
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: () => mockUnread }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
  createNavigationContainerRef: () => ({
    isReady: () => false,
    navigate: jest.fn(),
    reset: jest.fn(),
    getCurrentRoute: jest.fn(),
    getRootState: jest.fn(),
  }),
}));

function renderMe() {
  return render(
    <UnreadMessagingProvider>
      <MeAiFirstScreen />
    </UnreadMessagingProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRole = 'student';
  mockUnread = 0;
});

test('「我」列出分頁列收起來的探索、課務、交流，點擊切到原本的分頁', () => {
  const view = renderMe();
  const apps = view.getByTestId('me-apps');
  expect(within(apps).getByRole('header', { name: '應用' })).toBeTruthy();
  expect(within(apps).getAllByRole('button').map((row) => row.props.testID)).toEqual([
    'me-app-校園',
    'me-app-學習',
    'me-app-訊息',
  ]);
  for (const [name, route] of [
    ['探索', '校園'],
    ['課務', '學習'],
    ['交流', '訊息'],
  ] as const) {
    fireEvent.press(within(apps).getByRole('button', { name }));
    expect(mockNavigation.navigate).toHaveBeenLastCalledWith(route);
  }
  expect(mockNavigation.navigate).toHaveBeenCalledTimes(3);
});

test('店家帳號的課務入口維持「店家」名稱', () => {
  mockRole = 'vendor';
  const view = renderMe();
  fireEvent.press(within(view.getByTestId('me-apps')).getByRole('button', { name: '店家' }));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('學習');
  expect(view.queryByRole('button', { name: '課務' })).toBeNull();
});

test('未讀私訊數顯示在交流入口並由讀屏念出', () => {
  mockUnread = 4;
  const view = renderMe();
  expect(view.getByRole('button', { name: '交流，4 則未讀訊息' })).toBeTruthy();
  expect(view.getByTestId('me-app-訊息-unread', { includeHiddenElements: true })).toHaveTextContent('4');
  expect(view.queryByTestId('me-app-校園-unread', { includeHiddenElements: true })).toBeNull();
});

test('沒有未讀時不顯示徽章', () => {
  const view = renderMe();
  expect(view.getByRole('button', { name: '交流' })).toBeTruthy();
  expect(view.queryByTestId('me-app-訊息-unread', { includeHiddenElements: true })).toBeNull();
});
