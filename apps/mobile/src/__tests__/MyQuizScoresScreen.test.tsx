import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import MyQuizScoresScreen from '../screens/MyQuizScoresScreen';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import {
  tcFetchCourseExams,
  tcFetchCourses,
  tcFetchExamSubmissions,
} from '../services/tronClassClient';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/tronClassClient', () => ({
  tcFetchCourses: jest.fn(),
  tcFetchCourseExams: jest.fn(),
  tcFetchExamSubmissions: jest.fn(),
}));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));

const courses = [
  { id: 1, name: '資料結構' },
  { id: 2, name: '線性代數' },
];
const exam = { id: 11, title: '期中考', type: 'exam', total_score: 100, is_closed: true };

beforeEach(() => {
  jest.mocked(isTronClassDataFetchEnabled).mockReset().mockReturnValue(true);
  jest
    .mocked(tcFetchCourses)
    .mockReset()
    .mockResolvedValue(courses as never);
  jest.mocked(tcFetchCourseExams).mockReset();
  jest.mocked(tcFetchExamSubmissions).mockReset();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => jest.restoreAllMocks());

test('when every course fails to load, the page offers a retry instead of "no scores"', async () => {
  jest.mocked(tcFetchCourseExams).mockRejectedValue(new Error('timeout'));
  const view = render(<MyQuizScoresScreen />);
  await waitFor(() => expect(view.getByText('無法讀取測驗成績')).toBeTruthy());
  expect(view.queryByText(/還沒有測驗成績/)).toBeNull();

  jest
    .mocked(tcFetchCourseExams)
    .mockImplementation(async (id: number) => (id === 1 ? [exam] : []) as never);
  jest.mocked(tcFetchExamSubmissions).mockResolvedValue({ exam_score: 80 } as never);
  await act(async () => fireEvent.press(view.getByText('重新讀取')));
  await waitFor(() => expect(view.getByText('期中考')).toBeTruthy());
  expect(view.queryByText('無法讀取測驗成績')).toBeNull();
});

test('a partial failure keeps the scores it read and says the list is incomplete', async () => {
  jest
    .mocked(tcFetchCourseExams)
    .mockImplementation(async (id: number) =>
      id === 1 ? ([exam] as never) : Promise.reject(new Error('timeout')),
    );
  jest.mocked(tcFetchExamSubmissions).mockRejectedValue(new Error('timeout'));
  const view = render(<MyQuizScoresScreen />);
  await waitFor(() => expect(view.getByText('期中考')).toBeTruthy());
  expect(view.getByText(/有 1 門課的測驗沒有讀到，清單可能不完整/)).toBeTruthy();
  // An unread submission is unknown, never 未繳.
  expect(view.getByText('未取得')).toBeTruthy();
  expect(view.queryByText('未繳')).toBeNull();
});

test('with TronClass reading switched off, the page says so instead of "no scores"', () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const view = render(<MyQuizScoresScreen />);
  expect(view.getByText('這個版本沒有讀取 TronClass 測驗成績')).toBeTruthy();
  expect(view.queryByText(/還沒有測驗成績/)).toBeNull();
  expect(view.queryByText(/0 \/ 0/)).toBeNull();
  expect(tcFetchCourses).not.toHaveBeenCalled();
});
