import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CourseModulesScreen } from '../screens/CourseModulesScreen';
import {
  tcFetchModules,
  tcFetchCourseActivities,
  tcFetchCourseExams,
  tcFetchHomeworkActivities,
  tcFetchHomeworkDetail,
  tcFetchHomeworkSubmissions,
  type TCHomeworkDetail,
} from '../services/tronClassClient';
import {
  guardTronClassWebAccessOrAlert,
  webBrowserOpenWithPuTronClassGate,
} from '../services/tronClassWebUiGate';
import { demoFetchModules, demoFetchCourseActivities, isDemoCourseId } from '../data/demoCoursesAdapter';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';

const mockNavigation = { navigate: jest.fn(), push: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'student' } }) }));
jest.mock('../data/demoCoursesAdapter', () => ({
  isDemoCourseId: jest.fn(() => false),
  demoFetchModules: jest.fn(() => []),
  demoFetchCourseActivities: jest.fn(() => []),
  demoFetchCourseExams: jest.fn(() => []),
  demoFetchHomeworkActivities: jest.fn(() => []),
}));
jest.mock('../services/tronClassDataEnabled', () => ({
  ...jest.requireActual('../services/tronClassDataEnabled'),
  isTronClassDataFetchEnabled: jest.fn(() => true),
}));
jest.mock('../services/tronClassClient', () => ({
  tcFetchModules: jest.fn(),
  tcFetchCourseActivities: jest.fn(),
  tcFetchCourseExams: jest.fn(),
  tcFetchHomeworkActivities: jest.fn(),
  tcFetchHomeworkDetail: jest.fn(),
  tcFetchHomeworkSubmissions: jest.fn(),
}));
jest.mock('../services/tronClassWebUiGate', () => ({
  guardTronClassWebAccessOrAlert: jest.fn(() => true),
  webBrowserOpenWithPuTronClassGate: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isDemoCourseId).mockReturnValue(false);
  jest.mocked(demoFetchModules).mockReturnValue([]);
  jest.mocked(demoFetchCourseActivities).mockReturnValue([]);
  jest.mocked(tcFetchModules).mockResolvedValue([
    { id: 7, course_id: 42, name: '第一章', sort: 1, is_hidden: false, syllabuses: [] },
  ]);
  jest.mocked(tcFetchCourseActivities).mockResolvedValue([]);
  jest.mocked(tcFetchCourseExams).mockResolvedValue([]);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([
    { id: 9, title: '閱讀作業', module_id: 7, homework_submissions: [] },
  ]);
  jest.mocked(tcFetchHomeworkSubmissions).mockResolvedValue([]);
});

async function openHomework(description: string | null) {
  jest.mocked(tcFetchHomeworkDetail).mockResolvedValue({
    id: 9,
    course_id: 42,
    title: '閱讀作業',
    description,
    total_score: 100,
    attachments: [],
  } as TCHomeworkDetail);
  const view = render(
    <CourseModulesScreen
      navigation={mockNavigation}
      route={{ params: { groupId: 42, groupName: '程式設計' } }}
    />,
  );
  fireEvent.press(await view.findByText('第一章'));
  fireEvent.press(view.getByText('閱讀作業'));
  expect(tcFetchHomeworkDetail).toHaveBeenCalledWith(42, 9);
  expect(view.getByText('作業資訊')).toBeTruthy();
  expect(view.getByText('滿分')).toBeTruthy();
  expect(view.getByText('100')).toBeTruthy();
  return view;
}

