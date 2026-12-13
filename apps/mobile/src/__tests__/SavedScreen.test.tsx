import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import SavedScreen from '../screens/SavedScreen';
import { loadCampusPostBookmarks } from '../services/campusPostBookmarks';
import { safeNavigate } from '../utils/safeNavigate';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'student-a' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => null }));
jest.mock('../state/materialBookmarks', () => ({
  useMaterialBookmarks: () => ({ items: [], loading: false, ready: true, error: null, pending: [], reload: jest.fn() }),
}));
jest.mock('../screens/nuni/assignmentFileSubmit', () => ({ assignmentRequest: jest.fn() }));
jest.mock('../services/campusPostBookmarks', () => ({ loadCampusPostBookmarks: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));

const post = {
  id: 'post-1',
  schoolId: 'pu',
  boardId: 'b',
  anonymous: false,
  title: '期末專題互評',
  content: '內容',
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('lists saved posts by name only and opens them', async () => {
  jest.mocked(loadCampusPostBookmarks).mockResolvedValue({ ids: ['post-1'], posts: [post] });
  const view = render(<SavedScreen navigation={{ navigate: jest.fn() }} />);
  expect(view.getByRole('header', { name: '收藏' })).toBeTruthy();
  fireEvent.press(await view.findByRole('button', { name: '期末專題互評' }));
  expect(safeNavigate).toHaveBeenCalledWith(expect.anything(), 'PostDetail', { postId: 'post-1' });
  // No storage footnotes or captions.
  expect(view.queryByText(/此裝置|同步|最多顯示/)).toBeNull();
});

test('nothing saved reads 還沒有收藏, and each tab has its own honest state', async () => {
  jest.mocked(loadCampusPostBookmarks).mockResolvedValue({ ids: [], posts: [] });
  const view = render(<SavedScreen navigation={{ navigate: jest.fn() }} />);
  expect(await view.findByText('還沒有收藏')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '貼文' }));
  expect(view.getByText('還沒有收藏的貼文')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '前往交流' }));
  expect(safeNavigate).toHaveBeenCalledWith(expect.anything(), 'Inbox');
  fireEvent.press(view.getByRole('tab', { name: '地點' }));
  // The map has no favourite action, so places are not enabled rather than empty.
  expect(view.getByText('地點收藏尚未開放')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '教材' }));
  expect(view.getByText('登入後查看收藏的教材')).toBeTruthy();
});

test('a failed post read is an error with retry, not an empty list', async () => {
  jest.mocked(loadCampusPostBookmarks).mockRejectedValueOnce(new Error('offline'));
  const view = render(<SavedScreen route={{ params: { tab: 'posts' } }} />);
  expect(await view.findByText('收藏的貼文暫時無法讀取')).toBeTruthy();
  expect(view.queryByText('還沒有收藏的貼文')).toBeNull();
  jest.mocked(loadCampusPostBookmarks).mockResolvedValueOnce({ ids: ['post-1'], posts: [post] });
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新讀取' })));
  expect(await view.findByText('期末專題互評')).toBeTruthy();
});
