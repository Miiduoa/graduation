import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import MyQuizScoresScreen from '../screens/MyQuizScoresScreen';
import {
  tcFetchCourses,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
} from '../services/tronClassClient';

let mockEnabled = true;
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => mockEnabled }));
jest.mock('../services/tronClassClient', () => ({
  tcFetchCourses: jest.fn(),
  tcFetchCourseExams: jest.fn(),
  tcFetchExamSubmissions: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const courses = tcFetchCourses as jest.Mock;
const exams = tcFetchCourseExams as jest.Mock;
const subs = tcFetchExamSubmissions as jest.Mock;
const exam = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  id, title, type: 'quiz', module_id: 1, start_time: null, end_time: '2026-12-10T14:00:00+08:00',
  total_score: 20, submit_times: 0, submitted_times: 1, is_closed: false, score_percentage: '0', ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockEnabled = true;
  courses.mockResolvedValue([{ id: 1, name: '資料庫系統' }]);
  exams.mockResolvedValue([exam(11, '第十四週小考'), exam(12, '期末考', { type: 'exam' })]);
  subs.mockImplementation(async (id: number) =>
    id === 11
      ? { exam_score: 18, exam_final_score: null, exam_score_rule: 'highest', submissions: [{}] }
      : { exam_score: null, exam_final_score: null, exam_score_rule: 'highest', submissions: [{}] },
  );
});

async function mount() {
  const view = render(<MyQuizScoresScreen />);
  await act(async () => {});
  return view;
}

test('lists graded and pending quizzes with an average of graded items only', async () => {
  const view = await mount();
  expect(view.getByText('資料庫系統 · 第十四週小考')).toBeTruthy();
  expect(view.getByText('已批改')).toBeTruthy();
  expect(view.getByText('待批改')).toBeTruthy();
  expect(view.getByText('90%')).toBeTruthy();
  expect(view.getByText('1 / 2')).toBeTruthy();
});

test('a failed course list is a read failure, not an empty result', async () => {
  courses.mockRejectedValueOnce(new Error('offline'));
  const view = await mount();
  expect(view.getByTestId('quiz-scores-failed')).toBeTruthy();
  expect(view.queryByText('尚無測驗成績')).toBeNull();
});

test('an unreadable score is 待確認 and a failed course marks the list partial', async () => {
  courses.mockResolvedValue([{ id: 1, name: '資料庫系統' }, { id: 2, name: '管理學' }]);
  exams.mockImplementation(async (id: number) => {
    if (id === 2) throw new Error('timeout');
    return [exam(11, '第十四週小考')];
  });
  subs.mockRejectedValue(new Error('timeout'));
  const view = await mount();
  expect(view.getByTestId('quiz-scores-partial')).toBeTruthy();
  expect(view.getAllByText('待確認').length).toBe(2);
  expect(view.queryByText('待批改')).toBeNull();
});

test('a filter without results offers 顯示全部', async () => {
  exams.mockResolvedValue([exam(11, '第十四週小考')]);
  const view = await mount();
  fireEvent.press(view.getByRole('tab', { name: '考試' }));
  expect(view.getByText('這個篩選沒有測驗成績')).toBeTruthy();
  fireEvent.press(view.getByText('顯示全部'));
  expect(view.getByText('資料庫系統 · 第十四週小考')).toBeTruthy();
});

test('opening a row shows its detail and returns to the list', async () => {
  const view = await mount();
  fireEvent.press(view.getByTestId('quiz-row-1-11'));
  expect(view.getByText('測驗成績明細')).toBeTruthy();
  expect(view.getByText('18 / 20')).toBeTruthy();
  fireEvent.press(view.getByText('返回測驗成績'));
  expect(view.getByTestId('quiz-scores-summary')).toBeTruthy();
});

test('without a course platform connection nothing is fetched', async () => {
  mockEnabled = false;
  const view = await mount();
  expect(view.getByText('課程平台尚未連線')).toBeTruthy();
  expect(courses).not.toHaveBeenCalled();
});

test('an open quiz with no attempt is not shown as awaiting grading', async () => {
  exams.mockResolvedValue([exam(13, '第十五週小考', { submitted_times: 0, is_closed: false })]);
  subs.mockResolvedValue({ exam_score: null, exam_final_score: null, exam_score_rule: 'highest', submissions: [] });
  const view = await mount();
  expect(view.getByText('尚未作答')).toBeTruthy();
  expect(view.queryByText('待批改')).toBeNull();
});
