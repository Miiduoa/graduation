import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';
import CourseDiscussionScreen from '../screens/CourseDiscussionScreen';
import { tcFetchDiscussions } from '../services/tronClassClient';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' }, profile: null }) }));
jest.mock('../services/roleEventBus', () => ({
  emitDiscussionPosted: jest.fn(),
  emitHelpRequested: jest.fn(),
}));
jest.mock('../services/tronClassClient', () => ({
  tcFetchDiscussions: jest.fn(),
  tcPostDiscussion: jest.fn(),
}));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));

const realCourse = { params: { groupId: 'tc:98765', groupName: '資料結構' } };

beforeEach(() => {
  jest.mocked(isTronClassDataFetchEnabled).mockReset().mockReturnValue(true);
  jest.mocked(tcFetchDiscussions).mockReset().mockResolvedValue([]);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => jest.restoreAllMocks());

test('with TronClass reading switched off, a real course says so instead of "no threads"', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const view = render(<CourseDiscussionScreen route={realCourse} />);
  await waitFor(() =>
    expect(
      view.getByText('這個版本沒有讀取 TronClass 討論，請用瀏覽器到 TronClass 網站查看。'),
    ).toBeTruthy(),
  );
  expect(view.queryByText('還沒有討論串')).toBeNull();
  expect(view.queryByText(/討論串 0 則/)).toBeNull();
  // A post could not reach TronClass either, so there is no composer to start.
  expect(view.queryByRole('button', { name: '發起新討論' })).toBeNull();
  expect(tcFetchDiscussions).not.toHaveBeenCalled();
});

test('without a course, the page explains how to get back instead of offering a post that cannot send', async () => {
  const view = render(<CourseDiscussionScreen route={{ params: {} }} />);
  await waitFor(() =>
    expect(view.getByText('找不到這門課的討論，請從課程頁重新開啟。')).toBeTruthy(),
  );
  expect(view.queryByRole('button', { name: '發起新討論' })).toBeNull();
  expect(view.queryByText('還沒有討論串')).toBeNull();
});

test('a real course with TronClass on still lists threads and offers a post', async () => {
  jest
    .mocked(tcFetchDiscussions)
    .mockResolvedValue([{ id: 1, course_id: 98765, title: '期中考範圍', post_count: 2 }] as never);
  const view = render(<CourseDiscussionScreen route={realCourse} />);
  await waitFor(() => expect(view.getByText('期中考範圍')).toBeTruthy());
  expect(view.getByRole('button', { name: '發起新討論' })).toBeTruthy();
});
