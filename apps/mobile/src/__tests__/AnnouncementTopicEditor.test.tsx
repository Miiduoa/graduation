import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AnnouncementTopicEditor } from '../screens/AnnouncementTopicEditor';
import { askCampusAssistant } from '../features/campusAssistant';
import { AssistantServiceReply } from '../screens/AssistantServiceReply';
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';

let mockUid = 'alice';
let mockSchool = 'tw-pu';
const mockRead = jest.fn();
const mockTransaction = jest.fn();
const mockSet = jest.fn();
const settings = new Map<string, { topics: string[] }>();
const accountKey = 'users/alice/settings/announcementTopics_pu';

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockUid } }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({
    school: { id: mockSchool },
    selection: { schoolId: mockSchool },
    selectionReady: true,
  }),
}));
jest.mock('../services/notifications', () => ({
  loadNotificationPreferencesState: async () => ({
    source: 'server',
    preferences: {
      ...require('@campus/shared/src/notifications').defaultNotificationPreferences,
      enabled: false,
    },
  }),
}));
jest.mock('../firebase', () => ({
  getDb: () => ({}),
  isFirebaseMockMode: () => false,
  getAuthInstance: () => ({ currentUser: { uid: mockUid } }),
}));
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  getDocFromServer: (...args: unknown[]) => mockRead(...args),
  runTransaction: (_db: unknown, run: unknown) => mockTransaction(run),
  serverTimestamp: () => 'server-time',
}));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const snapshot = (key: string) => ({ data: () => settings.get(key) });
beforeEach(() => {
  mockUid = 'alice';
  mockSchool = 'tw-pu';
  settings.clear();
  mockRead.mockReset().mockImplementation(async (key) => snapshot(key));
  mockSet.mockReset().mockImplementation((key, value) => settings.set(key, value));
  mockTransaction
    .mockReset()
    .mockImplementation(async (run) =>
      run({ get: async (key: string) => snapshot(key), set: mockSet }),
    );
});

test('settings can manage inbox topics with the master push switch off', async () => {
  const view = render(<NotificationSettingsScreen />);
  await view.findByLabelText('公告追蹤詞');
  expect(view.getByLabelText('通知總開關').props.value).toBe(false);
  fireEvent.changeText(view.getByLabelText('公告追蹤詞'), '獎學金');
  await act(async () => fireEvent.press(view.getByText('新增追蹤')));
  expect(view.getByLabelText('停止追蹤「獎學金」')).toBeTruthy();
  expect(mockSet).toHaveBeenCalledWith(
    accountKey,
    { topics: ['獎學金'], updatedAt: 'server-time' },
    { merge: true },
  );
});

test('a chat draft is editable without a write; add/remove preserve another device’s edits', async () => {
  const view = render(
    <AnnouncementTopicEditor uid="alice" schoolId="tw-pu" initialTopic="獎學金" />,
  );
  const input = await view.findByLabelText('公告追蹤詞');
  expect(input.props.value).toBe('獎學金');
  expect(mockRead).toHaveBeenCalledWith(accountKey);
  expect(mockTransaction).not.toHaveBeenCalled();
  fireEvent.changeText(input, '實習');
  settings.set(accountKey, { topics: ['停課'] });
  await act(async () => fireEvent.press(view.getByText('新增追蹤')));
  expect(view.getByText('公告關鍵字已新增')).toBeTruthy();
  expect(view.getByLabelText('停止追蹤「實習」')).toBeTruthy();
  expect(view.queryByLabelText('停止追蹤「獎學金」')).toBeNull();
  fireEvent.press(view.getByText('返回關鍵字'));
  settings.set(accountKey, { topics: ['停課', '實習', '徵才'] });
  fireEvent.press(view.getByLabelText('停止追蹤「實習」'));
  expect(view.getByText('停止追蹤公告關鍵字')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('確認停止')));
  expect(settings.get(accountKey)?.topics).toEqual(['停課', '徵才']);
  expect(view.getByLabelText('停止追蹤「徵才」')).toBeTruthy();
});