test.each([
  ['paragraph and line boundaries', '<p>第一題</p><p>第二題<br>附註</p>', '第一題 第二題 附註'],
  ['inline formatting', '請<b>閱讀</b>教材並<i>作答</i>。', '請 閱讀 教材並 作答 。'],
  ['quoted attributes', '<p title="1 > 0">保留說明</p><img alt="不可顯示的屬性" src="x">', '保留說明'],
  ['entities and comparisons', '<p>A &amp; B&nbsp;：x &lt; 3，y &gt; 1；&#x8ACB;&#30475;</p>', 'A & B ：x < 3，y > 1；請看'],
  ['plain text', '  請閱讀第三章，回答第 1–3 題。  ', '請閱讀第三章，回答第 1–3 題。'],
])('keeps %s readable in native text', async (_case, input, expected) => {
  const view = await openHomework(input);
  const description = view.getByText(expected, { exact: true });
  expect(description.props.numberOfLines).toBe(5);
  expect(description.props.children).toBe(expected);
  expect(view.queryByTestId('mock-webview')).toBeNull();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

test.each([
  ['script and style bodies', '<SCRIPT type="text/javascript">alert(1)</Script ><style>body{display:none}</style><p>正常題目</p>', '正常題目'],
  ['comment and event handler', '<!-- 隱藏註解 --><img src="x" onerror="alert(1)"><p>正常題目</p>', '正常題目'],
  ['unfinished script tag', '<p>正常題目</p><script', '正常題目'],
  ['unfinished script body', '<p>正常題目</p><script>alert(1)', '正常題目'],
  ['tag removal between markup fragments', '&lt;scr<b></b>ipt&gt;alert(1)&lt;/scr<b></b>ipt&gt;', '<scr ipt>alert(1)</scr ipt>'],
  ['comment removal between markup fragments', '&lt;scr<!-- gap -->ipt&gt;', '<scr ipt>'],
])('does not expose or reconstruct markup from %s', async (_case, input, expected) => {
  const view = await openHomework(input);
  const description = view.getByText(expected, { exact: true });
  expect(description.props.children).toBe(expected);
  expect(description.props.children).not.toMatch(/<script\b/i);
  expect(view.queryByTestId('mock-webview')).toBeNull();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

test('keeps encoded HTML examples as inert Text and opens the exact bound assignment only on request', async () => {
  const expected = '<script>alert(1)</script>';
  const view = await openHomework('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(view.getByText(expected).props.children).toBe(expected);
  expect(view.queryByTestId('mock-webview')).toBeNull();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '開啟作業與繳交紀錄' }));
  expect(mockNavigation.push).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 42, homeworkId: 9 });
  expect(guardTronClassWebAccessOrAlert).not.toHaveBeenCalled();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

test('bounds long descriptions while preserving the assignment card', async () => {
  const expected = '文'.repeat(8_000);
  const view = await openHomework(`<p>${'文'.repeat(30_000)}</p>`);
  expect(view.getByText(expected).props.children).toBe(expected);
  expect(view.getByRole('button', { name: '開啟作業與繳交紀錄' })).toBeTruthy();
});

test.each([null, ''])('keeps missing description %p out of the text preview', async (description) => {
  const view = await openHomework(description);
  expect(view.UNSAFE_getAllByType(Text).filter((node) => node.props.numberOfLines === 5)).toHaveLength(0);
  expect(view.getByRole('button', { name: '開啟作業與繳交紀錄' })).toBeTruthy();
});

test('offers same-course school activities when the legacy material list is empty', async () => {
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([]);
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId: 42, groupName: '程式設計' } }} />);
  const entry = await view.findByRole('button', { name: '成績與其他活動' });
  expect(StyleSheet.flatten(entry.props.style).minHeight).toBeGreaterThanOrEqual(44);
  expect(entry.props.focusable).toBe(true);
  fireEvent.press(entry);
  expect(mockNavigation.push).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 42, view: 'school' });
  expect(view.getByText('這次未取得教材、作業或測驗')).toBeTruthy();
  expect(view.queryByText(/老師尚未發布/)).toBeNull();
  expect(view.queryByText('到課程討論看看')).toBeNull();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

test('keeps a school-activity entry beside available material without changing the material flow', async () => {
  jest.mocked(tcFetchCourseActivities).mockResolvedValue([
    { id: 31, title: '第一週講義', type: 'page', module_id: 7, start_time: null, end_time: null, uploads: [] },
  ]);
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([]);
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId: '42', groupName: '程式設計' } }} />);
  fireEvent.press(await view.findByText('第一章'));
  expect(view.getByText('第一週講義')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '成績與其他活動' }));
  expect(mockNavigation.push).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 42, view: 'school' });
  expect(guardTronClassWebAccessOrAlert).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

test('does not turn swallowed legacy source failures into a teacher publication claim', async () => {
  for (const request of [tcFetchModules, tcFetchCourseActivities, tcFetchCourseExams, tcFetchHomeworkActivities]) {
    jest.mocked(request).mockRejectedValue(new Error('synthetic source unavailable'));
  }
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId: 42, groupName: '程式設計' } }} />);
  expect(await view.findByText('這次未取得教材、作業或測驗')).toBeTruthy();
  expect(view.queryByText(/老師尚未發布/)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '成績與其他活動' }));
  expect(mockNavigation.push).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 42, view: 'school' });
});

test('uses the same course destination when navigation exposes navigate without push', async () => {
  jest.mocked(tcFetchHomeworkActivities).mockResolvedValue([]);
  const navigation = { navigate: jest.fn() };
  const view = render(<CourseModulesScreen navigation={navigation}
    route={{ params: { groupId: 42, groupName: '程式設計' } }} />);
  fireEvent.press(await view.findByRole('button', { name: '成績與其他活動' }));
  expect(navigation.navigate).toHaveBeenCalledTimes(1);
  expect(navigation.navigate).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 42, view: 'school' });
  expect(mockNavigation.push).not.toHaveBeenCalled();
});

