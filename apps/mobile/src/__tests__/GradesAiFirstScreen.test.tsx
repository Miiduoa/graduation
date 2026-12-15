import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import GradesAiFirstScreen from '../screens/GradesAiFirstScreen';
import { safeNavigate } from '../utils/safeNavigate';

// Replaces the deleted GradesScreen.test.tsx (that screen was already unreachable at a81cdb51):
// the live 成績 screen must keep non-numeric results neutral, switch between the current and
// earlier semesters, and open each row's source record.
const mockListGrades = jest.fn();
const mockNavigation = { navigate: jest.fn() };
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'student-a' }, profile: { uid: 'student-a', schoolId: 'pu', role: 'student' } }),
}));
jest.mock('../data/firebaseSource', () => ({ firebaseSource: { listGrades: (...args: unknown[]) => mockListGrades(...args) } }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-navigation/native', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: {} }),
    useFocusEffect: (effect: () => void | (() => void)) => ReactActual.useEffect(effect, [effect]),
  };
});

const row = (id: string, semester: string, publishedAt: string, extra: Record<string, unknown>) => ({
  id, userId: 'student-a', schoolId: 'pu', courseId: id, courseName: id, credits: 3, semester, publishedAt,
  gradeSource: 'school-official', ...extra,
});

beforeEach(() => jest.clearAllMocks());

test('pending and text results stay verbatim and neutral, earlier semesters stay reachable, rows open the source record', async () => {
  const pending = row('專題討論', '115_1', '2026-02-01T00:00:00Z', { letterGrade: '成績處理中' });
  mockListGrades.mockResolvedValue([
    pending,
    row('資料庫', '115_1', '2026-02-02T00:00:00Z', { score: 86 }),
    row('微積分', '114_2', '2025-07-01T00:00:00Z', { score: 70 }),
    // Another account's or another campus' row is never shown.
    { ...row('他人課程', '115_1', '2026-02-02T00:00:00Z', { score: 99 }), userId: 'student-b' },
  ]);
  const view = render(<GradesAiFirstScreen />);
  expect(await view.findByText('成績處理中')).toBeTruthy();
  expect(mockListGrades).toHaveBeenCalledWith('student-a', undefined, 'pu');
  expect(view.getByText('86')).toBeTruthy();
  expect(view.queryByText('他人課程')).toBeNull();
  expect(view.queryByText(/^0(\.0+)?$/)).toBeNull();
  // Earlier semesters are one toggle away.
  expect(view.queryByText('微積分')).toBeNull();
  fireEvent.press(view.getByText('全部學期'));
  expect(view.getByText('微積分')).toBeTruthy();
  fireEvent.press(view.getByText('只看本學期'));
  expect(view.queryByText('微積分')).toBeNull();
  fireEvent.press(view.getByLabelText('專題討論，成績處理中'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'GradeRecordDetail', { grade: pending });
});

test('a read failure is an error with retry, never an empty semester', async () => {
  mockListGrades.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([
    row('資料庫', '115_1', '2026-02-02T00:00:00Z', { score: 86 }),
  ]);
  const view = render(<GradesAiFirstScreen />);
  expect(await view.findByText('成績讀取失敗')).toBeTruthy();
  expect(view.queryByText('本學期還沒有已公布的成績')).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  expect(await view.findByText('86')).toBeTruthy();
});
