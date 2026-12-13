import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getDocs } from 'firebase/firestore';
import * as admin from '../services/admin';
import { AdminDashboardScreen } from '../screens/AdminDashboardScreen';

const mockDb = {};
let mockSchool = 'school-a';
let mockIsAdmin = true;
jest.mock('../state/auth', () => ({
  useAuth: () => ({
    user: { uid: 'staff', email: 'staff@example.test' },
    isAdmin: mockIsAdmin,
    isEditor: true,
  }),
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: mockSchool, name: '測試大學', code: 'LOCAL' } }),
}));
jest.mock('../firebase', () => ({ getDb: () => mockDb, getFunctionsInstance: () => ({}) }));
jest.mock('firebase/firestore', () => ({
  collection: (_: unknown, ...parts: string[]) => parts.join('/'),
  query: (path: string) => path,
  documentId: () => '__name__',
  orderBy: jest.fn(),
  startAfter: jest.fn(),
  limit: jest.fn(),
  getDocs: jest.fn(),
}));
jest.mock('../services/release', () => ({ isDevelopmentDemoSession: () => false }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn().mockResolvedValue([]),
}));
jest.mock('../components/HeaderAvatarButton', () => ({ HeaderAvatarButton: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/admin', () => ({
  upsertSchoolAnnouncement: jest.fn(),
  upsertSchoolEvent: jest.fn(),
  deleteSchoolAnnouncement: jest.fn(),
  deleteSchoolEvent: jest.fn(),
  bulkUpdateSchoolAnnouncements: jest.fn(),
  bulkDeleteSchoolEvents: jest.fn(),
  updateSchoolMemberRole: jest.fn(),
  upsertSchoolCafeteriaConfig: jest.fn(),
  upsertCafeteriaOperatorAssignment: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockSchool = 'school-a';
  mockIsAdmin = true;
  (getDocs as jest.Mock).mockImplementation(async (path: string) => ({
    docs: path.endsWith('/announcements')
      ? [{ id: 'ann', data: () => ({ title: '舊校公告', body: '內容' }) }]
      : path.endsWith('/clubEvents')
        ? [{ id: 'event', data: () => ({ title: '舊校活動' }) }]
        : path.endsWith('/cafeterias')
          ? [{ id: 'cafeteria', data: () => ({ name: '舊校餐廳' }) }]
          : [],
  }));
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

test.each(['公告', '活動'] as const)(
  '%s delete confirmation cannot dispatch after school change',
  async (section) => {
    const view = render(<AdminDashboardScreen />);
    fireEvent.press(view.getByRole('tab', { name: section }));
    await view.findByText(section === '公告' ? '舊校公告' : '舊校活動');
    fireEvent.press(view.getByRole('button', { name: '刪除', exact: true }));
    const buttons = (Alert.alert as jest.Mock).mock.calls.find(
      ([title]) => title === '確認刪除',
    )[2];
    const confirm = buttons.find((button: { text: string }) => button.text === '刪除').onPress;
    mockSchool = 'school-b';
    view.rerender(<AdminDashboardScreen />);
    await act(async () => confirm());
    expect(admin.deleteSchoolAnnouncement).not.toHaveBeenCalled();
    expect(admin.deleteSchoolEvent).not.toHaveBeenCalled();
  },
);

test('a bulk pin confirmation cannot act after unmount', async () => {
  const view = render(<AdminDashboardScreen />);
  fireEvent.press(view.getByRole('tab', { name: '公告' }));
  await view.findByText('舊校公告');
  fireEvent.press(view.getByRole('button', { name: '批次置頂（目前篩選）' }));
  const buttons = (Alert.alert as jest.Mock).mock.calls.find(
    ([title]) => title === '確認批次置頂',
  )[2];
  const confirm = buttons.find((button: { text: string }) => button.text === '確認').onPress;
  view.unmount();
  await act(async () => confirm());
  expect(admin.bulkUpdateSchoolAnnouncements).not.toHaveBeenCalled();
});

test.each(['announcement', 'cafeteria', 'operator'] as const)(
  '%s draft is hidden and cannot submit into another school',
  async (kind) => {
    const view = render(<AdminDashboardScreen />);
    if (kind === 'announcement') fireEvent.press(view.getByRole('button', { name: '發布公告' }));
    else {
      fireEvent.press(view.getByRole('tab', { name: '設定' }));
      await view.findByText('舊校餐廳');
      fireEvent.press(
        view.getByRole('button', { name: kind === 'cafeteria' ? '新增餐廳' : '管理店員' }),
      );
    }
    const placeholder =
      kind === 'announcement'
        ? '輸入公告標題'
        : kind === 'cafeteria'
          ? '輸入餐廳名稱'
          : '輸入 Firebase Auth UID';
    fireEvent.changeText(view.getByPlaceholderText(placeholder), 'school-a-draft');
    if (kind === 'announcement') {
      fireEvent.press(view.getByText('確認內容'));
      fireEvent.press(view.getByTestId('announcement-review-check'));
    }
    let saveNode =
      kind === 'announcement' ? view.getByTestId('announcement-review-submit') : view.getByText('儲存');
    while (typeof saveNode.props.onPress !== 'function') saveNode = saveNode.parent!;
    const staleSave = saveNode.props.onPress as () => Promise<void>;
    mockSchool = 'school-b';
    view.rerender(<AdminDashboardScreen />);
    await act(async () => staleSave());
    expect(view.queryByPlaceholderText(placeholder)).toBeNull();
    expect(admin.upsertSchoolAnnouncement).not.toHaveBeenCalled();
    expect(admin.upsertSchoolCafeteriaConfig).not.toHaveBeenCalled();
    expect(admin.upsertCafeteriaOperatorAssignment).not.toHaveBeenCalled();
    if (kind === 'announcement') {
      fireEvent.press(view.getByRole('button', { name: '發布公告' }));
    } else {
      await view.findByText('舊校餐廳');
      fireEvent.press(
        view.getByRole('button', { name: kind === 'cafeteria' ? '新增餐廳' : '管理店員' }),
      );
    }
    fireEvent.changeText(view.getByPlaceholderText(placeholder), 'school-b-draft');
    if (kind === 'announcement') {
      fireEvent.press(view.getByText('確認內容'));
      fireEvent.press(view.getByTestId('announcement-review-check'));
      await act(async () => fireEvent.press(view.getByTestId('announcement-review-submit')));
    } else await act(async () => fireEvent.press(view.getByText('儲存')));
    const operation =
      kind === 'announcement'
        ? admin.upsertSchoolAnnouncement
        : kind === 'cafeteria'
          ? admin.upsertSchoolCafeteriaConfig
          : admin.upsertCafeteriaOperatorAssignment;
    expect(operation).toHaveBeenCalledWith(expect.objectContaining({ schoolId: 'school-b' }));
  },
);

test('a downgraded admin cannot revive a cafeteria draft when privileges return', async () => {
  const view = render(<AdminDashboardScreen />);
  fireEvent.press(view.getByRole('tab', { name: '設定' }));
  await view.findByText('舊校餐廳');
  fireEvent.press(view.getByRole('button', { name: '新增餐廳' }));
  fireEvent.changeText(view.getByPlaceholderText('輸入餐廳名稱'), '舊權限草稿');
  mockIsAdmin = false;
  view.rerender(<AdminDashboardScreen />);
  expect(view.queryByPlaceholderText('輸入餐廳名稱')).toBeNull();
  mockIsAdmin = true;
  view.rerender(<AdminDashboardScreen />);
  expect(view.queryByPlaceholderText('輸入餐廳名稱')).toBeNull();
});

test('a canceled announcement save cannot close a newer draft in the same school', async () => {
  let resolve!: (value: unknown) => void;
  (admin.upsertSchoolAnnouncement as jest.Mock).mockReturnValueOnce(
    new Promise((yes) => {
      resolve = yes;
    }),
  );
  const view = render(<AdminDashboardScreen />);
  fireEvent.press(view.getByRole('button', { name: '發布公告' }));
  fireEvent.changeText(view.getByPlaceholderText('輸入公告標題'), '先前草稿');
  fireEvent.press(view.getByText('確認內容'));
  fireEvent.press(view.getByTestId('announcement-review-check'));
  fireEvent.press(view.getByTestId('announcement-review-submit'));
  fireEvent.press(view.getByText('取消'));
  fireEvent.press(view.getByRole('button', { name: '發布公告' }));
  fireEvent.changeText(view.getByPlaceholderText('輸入公告標題'), '目前草稿');
  await act(async () => resolve({ success: true, announcementId: 'old-draft' }));
  expect(view.getByPlaceholderText('輸入公告標題').props.value).toBe('目前草稿');
  expect(view.queryByText('校園公告已發布')).toBeNull();
  expect(Alert.alert).not.toHaveBeenCalledWith('成功', expect.anything());
});

test('announcement shows a receipt only after the server returns its id, and keeps the draft when unconfirmed', async () => {
  (admin.upsertSchoolAnnouncement as jest.Mock)
    .mockRejectedValueOnce(new Error('網路中斷'))
    .mockResolvedValueOnce({ success: true, announcementId: 'ann-new' });
  const view = render(<AdminDashboardScreen />);
  fireEvent.press(view.getByRole('button', { name: '發布公告' }));
  fireEvent.press(view.getByText('確認內容'));
  expect(view.getByText('請輸入標題')).toBeTruthy();
  fireEvent.changeText(view.getByPlaceholderText('輸入公告標題'), '期末教室開放時間');
  fireEvent.press(view.getByText('確認內容'));
  expect(view.getByTestId('announcement-review-submit').props.accessibilityState).toEqual(
    expect.objectContaining({ disabled: true }),
  );
  fireEvent.press(view.getByTestId('announcement-review-check'));
  await act(async () => fireEvent.press(view.getByTestId('announcement-review-submit')));
  expect(view.getByText('校園公告變更未完成')).toBeTruthy();
  expect(view.getByText('網路中斷')).toBeTruthy();
  expect(view.getByPlaceholderText('輸入公告標題').props.value).toBe('期末教室開放時間');
  fireEvent.press(view.getByText('確認內容'));
  fireEvent.press(view.getByTestId('announcement-review-check'));
  await act(async () => fireEvent.press(view.getByTestId('announcement-review-submit')));
  expect(view.getByText('校園公告已發布')).toBeTruthy();
  expect(Alert.alert).not.toHaveBeenCalledWith('成功', expect.anything());
});

describe('cafeteria write states', () => {
  const openNewCafeteria = async () => {
    const view = render(<AdminDashboardScreen />);
    fireEvent.press(view.getByRole('tab', { name: '設定' }));
    await view.findByText('舊校餐廳');
    fireEvent.press(view.getByRole('button', { name: '新增餐廳' }));
    return view;
  };

  test('an empty name shows an inline error without calling the server', async () => {
    const view = await openNewCafeteria();
    await act(async () => fireEvent.press(view.getByText('儲存')));
    expect(view.getByText('請填寫餐廳名稱')).toBeTruthy();
    expect(admin.upsertSchoolCafeteriaConfig).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('success is shown only after the server resolves', async () => {
    (admin.upsertSchoolCafeteriaConfig as jest.Mock).mockResolvedValueOnce(undefined);
    const view = await openNewCafeteria();
    fireEvent.changeText(view.getByPlaceholderText('輸入餐廳名稱'), '新餐廳');
    await act(async () => fireEvent.press(view.getByText('儲存')));
    expect(await view.findByText('餐廳設定已儲存')).toBeTruthy();
  });

  test('a network failure is shown as pending, not saved', async () => {
    (admin.upsertSchoolCafeteriaConfig as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('offline'), { code: 'functions/unavailable' }),
    );
    const view = await openNewCafeteria();
    fireEvent.changeText(view.getByPlaceholderText('輸入餐廳名稱'), '新餐廳');
    await act(async () => fireEvent.press(view.getByText('儲存')));
    expect(await view.findByText('餐廳設定結果待確認')).toBeTruthy();
    expect(view.queryByText('餐廳設定已儲存')).toBeNull();
  });

  test('a rejected write keeps the draft and shows the error', async () => {
    (admin.upsertSchoolCafeteriaConfig as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('沒有權限'), { code: 'functions/permission-denied' }),
    );
    const view = await openNewCafeteria();
    fireEvent.changeText(view.getByPlaceholderText('輸入餐廳名稱'), '新餐廳');
    await act(async () => fireEvent.press(view.getByText('儲存')));
    expect(await view.findByText('沒有權限')).toBeTruthy();
    expect(view.getByDisplayValue('新餐廳')).toBeTruthy();
  });
});
