import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { emptyOralExamPlayState, type OralExamPlayState } from '@campus/shared/src/oralExamDemo';
import * as oralExamStore from '../services/oralExamDemoStore';
import OralExamDemoScreen from '../screens/OralExamDemoScreen';
import LoginLandingScreen from '../screens/LoginLandingScreen';
import { safeNavigate } from '../utils/safeNavigate';

const mockNavigation = { navigate: jest.fn() };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({ session: null, loading: false, pendingLogout: false, error: '' }),
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' }, selectionReady: true }),
}));
jest.mock('../components/SchoolBrowsingControl', () => ({ SchoolBrowsingControl: () => null }));
jest.mock('../components/TodayTimetablePanel', () => ({ TodayTimetablePanel: () => null }));
jest.mock('../services/schoolLoginAvailability', () => ({
  getSchoolLoginAvailabilityState: () => 'unavailable',
  isSchoolLoginEntryAvailable: () => false,
  loadSchoolLoginProviderKinds: jest.fn(async () => []),
}));
jest.mock('../ui/useThemeStyleSheet', () => ({
  useThemeStyleSheet: <T,>(create: () => T) => create(),
}));

test('landing opens the isolated oral-exam workspace without school login', () => {
  const view = render(<LoginLandingScreen />);
  fireEvent.press(view.getByRole('button', { name: '更多入口' }));
  fireEvent.press(view.getByTestId('oral-exam-demo-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'OralExamDemo');
  expect(view.queryByText('示範工具')).toBeNull();
});

test('student can submit homework and check in on labelled demo data', () => {
  const view = render(<OralExamDemoScreen />);
  expect(view.getByTestId('oral-exam-demo')).toBeTruthy();
  expect(view.getAllByText(/示範學生王小明/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByTestId('oral-exam-submit-hw'));
  fireEvent.press(view.getByTestId('oral-exam-check-in'));
  expect(view.getAllByText(/已繳交/).length).toBeGreaterThan(0);
  expect(view.getAllByText(/已簽到/).length).toBeGreaterThan(0);
});

test('teacher approval is visible on the student leave status after the role round-trip', () => {
  const view = render(<OralExamDemoScreen />);
  fireEvent.press(view.getByTestId('oral-exam-request-leave'));
  expect(view.getByTestId('oral-exam-leave-status')).toBeTruthy();
  expect(view.getByText(/病假：待審/)).toBeTruthy();
  expect(view.getByText('病假待審 · 示範')).toBeTruthy();
  fireEvent.press(view.getByTestId('oral-exam-role-teacher'));
  expect(view.getByText('待審')).toBeTruthy();
  fireEvent.press(view.getByTestId('oral-exam-approve-leave'));
  expect(view.getByText('已核准')).toBeTruthy();
  fireEvent.press(view.getByTestId('oral-exam-role-student'));
  expect(view.getByTestId('oral-exam-leave-status')).toBeTruthy();
  expect(view.getAllByText(/已核准/).length).toBeGreaterThan(0);
});

test('grade, pickup and school announcement handoffs reach the student', () => {
  const view = render(<OralExamDemoScreen />);
  fireEvent.press(view.getByTestId('oral-exam-role-teacher'));
  expect(view.getAllByText(/示範教師林佳蓉/).length).toBeGreaterThan(0);
  expect(view.getAllByText(/成績冊/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByTestId('oral-exam-publish-grade'));
  expect(view.getAllByText(/已發布/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByTestId('oral-exam-role-merchant'));
  expect(view.getAllByText(/示範店長黃阿英/).length).toBeGreaterThan(0);
  expect(view.getByText(/正式環境未開放線上點餐/)).toBeTruthy();
  expect(view.queryByText(/82 分已發布/)).toBeNull();
  fireEvent.press(view.getByTestId('oral-exam-ready-order'));
  expect(view.getAllByText(/可取餐/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByTestId('oral-exam-role-school_admin'));
  fireEvent.press(view.getByRole('button', { name: '發布示範公告' }));
  fireEvent.press(view.getByTestId('oral-exam-role-ops'));
  expect(view.queryByText(/82 分已發布|咖哩雞腿飯可取餐/)).toBeNull();
  fireEvent.press(view.getByTestId('oral-exam-role-student'));
  expect(view.getByText(/ER 圖與正規化.*82 分已發布/)).toBeTruthy();
  expect(view.getByText(/空調維護延長/)).toBeTruthy();
  expect(view.getByText(/訂單可取餐/)).toBeTruthy();
});

test('ops view does not claim access to other tenants', () => {
  const view = render(<OralExamDemoScreen />);
  fireEvent.press(view.getByTestId('oral-exam-role-ops'));
  expect(view.getAllByText(/示範營運吳平台/).length).toBeGreaterThan(0);
  expect(view.getByText(/其他租戶可見：否/)).toBeTruthy();
  expect(view.getByText(/學號登入：關/)).toBeTruthy();
});


test('late demo hydration preserves early user actions and untouched stored fields', async () => {
  let resolveRead!: (value: OralExamPlayState) => void;
  const read = jest.spyOn(oralExamStore, 'readOralExamPlayState').mockImplementation(
    () => new Promise((resolve) => { resolveRead = resolve; }),
  );
  const write = jest.spyOn(oralExamStore, 'writeOralExamPlayState').mockResolvedValue(undefined);
  try {
    const view = render(<OralExamDemoScreen />);
    fireEvent.press(view.getByTestId('oral-exam-submit-hw'));
    expect(view.getAllByText(/已繳交/).length).toBeGreaterThan(0);
    expect(write).not.toHaveBeenCalled();

    await act(async () => {
      resolveRead({ ...emptyOralExamPlayState(), attendanceCheckedIn: true });
    });

    expect(view.getAllByText(/已繳交/).length).toBeGreaterThan(0);
    expect(view.getAllByText(/已簽到/).length).toBeGreaterThan(0);
    await waitFor(() => expect(write).toHaveBeenCalledWith({
      ...emptyOralExamPlayState(), assignmentSubmitted: true, attendanceCheckedIn: true,
    }));
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

test('reset before demo hydration does not restore stale stored actions', async () => {
  let resolveRead!: (value: OralExamPlayState) => void;
  const read = jest.spyOn(oralExamStore, 'readOralExamPlayState').mockImplementation(
    () => new Promise((resolve) => { resolveRead = resolve; }),
  );
  const write = jest.spyOn(oralExamStore, 'writeOralExamPlayState').mockResolvedValue(undefined);
  try {
    const view = render(<OralExamDemoScreen />);
    fireEvent.press(view.getByTestId('oral-exam-submit-hw'));
    fireEvent.press(view.getByTestId('oral-exam-reset'));
    expect(view.getByText('還原示範狀態？')).toBeTruthy();
    fireEvent.press(view.getByTestId('oral-exam-reset-confirm-button'));
    await act(async () => {
      resolveRead({ ...emptyOralExamPlayState(), assignmentSubmitted: true, orderReady: true });
    });
    expect(view.queryAllByText(/已繳交/)).toHaveLength(0);
    await waitFor(() => expect(write).toHaveBeenCalledWith(emptyOralExamPlayState()));
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

test('demo forwards committed snapshots immediately and handles a rejected write', async () => {
  let rejectWrite!: (reason: Error) => void;
  const read = jest.spyOn(oralExamStore, 'readOralExamPlayState')
    .mockResolvedValue(emptyOralExamPlayState());
  const write = jest.spyOn(oralExamStore, 'writeOralExamPlayState')
    .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectWrite = reject; }))
    .mockResolvedValue(undefined);
  try {
    const view = render(<OralExamDemoScreen />);
    await act(async () => {});
    expect(write).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('oral-exam-submit-hw'));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    fireEvent.press(view.getByTestId('oral-exam-check-in'));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    await act(async () => { rejectWrite(new Error('storage unavailable')); });
    expect(write).toHaveBeenLastCalledWith({
      ...emptyOralExamPlayState(), assignmentSubmitted: true, attendanceCheckedIn: true,
    });
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});


test('switching demo roles resets the scroll workspace without losing shared actions', async () => {
  const read = jest.spyOn(oralExamStore, 'readOralExamPlayState').mockResolvedValue(emptyOralExamPlayState());
  const write = jest.spyOn(oralExamStore, 'writeOralExamPlayState').mockResolvedValue(undefined);
  try {
    const view = render(<OralExamDemoScreen />);
    await act(async () => {});
    const studentScroll = view.getByTestId('oral-exam-role-scroll');
    fireEvent.press(view.getByTestId('oral-exam-request-leave'));
    fireEvent.press(view.getByTestId('oral-exam-role-teacher'));
    expect(view.getByTestId('oral-exam-active-role-teacher')).toBeTruthy();
    expect(view.queryByTestId('oral-exam-active-role-student')).toBeNull();
    const teacherScroll = view.getByTestId('oral-exam-role-scroll');
    expect(teacherScroll).not.toBe(studentScroll);
    fireEvent.press(view.getByTestId('oral-exam-role-teacher'));
    expect(view.getByTestId('oral-exam-role-scroll')).toBe(teacherScroll);
    fireEvent.press(view.getByTestId('oral-exam-approve-leave'));
    fireEvent.press(view.getByTestId('oral-exam-role-student'));
    expect(view.getByTestId('oral-exam-active-role-student')).toBeTruthy();
    expect(view.getByTestId('oral-exam-role-scroll')).not.toBe(teacherScroll);
    expect(view.getAllByText(/已核准/).length).toBeGreaterThan(0);
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

test('teacher without a leave request sees the demo empty state', () => {
  const view = render(<OralExamDemoScreen />);
  fireEvent.press(view.getByTestId('oral-exam-role-teacher'));
  expect(view.getByText('尚無請假可審核 · 示範')).toBeTruthy();
  expect(view.getByTestId('oral-exam-approve-leave')).toBeDisabled();
});
