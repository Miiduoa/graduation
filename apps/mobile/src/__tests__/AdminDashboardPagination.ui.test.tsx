/**
 * Local UI fixture evidence (synthetic): verifies admin scope copy and load-more controls.
 * Not a production / real-device acceptance test.
 */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import Constants from 'expo-constants';
import { getDocs } from 'firebase/firestore';
import { AdminDashboardScreen } from '../screens/AdminDashboardScreen';

const mockDb = {};
const authState = {
  user: { uid: 'admin_uid', email: 'admin@example.test' },
  isAdmin: true,
  isEditor: false,
};

jest.mock('../state/auth', () => ({
  useAuth: () => authState,
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', name: '靜宜大學', code: 'PU' } }),
}));
jest.mock('../firebase', () => ({ getDb: () => mockDb, getFunctionsInstance: () => ({}) }));
jest.mock('firebase/firestore', () => ({
  collection: (_: unknown, ...path: string[]) => path.join('/'),
  query: (...args: unknown[]) => args,
  documentId: () => '__name__',
  startAfter: jest.fn((docSnap) => ({ after: docSnap })),
  orderBy: jest.fn((field, direction) => ({ order: field, direction })),
  limit: (size: number) => ({ limit: size }),
  getDocs: jest.fn(),
}));
jest.mock('../features/engagement', () => ({ useAmbientCues: () => ({ cue: null }) }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn(async (_school: string, uids: string[]) =>
    uids.map((uid) => ({
      uid,
      displayName: uid,
      department: null,
      avatarUrl: null,
    })),
  ),
}));
jest.mock('../components/HeaderAvatarButton', () => ({ HeaderAvatarButton: () => null }));
jest.mock('../components/AIMissionControl', () => ({ AIMissionControl: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => false),
  shareAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: '/tmp' },
  File: class {
    uri = '/tmp/mock.csv';
    write() {}
  },
}));

const doc = (id: string, data: Record<string, unknown> = {}) => ({
  id,
  data: () => data,
});

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(Constants.expoConfig!, { extra: { appEnv: 'development' } });
  (getDocs as jest.Mock).mockImplementation(async (qy: unknown) => {
    const path = Array.isArray(qy) ? String(qy[0]) : String(qy);
    const size = Array.isArray(qy) ? (qy.find((part) => part?.limit)?.limit ?? 50) : 50;
    if (path.includes('members')) {
      return {
        docs: Array.from({ length: size }, (_, index) =>
          doc(`member-${String(index).padStart(2, '0')}`, { role: 'member' }),
        ),
      };
    }
    if (path.includes('adminLogs')) {
      return {
        docs: Array.from({ length: size }, (_, index) =>
          doc(`log-${index}`, { action: `action_${index}`, createdAt: { seconds: 1000 - index } }),
        ),
      };
    }
    if (path.includes('announcements')) {
      return {
        docs: Array.from({ length: size }, (_, index) =>
          doc(`ann-${index}`, {
            title: `公告 ${index}`,
            body: '內容',
            publishedAt: { seconds: 1000 - index },
          }),
        ),
      };
    }
    if (path.includes('clubEvents')) {
      return {
        docs: Array.from({ length: size }, (_, index) =>
          doc(`evt-${index}`, { title: `活動 ${index}` }),
        ),
      };
    }
    return { docs: [] };
  });
});

test('members tab shows loaded-scope search copy and a reachable load-more control', async () => {
  const view = render(<AdminDashboardScreen />);
  await waitFor(() => expect(view.getByText(/^(校方工作台|校園內容工作台)$/)).toBeTruthy());
  fireEvent.press(view.getByRole('tab', { name: '成員' }));
  await waitFor(() => expect(view.getByText('載入更多成員')).toBeTruthy());
  expect(view.getByText(/搜尋目前已載入的成員/)).toBeTruthy();
  expect(view.getByPlaceholderText(/搜尋目前已載入的姓名/)).toBeTruthy();
});

test('settings audit section does not present the first page as full history', async () => {
  const view = render(<AdminDashboardScreen />);
  await waitFor(() => expect(view.getByText(/^(校方工作台|校園內容工作台)$/)).toBeTruthy());
  fireEvent.press(view.getByText('設定'));
  await waitFor(() => expect(view.getByText('載入更多操作紀錄')).toBeTruthy());
  expect(view.getByText(/尚可載入更多/)).toBeTruthy();
  expect(view.getByText('匯出操作紀錄 CSV（可選範圍）')).toBeTruthy();
});

test('announcement management opens the public feed and the exact school announcement across tabs', async () => {
  const navigate = jest.fn();
  const view = render(<AdminDashboardScreen navigation={{ navigate }} />);
  fireEvent.press(view.getByRole('tab', { name: '公告' }));
  await waitFor(() => expect(view.getAllByText('查看公開頁').length).toBeGreaterThan(0));
  fireEvent.press(view.getByText('查看公開公告列表'));
  expect(navigate).toHaveBeenLastCalledWith('Today', {
    initial: false,
    screen: '公告總覽',
    params: undefined,
  });
  fireEvent.press(view.getAllByText('查看公開頁')[0]);
  expect(navigate).toHaveBeenLastCalledWith('Today', {
    initial: false,
    screen: '公告詳情',
    params: { id: 'ann-0', schoolId: 'pu', sourceKind: 'school-announcement' },
  });
  expect(view.getAllByText('編輯').length).toBeGreaterThan(0);
  expect(view.getAllByText('刪除').length).toBeGreaterThan(0);
});

test('empty announcement management still links to the public feed', async () => {
  (getDocs as jest.Mock).mockResolvedValue({ docs: [] });
  const navigate = jest.fn();
  const view = render(<AdminDashboardScreen navigation={{ navigate }} />);
  fireEvent.press(view.getByRole('tab', { name: '公告' }));
  await waitFor(() => expect(view.getByText('尚無公告')).toBeTruthy());
  fireEvent.press(view.getByText('查看公開公告列表'));
  expect(navigate).toHaveBeenCalledWith('Today', {
    initial: false,
    screen: '公告總覽',
    params: undefined,
  });
});
