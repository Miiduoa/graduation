import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import CourseScoresScreen from '../screens/CourseScoresScreen';
import { tcFetchSelfScore, tcFetchScoreItems, tcFetchCourseExams, tcFetchExamSubmissions, tcFetchHomeworkActivities } from '../services/tronClassClient';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
jest.mock('../services/tronClassClient', () => ({
  tcFetchSelfScore: jest.fn(), tcFetchScoreItems: jest.fn(), tcFetchCourseExams: jest.fn(), tcFetchExamSubmissions: jest.fn(), tcFetchHomeworkActivities: jest.fn(),
  tcBuildScoreUrl: () => 'https://school.example/score/42',
  tcBuildFileViewUrl: (_course: number, id: number) => `https://school.example/work/${id}`,
  tcBuildExamViewUrl: (_course: number, id: number) => `https://school.example/exam/${id}`,
}));
jest.mock('../services/tronClassWebUiGate', () => ({ webBrowserOpenWithPuTronClassGate: jest.fn() }));
jest.mock('../data/demoCoursesAdapter', () => ({ isDemoCourseId: () => false }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

test('partial school reads keep progress unknown and link loaded work to its original record', async () => {
  jest.mocked(tcFetchSelfScore).mockResolvedValue(null as never);
  jest.mocked(tcFetchScoreItems).mockRejectedValue(new Error('offline'));
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([{ id: 7, title: '已評作業', total_score: 100, student_score: 100, submitted: true }] as never);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([{ id: 8, title: '未取得測驗', total_score: 100, submitted_times: 0, type: 'exam' }] as never);
  jest.mocked(tcFetchExamSubmissions).mockRejectedValue(new Error('offline'));
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:42', groupName: '微積分' } }} />);
  await view.findByText(/評分項目、未取得測驗尚未取得；完整進度未知/);
  expect(view.getByText('課內成績目前不完整')).toBeTruthy();
  expect(view.getAllByText('待確認').length).toBeGreaterThan(0);
  expect(view.getByText('校方正式（TronClass）')).toBeTruthy();
  expect(view.queryByText('查看加權試算')).toBeNull();
  expect(view.queryByText(/以校方系統為準|📊/)).toBeNull();
  fireEvent.press(view.getByTestId('course-score-hw-7'));
  fireEvent.press(view.getByText('查看原始作業'));
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith('https://school.example/work/7');
  fireEvent.press(view.getByText('返回課內成績'));
  fireEvent.press(view.getByTestId('course-score-exam-8'));
  expect(view.getByText('這個評量結果未知')).toBeTruthy();
});

test('a complete read with weights offers the weighted outlook and its basis', async () => {
  jest.mocked(tcFetchSelfScore).mockResolvedValue(null as never);
  jest.mocked(tcFetchScoreItems).mockResolvedValue([] as never);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([
    { id: 1, title: 'ER Model 作業', total_score: 100, student_score: 80, submitted: true, weight: 40 },
    { id: 2, title: '期末專題', total_score: 100, student_score: null, submitted: true, weight: 60 },
  ] as never);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([] as never);
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:42', groupName: '資料庫系統' } }} />);
  await view.findByText('資料庫系統課內成績');
  expect(view.getByText('未公布')).toBeTruthy();
  expect(view.getByText('80 / 100 · 權重 40%')).toBeTruthy();
  fireEvent.press(view.getByText('查看加權試算'));
  expect(view.getByText('加權成績試算')).toBeTruthy();
  expect(view.getByText('加權試算依據')).toBeTruthy();
  fireEvent.press(view.getByText('返回課內成績'));
  fireEvent.press(view.getByTestId('course-score-hw-2'));
  expect(view.getByText('這個評分項目尚未公布')).toBeTruthy();
});

test('an empty course is not shown as an error', async () => {
  jest.mocked(tcFetchSelfScore).mockResolvedValue(null as never);
  jest.mocked(tcFetchScoreItems).mockResolvedValue([] as never);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([] as never);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([] as never);
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:42', groupName: '微積分' } }} />);
  expect(await view.findByText('尚無可顯示的課內成績')).toBeTruthy();
  expect(view.queryByText('課內成績目前不完整')).toBeNull();
});

test('an unreadable school total is 待確認, never 未公布, and a published total stays visible', async () => {
  jest.mocked(tcFetchSelfScore).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(tcFetchScoreItems).mockResolvedValue([] as never);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([] as never);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([] as never);
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:42', groupName: '微積分' } }} />);
  await view.findByText('課內成績目前不完整');
  expect(view.queryByText('未公布')).toBeNull();
  expect(view.getAllByText('待確認').length).toBeGreaterThan(0);
  jest.mocked(tcFetchSelfScore).mockResolvedValueOnce({ final_score: 86 } as never);
  jest.mocked(tcFetchScoreItems).mockRejectedValueOnce(new Error('offline'));
  const next = render(<CourseScoresScreen route={{ params: { groupId: 'tc:43', groupName: '統計' } }} />);
  await next.findByText('課內成績目前不完整');
  expect(next.getByText('86')).toBeTruthy();
});

test('when every school source fails it is a read failure, not an incomplete list', async () => {
  jest.mocked(tcFetchSelfScore).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(tcFetchScoreItems).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(tcFetchHomeworkActivities).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(tcFetchCourseExams).mockRejectedValueOnce(new Error('offline'));
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:44', groupName: '線性代數' } }} />);
  expect(await view.findByText('課內成績暫時無法讀取')).toBeTruthy();
  expect(view.queryByText('課內成績目前不完整')).toBeNull();
  expect(view.queryByText('線性代數課內成績')).toBeNull();
});

test('an open quiz without an attempt is 尚未作答, not 未繳交', async () => {
  jest.mocked(tcFetchSelfScore).mockResolvedValue(null as never);
  jest.mocked(tcFetchScoreItems).mockResolvedValue([] as never);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([] as never);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([
    { id: 9, title: '第十五週小考', total_score: 20, submitted_times: 0, is_closed: false, type: 'quiz' },
  ] as never);
  jest.mocked(tcFetchExamSubmissions).mockResolvedValue({ exam_score: null, exam_final_score: null } as never);
  const view = render(<CourseScoresScreen route={{ params: { groupId: 'tc:45', groupName: '統計' } }} />);
  expect(await view.findByText('尚未作答')).toBeTruthy();
  expect(view.queryByText('未繳交')).toBeNull();
});