test('a school chat request reaches the editor, requires confirmation, and stays out of the platform-only path', async () => {
  const answer = await askCampusAssistant({
    scope: { uid: 'alice', schoolId: 'tw-pu' },
    isCurrent: () => true,
    mode: 'campus',
    messages: [{ role: 'user', content: '幫我留意「ＡＩ Lab」相關的校園公告' }],
  });
  if (!answer.serviceSelection) throw new Error('Missing service selection');
  expect(answer.serviceSelection.announcementTopic).toBe('AI Lab');
  const props = {
    selection: answer.serviceSelection,
    schoolId: 'tw-pu',
    navigation: { navigate: jest.fn(), getState: () => ({ routeNames: ['NotificationSettings'] }) },
    disabled: false,
    isCurrent: () => true,
  };
  const view = render(<AssistantServiceReply {...props} audience="platform" />);
  expect(view.queryByLabelText('公告追蹤詞')).toBeNull();
  expect(mockRead).not.toHaveBeenCalled();
  view.rerender(<AssistantServiceReply {...props} audience="campus" />);
  expect((await view.findByLabelText('公告追蹤詞')).props.value).toBe('AI Lab');
  expect(mockTransaction).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('新增追蹤')));
  expect(settings.get(accountKey)?.topics).toEqual(['AI Lab']);
});

test('a remote fifth topic blocks a stale addition and supports reloading the saved list', async () => {
  settings.set(accountKey, { topics: ['選課', '停課', '獎學金', '研討會'] });
  const view = render(<AnnouncementTopicEditor uid="alice" schoolId="pu" initialTopic="實習" />);
  await view.findByLabelText('公告追蹤詞');
  settings.set(accountKey, { topics: ['選課', '停課', '獎學金', '研討會', '演講'] });
  await act(async () => fireEvent.press(view.getByText('新增追蹤')));
  expect(view.getByText(/最多可關注 5 個/)).toBeTruthy();
  expect(mockSet).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('重新讀取')));
  expect(view.getByLabelText('停止追蹤「演講」')).toBeTruthy();
});

test('an unconfirmed write requires a fresh read and retry never repeats the mutation', async () => {
  const view = render(<AnnouncementTopicEditor uid="alice" schoolId="pu" initialTopic="實習" />);
  await view.findByLabelText('公告追蹤詞');
  mockRead.mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('新增追蹤')));
  expect(view.getByText(/暫時無法核對/)).toBeTruthy();
  expect(view.queryByLabelText('停止追蹤「實習」')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('重新讀取')));
  expect(view.getByLabelText('停止追蹤「實習」')).toBeTruthy();
  expect(mockTransaction).toHaveBeenCalledTimes(1);
});

test('an account or campus change retires private topics and an earlier pending read', async () => {
  let finish!: (result: { data: () => { topics: string[] } }) => void;
  mockRead.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(
    <AnnouncementTopicEditor uid="alice" schoolId="pu" initialTopic="個人草稿" />,
  );
  mockUid = 'bob';
  const nextKey = 'users/bob/settings/announcementTopics_nthu';
  settings.set(nextKey, { topics: ['工作坊'] });
  view.rerender(<AnnouncementTopicEditor uid="bob" schoolId="nthu" />);
  await view.findByLabelText('停止追蹤「工作坊」');
  await act(async () => finish({ data: () => ({ topics: ['私人詞'] }) }));
  expect(view.queryByLabelText('停止追蹤「私人詞」')).toBeNull();
  expect(view.getByLabelText('公告追蹤詞').props.value).toBe('');
  view.rerender(<AnnouncementTopicEditor uid="bob" schoolId="all" />);
  expect(view.queryByLabelText('停止追蹤「工作坊」')).toBeNull();
  expect(mockRead).toHaveBeenCalledTimes(2);
});

test('SV717/SV720/SV721: empty, full and read-failure states are distinct', async () => {
  const empty = render(<AnnouncementTopicEditor uid="alice" schoolId="pu" />);
  expect(await empty.findByText('尚未追蹤公告關鍵字')).toBeTruthy();
  empty.unmount();
  settings.set(accountKey, { topics: ['選課', '停課', '獎學金', '研討會', '演講'] });
  const full = render(<AnnouncementTopicEditor uid="alice" schoolId="pu" />);
  expect(await full.findByText('公告追蹤已達上限')).toBeTruthy();
  expect(full.getByText('最多追蹤 5 個公告關鍵字。')).toBeTruthy();
  full.unmount();
  mockRead.mockRejectedValueOnce(new Error('offline'));
  const failed = render(<AnnouncementTopicEditor uid="alice" schoolId="pu" />);
  expect(await failed.findByText('公告關鍵字讀取失敗')).toBeTruthy();
  expect(failed.queryByText('尚未追蹤公告關鍵字')).toBeNull();
});
