import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { PostDetailScreen } from '../screens/social/PostDetailScreen';

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../firebase', () => ({ getDb: () => ({}), isFirebaseMockMode: () => false }));
jest.mock('../services/demoSession', () => ({
  shouldBlockForNoLogin: () => false,
  isDemoUid: () => false,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/threads', () => ({
  listCampusReplies: jest.fn(async () => []),
  addCampusReply: jest.fn(),
  softDeleteCampusReply: jest.fn(),
}));
jest.mock('../services/feed', () => ({
  toggleCampusPostLike: jest.fn(),
  updateCampusPost: jest.fn(),
  deleteCampusPost: jest.fn(),
  getCampusPostById: jest.fn(async () => null),
}));
jest.mock('../services/aliasService', () => ({ getOrCreateBoardAlias: jest.fn() }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn(async () => []),
}));
jest.mock('../services/reportSystem', () => ({ submitCampusReport: jest.fn() }));
jest.mock('../services/campusPostBookmarks', () => ({
  isCampusPostBookmarked: jest.fn(async () => false),
  saveCampusPostBookmark: jest.fn(),
  removeCampusPostBookmark: jest.fn(),
}));

test('無法開啟貼文且不能返回時，返回交流開 Inbox', () => {
  const navigate = jest.fn();
  const view = render(
    <PostDetailScreen navigation={{ navigate, canGoBack: () => false }} route={{ params: {} }} />,
  );
  fireEvent.press(view.getByRole('button', { name: '返回交流' }));
  expect(navigate).toHaveBeenCalledWith('Inbox');
});

test('無法開啟貼文且可以返回時，返回交流走 goBack', () => {
  const navigate = jest.fn();
  const goBack = jest.fn();
  const view = render(
    <PostDetailScreen
      navigation={{ navigate, canGoBack: () => true, goBack }}
      route={{ params: {} }}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '返回交流' }));
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
});
