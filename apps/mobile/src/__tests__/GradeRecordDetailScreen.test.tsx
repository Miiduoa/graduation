import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import GradeRecordDetailScreen from '../screens/GradeRecordDetailScreen';
import { safeNavigate } from '../utils/safeNavigate';
import type { Grade } from '../data/types';

const mockNavigation = { goBack: jest.fn(), navigate: jest.fn() };
let mockParams: { grade?: Grade } | undefined;
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockParams }),
}));

const base: Grade = {
  id: 'g1',
  userId: 'u',
  schoolId: 's',
  courseId: 'c1',
  courseName: '資料庫系統',
  credits: 3,
  semester: '115 學年上學期',
  publishedAt: '2000-01-01T00:00:00Z',
};

beforeEach(() => jest.clearAllMocks());

it('shows the official record verbatim and links to the credit check', () => {
  mockParams = { grade: { ...base, score: 86, gradeSource: 'school-official' } };
  const view = render(<GradeRecordDetailScreen />);
  expect(view.getByText('成績原始紀錄')).toBeTruthy();
  expect(view.getByText('86')).toBeTruthy();
  expect(view.getByText('3 學分')).toBeTruthy();
  expect(view.getByText('校方正式紀錄')).toBeTruthy();
  fireEvent.press(view.getByText('核對採計'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'CreditAuditStack', {
    screen: 'CreditTranscriptReview',
  });
  fireEvent.press(view.getByText('返回成績'));
  expect(mockNavigation.goBack).toHaveBeenCalled();
});

it('keeps an absent score as 未公布 instead of zero (LA528)', () => {
  mockParams = { grade: { ...base, gradeSource: 'school-official' } };
  const view = render(<GradeRecordDetailScreen />);
  expect(view.getByText('成績尚未公布')).toBeTruthy();
  expect(view.getByText('未公布')).toBeTruthy();
  expect(view.queryByText(/^0$/)).toBeNull();
});

it('opens the in-course gradebook for nuni course grades', () => {
  mockParams = { grade: { ...base, score: 92 } };
  const view = render(<GradeRecordDetailScreen />);
  expect(view.getByText('nuni 課程')).toBeTruthy();
  fireEvent.press(view.getByText('查看課內成績'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'CourseGradebook', {
    groupId: 'c1',
    groupName: '資料庫系統',
    sourceSystem: 'workspace',
  });
});