test.each([71378, 71282, 71240, 71393, 77418])('preserves the existing empty demo course %s without a real school destination', async courseId => {
  jest.mocked(isDemoCourseId).mockImplementation(id => Number(id) === courseId);
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId: courseId, groupName: '示範課程' } }} />);
  expect(await view.findByText('此課程還沒上傳教材')).toBeTruthy();
  expect(view.queryByRole('button', { name: '成績與其他活動' })).toBeNull();
  fireEvent.press(view.getByText('到課程討論看看'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('CourseDiscussion', {
    groupId: String(courseId), groupName: '示範課程',
  });
  expect(mockNavigation.push).not.toHaveBeenCalled();
  expect(tcFetchCourseActivities).not.toHaveBeenCalled();
});

test('keeps available demo materials local without adding a real school shortcut', async () => {
  jest.mocked(isDemoCourseId).mockImplementation(id => Number(id) === 71378);
  jest.mocked(demoFetchModules).mockReturnValue([
    { id: 7, course_id: 71378, name: '示範章節', sort: 1, is_hidden: false, syllabuses: [] },
  ]);
  jest.mocked(demoFetchCourseActivities).mockReturnValue([
    { id: 31, title: '示範講義', type: 'page', module_id: 7, start_time: null, end_time: null, uploads: [] },
  ]);
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId: '71378', groupName: '示範課程' } }} />);
  fireEvent.press(await view.findByText('示範章節'));
  expect(view.getByText('示範講義')).toBeTruthy();
  expect(view.queryByRole('button', { name: '成績與其他活動' })).toBeNull();
  expect(tcFetchCourseActivities).not.toHaveBeenCalled();
});

test.each([undefined, null, 0, -42, 42.5, Infinity, Number.MAX_SAFE_INTEGER + 1,
  'NaN', '42.5', '0x2a', true, [42]])('rejects an invalid school course selector before source access or navigation: %j', async groupId => {
  const view = render(<CourseModulesScreen navigation={mockNavigation}
    route={{ params: { groupId, groupName: '不明課程' } }} />);
  await act(async () => undefined);
  expect(view.getByText('缺少課程資訊')).toBeTruthy();
  expect(view.queryByRole('button', { name: '成績與其他活動' })).toBeNull();
  expect(tcFetchModules).not.toHaveBeenCalled();
  expect(tcFetchCourseActivities).not.toHaveBeenCalled();
  expect(tcFetchCourseExams).not.toHaveBeenCalled();
  expect(tcFetchHomeworkActivities).not.toHaveBeenCalled();
  expect(mockNavigation.push).not.toHaveBeenCalled();
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
});

test('when every course read fails, the page offers a retry instead of "no materials"', async () => {
  for (const read of [tcFetchModules, tcFetchCourseActivities, tcFetchCourseExams, tcFetchHomeworkActivities]) {
    jest.mocked(read).mockRejectedValue(new Error('timeout'));
  }
  const view = render(<CourseModulesScreen route={{ params: { groupId: '42', groupName: '資料結構' } }} />);
  expect(await view.findByText('這次未取得教材、作業或測驗')).toBeTruthy();
  expect(view.queryByText('此課程還沒上傳教材')).toBeNull();
  for (const read of [tcFetchModules, tcFetchCourseActivities, tcFetchCourseExams, tcFetchHomeworkActivities]) {
    jest.mocked(read).mockClear();
  }
  fireEvent.press(view.getByRole('button', { name: '重新讀取' }));
  await waitFor(() => expect(tcFetchModules).toHaveBeenCalledTimes(1));
});

test('a partial read keeps what arrived and says the list may be incomplete', async () => {
  jest.mocked(tcFetchCourseExams).mockRejectedValue(new Error('timeout'));
  const view = render(<CourseModulesScreen route={{ params: { groupId: '42', groupName: '資料結構' } }} />);
  expect(await view.findByText('第一章')).toBeTruthy();
  expect(view.getByText('有部分課程內容沒有讀到，清單可能不完整；下拉可以重新讀取。')).toBeTruthy();
});

test('with TronClass reading switched off, a real course says so instead of "no materials"', () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  try {
    const view = render(<CourseModulesScreen route={{ params: { groupId: '42', groupName: '資料結構' } }} />);
    expect(view.getByText('這個版本沒有讀取 TronClass 教材')).toBeTruthy();
    expect(view.queryByText('此課程還沒上傳教材')).toBeNull();
    expect(tcFetchModules).not.toHaveBeenCalled();
  } finally {
    jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  }
});
