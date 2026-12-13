import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { FollowingListsScreen } from '../screens/FollowingListsScreen';
import { listFollowersIds, listFollowingIds, unfollowUser } from '../services/follows';

const mockUser = { uid: 'alice' };
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => false, getDb: () => ({}) }));
jest.mock('../services/demoSession', () => ({ shouldBlockForNoLogin: () => false }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfileMap: jest.fn(async () => ({
    yu: { displayName: '小宇', roleLabel: '資管系' },
    chen: { displayName: '陳同學', roleLabel: '學生' },
  })),
}));
jest.mock('../services/follows', () => ({
  listFollowingIds: jest.fn(),
  listFollowersIds: jest.fn(),
  unfollowUser: jest.fn(),
  followUser: jest.fn(),
}));
jest.mock('@react-navigation/native', () => {
  const ReactActual = jest.requireActual('react');
  return { useFocusEffect: (effect: () => void) => ReactActual.useEffect(effect, [effect]) };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const following = listFollowingIds as jest.Mock;
const followers = listFollowersIds as jest.Mock;
const unfollow = unfollowUser as jest.Mock;
const navigation = { setOptions: jest.fn(), navigate: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  following.mockResolvedValue(['yu']);
  followers.mockResolvedValue(['chen']);
  unfollow.mockResolvedValue(undefined);
});

async function mount() {
  const view = render(<FollowingListsScreen navigation={navigation} />);
  await act(async () => {});
  return view;
}

test('lists followed members by name only, without raw account ids or counts', async () => {
  const view = await mount();
  expect(view.getByText('小宇')).toBeTruthy();
  expect(view.queryByText('yu')).toBeNull();
  expect(view.queryByText(/追蹤中 · /)).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '粉絲' }));
  expect(view.getByText('陳同學')).toBeTruthy();
  expect(view.getByText('可追蹤')).toBeTruthy();
});

test('a failed list read is an error state, not an empty list', async () => {
  following.mockRejectedValueOnce(new Error('offline'));
  const view = await mount();
  expect(view.getByTestId('follow-load-failed')).toBeTruthy();
  expect(view.queryByText('這份名單目前是空的')).toBeNull();
});

test('an empty list offers search and switching lists', async () => {
  following.mockResolvedValue([]);
  const view = await mount();
  expect(view.getByText('這份名單目前是空的')).toBeTruthy();
  fireEvent.press(view.getByText('尋找同校成員'));
  expect(navigation.navigate).toHaveBeenCalledWith('FriendSearch');
});

test('unfollow shows 已取消追蹤 only after the write and reload complete', async () => {
  const view = await mount();
  fireEvent.press(view.getByTestId('follow-row-yu'));
  expect(view.getByText('管理追蹤關係')).toBeTruthy();
  following.mockResolvedValue([]);
  await act(async () => fireEvent.press(view.getByText('取消追蹤')));
  expect(unfollow).toHaveBeenCalledWith('pu', 'alice', 'yu');
  expect(view.getAllByText('已取消追蹤').length).toBeGreaterThan(0);
  expect(view.getByText('重新追蹤')).toBeTruthy();
});

test('a failed unfollow is never shown as done', async () => {
  unfollow.mockRejectedValueOnce(new Error('denied'));
  const view = await mount();
  fireEvent.press(view.getByTestId('follow-row-yu'));
  await act(async () => fireEvent.press(view.getByText('取消追蹤')));
  expect(view.getByText('追蹤狀態尚未更新')).toBeTruthy();
  expect(view.queryByText('已取消追蹤')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('重新確認名單')));
  expect(following).toHaveBeenCalledTimes(2);
});
