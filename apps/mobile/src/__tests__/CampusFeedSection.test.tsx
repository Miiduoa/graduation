import React from 'react';
import { render } from '@testing-library/react-native';

const mockFetch = jest.fn();
let mockMock = false;
jest.mock('../firebase', () => ({ getDb: () => ({}), isFirebaseMockMode: () => mockMock }));
jest.mock('../services/feed', () => ({ fetchRecentCampusPosts: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('../services/follows', () => ({ listFollowingIds: jest.fn(async () => []) }));
jest.mock('../services/campusPostBookmarks', () => ({
  listCampusPostBookmarkIds: jest.fn(async () => []),
  removeCampusPostBookmark: jest.fn(),
  saveCampusPostBookmark: jest.fn(),
}));
jest.mock('../services/memberDirectory', () => ({ fetchSchoolDirectoryProfiles: jest.fn(async () => []) }));
jest.mock('../services/demoSession', () => ({ isDemoUid: () => false }));

import { CampusFeedSection } from '../screens/social/CampusFeedSection';

const base = { mode: 'campus' as const, navigation: undefined, onExploreCampus: jest.fn(), onCompose: jest.fn() };

beforeEach(() => {
  mockFetch.mockReset();
  mockMock = false;
});

test('未登入時不顯示「尚無校園貼文」', () => {
  const view = render(<CampusFeedSection {...base} uid={null} schoolId="pu" />);
  expect(view.getByText('登入後查看校園貼文')).toBeTruthy();
  expect(view.queryByText('尚無校園貼文')).toBeNull();
  expect(mockFetch).not.toHaveBeenCalled();
});

test('尚未確認學校時顯示確認學校，不顯示空狀態', () => {
  const view = render(<CampusFeedSection {...base} uid="alice" schoolId={null} />);
  expect(view.getByText('確認學校後查看校園貼文')).toBeTruthy();
  expect(view.queryByText('尚無校園貼文')).toBeNull();
});

test('讀取成功且沒有貼文時才顯示空狀態', async () => {
  mockFetch.mockResolvedValueOnce([]);
  const view = render(<CampusFeedSection {...base} uid="alice" schoolId="pu" />);
  expect(await view.findByText('尚無校園貼文')).toBeTruthy();
});

test('讀取失敗顯示錯誤與重新讀取', async () => {
  mockFetch.mockRejectedValueOnce(new Error('boom'));
  const view = render(<CampusFeedSection {...base} uid="alice" schoolId="pu" />);
  expect(await view.findByText('無法讀取校園貼文')).toBeTruthy();
  expect(view.getByText('重新讀取')).toBeTruthy();
});
