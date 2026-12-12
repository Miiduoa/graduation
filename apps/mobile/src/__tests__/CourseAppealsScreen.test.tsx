import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import CourseAppealsScreen from '../screens/CourseAppealsScreen';
import {
  createCourseAppeal,
  listCourseAppeals,
  loadAppealTeacherStatus,
  loadPersonalTimetable,
} from '../services/personalTimetable';

const mockUser = { uid: 'stu' };
const mockSchool = { id: 'pu' };
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../services/personalTimetable', () => ({
  appealOfferingId: (course: { name: string; teacher?: string }) =>
    `${course.name}｜${course.teacher}`,
  createCourseAppeal: jest.fn(async () => 'r1'),
  listCourseAppeals: jest.fn(async () => []),
  loadAppealTeacherStatus: jest.fn(async () => ({})),
  loadPersonalTimetable: jest.fn(),
  withdrawCourseAppeal: jest.fn(),
}));

const NO_TEACHER = '這門課還沒對應老師，申訴暫時只有學校看得到。';
const course = {
  id: 'c1',
  name: '資料庫',
  teacher: '王老師',
  day: 1,
  start: 3,
  end: 4,
  room: '主顧303',
  color: 'blue',
};
const pending = {
  id: 'a1',
  schoolId: 'pu',
  studentUid: 'stu',
  courseId: 'c1',
  courseName: '資料庫',
  offeringId: '資料庫｜王老師',
  title: '期中考成績',
  body: '第三題的分數',
  status: 'pending',
  teacherNote: '',
  createdAt: '2026-10-01',
  updatedAt: '2026-10-01',
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(loadPersonalTimetable)
    .mockResolvedValue({
      courses: [course],
      meta: {},
      shareWithFriends: false,
      schoolId: 'pu',
    } as never);
});

jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));

async function submitOne() {
  await waitFor(() => expect(screen.getByTestId('appeal-course')).toBeTruthy());
  fireEvent.press(screen.getByTestId('appeal-course'));
  fireEvent.press(screen.getByTestId('appeal-course-sheet-c1'));
  fireEvent.press(screen.getByTestId('appeal-category'));
  fireEvent.press(screen.getByTestId('appeal-category-sheet-other'));
  fireEvent.changeText(screen.getByPlaceholderText('主旨'), '出缺席紀錄');
  fireEvent.changeText(screen.getByPlaceholderText('申訴說明'), '當天有請假單可以補');
  await act(async () => {
    fireEvent.press(screen.getByText('確認送出申訴'));
  });
}

it('shows the renamed title and no removed captions', async () => {
  render(<CourseAppealsScreen />);
  await waitFor(() => expect(screen.getByText('課務申訴')).toBeTruthy());
  expect(screen.queryByText('課程申訴')).toBeNull();
  expect(screen.queryByText('選一門課')).toBeNull();
  expect(screen.queryByText('說明（至少八個字）')).toBeNull();
  expect(screen.queryByText('請先登入再送出申訴。')).toBeNull();
  expect(screen.getByText('尚未送出')).toBeTruthy();
});

it('沒有對應老師：處理對象為學校，送出後說只有學校看得到', async () => {
  jest.mocked(listCourseAppeals).mockResolvedValue([pending] as never);
  jest.mocked(loadAppealTeacherStatus).mockResolvedValue({});
  render(<CourseAppealsScreen />);
  await submitOne();
  expect(createCourseAppeal).toHaveBeenCalledWith(
    expect.objectContaining({ courseId: 'c1', title: '出缺席紀錄', body: '當天有請假單可以補' }),
    expect.any(String),
    expect.any(Array),
  );
  await waitFor(() => expect(screen.getByText(NO_TEACHER)).toBeTruthy());
  expect(screen.getByText('課務申訴紀錄')).toBeTruthy();
  // The receipt names the course, subject and state of the appeal just sent.
  expect(screen.getByTestId('appeal-receipt')).toBeTruthy();
  expect(screen.getByText('資料庫')).toBeTruthy();
  expect(screen.getByText('出缺席紀錄')).toBeTruthy();
  expect(screen.getByText('待處理')).toBeTruthy();
  expect(screen.queryByText(/會通知/)).toBeNull();
  expect(createCourseAppeal).toHaveBeenCalledTimes(1);
  // Past appeals (status, teacher reply, withdraw) live in 申請進度.
  fireEvent.press(screen.getByText('申請進度'));
  expect(jest.mocked(require('../app/rootNavigation').rootNavigateNested)).toHaveBeenCalledWith(
    '學習',
    'RequestProgress',
  );
});

it('before sending, the composer shows the school as handler when the course has no teacher', async () => {
  render(<CourseAppealsScreen />);
  await waitFor(() => expect(screen.getByTestId('appeal-course')).toBeTruthy());
  fireEvent.press(screen.getByTestId('appeal-course'));
  fireEvent.press(screen.getByTestId('appeal-course-sheet-c1'));
  await waitFor(() => expect(screen.getByText('學校')).toBeTruthy());
  expect(screen.queryByText('此課程老師')).toBeNull();
  expect(createCourseAppeal).not.toHaveBeenCalled();
});

it('有對應老師：處理對象為此課程老師，送出後是「已送出，等老師看。」', async () => {
  jest.mocked(listCourseAppeals).mockResolvedValue([]);
  jest.mocked(loadAppealTeacherStatus).mockResolvedValue({ '資料庫｜王老師': true });
  render(<CourseAppealsScreen />);
  await waitFor(() => expect(screen.getByTestId('appeal-course')).toBeTruthy());
  fireEvent.press(screen.getByTestId('appeal-course'));
  fireEvent.press(screen.getByTestId('appeal-course-sheet-c1'));
  await waitFor(() => expect(screen.getByText('此課程老師')).toBeTruthy());
  await submitOne();
  await waitFor(() => expect(screen.getByText('已送出，等老師看。')).toBeTruthy());
  expect(screen.queryByText(NO_TEACHER)).toBeNull();
});

it('a pending appeal with the same subject shows the duplicate state without writing', async () => {
  jest.mocked(listCourseAppeals).mockResolvedValue([{ ...pending, title: '出缺席紀錄' }] as never);
  render(<CourseAppealsScreen />);
  await submitOne();
  expect(createCourseAppeal).not.toHaveBeenCalled();
  expect(screen.getByText('已有相同申訴')).toBeTruthy();
});

it('an attendance appeal opened from a session composes the subject and shows the record', async () => {
  render(
    <CourseAppealsScreen
      route={{
        params: {
          courseName: '資料庫',
          category: 'attendance',
          sessionId: 's1',
          sessionDate: '2026-12-11T02:00:00Z',
          recordedStatus: '尚無簽到紀錄',
        },
      }}
    />,
  );
  await waitFor(() => expect(screen.getByText('12/11 課堂點名')).toBeTruthy());
  expect(screen.getByText('尚無簽到紀錄')).toBeTruthy();
  fireEvent.changeText(screen.getByPlaceholderText('申訴說明'), '當天有掃碼但沒有紀錄');
  await act(async () => {
    fireEvent.press(screen.getByText('確認送出申訴'));
  });
  expect(createCourseAppeal).toHaveBeenCalledWith(
    expect.objectContaining({ courseId: 'c1', title: '12/11 出席紀錄核對' }),
    expect.any(String),
    expect.any(Array),
  );
});
