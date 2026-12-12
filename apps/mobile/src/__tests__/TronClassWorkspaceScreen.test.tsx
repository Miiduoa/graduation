import React from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { NavigationContainer, NavigationContext, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NuniError } from '@campus/shared/src/nuni';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import * as nativeTransport from '../services/tronClassNativeTransport';
import { TronClassWorkspaceScreen } from '../screens/TronClassWorkspaceScreen';
import { TronClassSchoolForm } from '../screens/tronclass/TronClassSchoolForm';
import { TronClassCourseExams } from '../screens/tronclass/TronClassCourseExams';
import { AIButton } from '../ui/aiFirst';
import { createNativeTronClassClient, type NativeTronClassClient } from '../services/tronClassIntegration';
import { retainNativeTronClassAttendanceRevision } from '../services/tronClassAttendanceAttempts';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import { safeNavigate } from '../utils/safeNavigate';
import {
  saveNativeTronClassPending,
  readNativeTronClassPending,
  clearNativeTronClassPending,
} from '../services/tronClassNativeDraft';
import {
  acknowledged,
  availability,
  connection,
  disconnected,
  homework,
  nextRevision,
  operationId,
  preparation,
  revision,
  snapshot,
  studentKey,
  submissionHistory,
} from './fixtures/tronClassIntegration';
import { fileBytes, directories, deleted, resetFileSystem } from './fixtures/tronClassFileSystem';

const accountA = 'pa_11111111-1111-4111-8111-111111111111';
const accountB = 'pa_22222222-2222-4222-8222-222222222222';
const mockOpenBrowser = jest.fn();
const mockBffRequest = jest.fn();
const mockUpload = jest.fn();
const mockDownload = jest.fn();
const mockSubmissionDownload = jest.fn();
const mockShare = jest.fn();
const mockSharingAvailable = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
const mockLogout = jest.fn(async () => undefined);
const mockDocument = jest.fn();
let mockAuth: {
  session: { platformAccountId: string; context: string } | null;
  loading: boolean;
  error: string;
  pendingLogout: boolean;
};
let mockSchool: { user: { uid: string } | null; profile?: { uid: string; schoolId: string }; loading: boolean; tokenExpired: boolean };
let mockPreparation = preparation;
let mockConnection = connection;
let mockSnapshot = snapshot;
let mockId = 0;
let mockSubmissionDownloadEnabled = true;

jest.mock('../services/tronClassDataEnabled', () => ({
  ...jest.requireActual('../services/tronClassDataEnabled'),
  isTronClassDataFetchEnabled: jest.fn(),
}));

jest.mock('expo-web-browser', () => ({ openBrowserAsync: (...args: unknown[]) => mockOpenBrowser(...args) }));

jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({
    ...mockAuth,
    bffRequest: mockBffRequest,
    upload: mockUpload,
    tronClassDownload: mockDownload,
    tronClassSubmissionDownload: mockSubmissionDownloadEnabled ? mockSubmissionDownload : undefined,
    refresh: mockRefresh,
    logout: mockLogout,
    isSessionCurrent: (owner: string, context: string) =>
      !mockAuth.loading &&
      !mockAuth.error &&
      !mockAuth.pendingLogout &&
      mockAuth.session?.platformAccountId === owner &&
      mockAuth.session.context === context,
  }),
}));
jest.mock('../state/auth', () => ({ useAuth: () => mockSchool }));
jest.mock('../firebase', () => ({ getAuthInstance: () => ({ currentUser: mockSchool.user }) }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (input: unknown) => mockDocument(input),
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++mockId).padStart(12, '0')}`,
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async () => new Uint8Array(32).fill(0xdd).buffer,
}));
jest.mock('expo-file-system', () => require('./fixtures/tronClassFileSystem'));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockSharingAvailable(),
  shareAsync: (...args: unknown[]) => mockShare(...args),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));
jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555', border: '#ddd', danger: '#c00' },
    AIScreen: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    AIHero: ({ title, subtitle }: { title: string; subtitle: string }) => (
      <View>
        <Text>{title}</Text>
        <Text>{subtitle}</Text>
      </View>
    ),
    AICard: ({ title, children }: { title?: string; children?: React.ReactNode }) => (
      <View>
        {title && <Text>{title}</Text>}
        {children}
      </View>
    ),
    AIRow: ({
      title,
      subtitle,
      tag,
      onPress,
    }: {
      title: string;
      subtitle?: string;
      tag?: string;
      onPress: () => void;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tag ? `${title}，${tag}` : title}
        onPress={onPress}
      >
        <Text>{title}</Text>
        {tag ? <Text>{tag}</Text> : null}
        {subtitle ? <Text>{subtitle}</Text> : null}
      </Pressable>
    ),
    AIButton: ({
      label,
      accessibilityLabel,
      disabled,
      onPress,
    }: {
      label: string;
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress: () => void;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
      >
        <Text>{label}</Text>
      </Pressable>
    ),
  };
});

const courseExams = {
  kind: 'course-exams', revision: connection.revision, courseId: 10,
  fetchedAt: '2026-11-18T09:00:00.000Z', partial: false,
  exams: [{
    id: 501, courseId: 10, courseName: '程式設計', title: '期中測驗', kind: 'exam',
    opensAt: '2026-11-17T01:00:00.000Z',
    closesAt: '2026-11-25T01:00:00.000Z', window: 'open', attempted: true, attempts: 1,
    score: '86', scoreStatus: 'available', href: 'https://tronclass.pu.edu.tw/course/10/content',
  }],
};
let mockExams: unknown = courseExams;
async function defaultRequest(_path: string, _context: string, input: Record<string, unknown>) {
  switch (input.action) {
    case 'status':
      return mockConnection;
    case 'exams':
      return mockExams;
    case 'connect':
      return mockConnection;
    case 'disconnect':
      return disconnected;
    case 'courses':
      return { kind: 'course-index', revision: mockConnection.revision, fetchedAt: mockSnapshot.fetchedAt,
        courses: mockSnapshot.courses.map((course) => ({ ...course, href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
        errors: [], partial: false };
    case 'sync':
      return mockSnapshot;
    case 'prepare':
      return mockPreparation;
    case 'submit':
      return acknowledged(String(input.operationId));
    case 'reconcile':
      return { status: 'unknown', operationId: input.operationId, receipt: null };
    case 'recover-operation':
      return { source: 'tronclass', schoolId: 'pu', courseId: input.courseId,
        homeworkId: input.homeworkId, revision: input.revision, operationId: null };
    case 'course-grades':
      return { source: 'tronclass', schoolId: 'pu', courseId: input.courseId,
        revision: input.revision, fetchedAt: mockSnapshot.fetchedAt,
        totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } };
    case 'cancel-preparation':
      return { status: 'unknown', operationId: input.operationId,
        courseId: input.courseId, homeworkId: input.homeworkId };
    default:
      throw new Error('unexpected action');
  }
}
beforeEach(async () => {
  retainNativeTronClassAttendanceRevision(`platform:${accountA}`, null);
  retainNativeTronClassAttendanceRevision(`platform:${accountB}`, null);
  await AsyncStorage.clear();
  jest.clearAllMocks();
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockAuth = {
    session: { platformAccountId: accountA, context: 'context-a' },
    loading: false,
    error: '',
    pendingLogout: false,
  };
  mockSchool = { user: null, loading: false, tokenExpired: false };
  mockPreparation = { ...preparation };
  mockConnection = { ...connection };
  mockSnapshot = { ...snapshot };
  mockExams = courseExams;
  mockId = 0;
  mockSubmissionDownloadEnabled = true;
  resetFileSystem();
  fileBytes.set('file:///cache/picked-answer.pdf', new Uint8Array([1, 2, 3]));
  mockShare.mockResolvedValue(undefined);
  mockSharingAvailable.mockResolvedValue(true);
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-18T10:00:00.000Z'));
  mockDownload.mockResolvedValue({
    bytes: new Uint8Array([5, 6, 7]),
    filename: '講義.pdf',
    contentType: 'application/pdf',
  });
  mockSubmissionDownload.mockResolvedValue({
    bytes: new Uint8Array([4, 5, 6]),
    filename: '先前答案.pdf',
    contentType: 'application/pdf',
  });
  mockBffRequest.mockImplementation(defaultRequest);
  mockDocument.mockResolvedValue({ canceled: true });
  mockOpenBrowser.mockResolvedValue({ type: 'dismiss' });
  mockUpload.mockImplementation(async (_path, _context, bytes, contentType, query) => ({
    status: 'uploaded',
    fileId: query.fileId,
    name: query.name,
    size: bytes.byteLength,
    contentType,
    sha256: 'd'.repeat(64),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
function actions(name: string) {
  return mockBffRequest.mock.calls.map((call) => call[2]).filter((input) => input.action === name);
}
function returnToCourses(view: ReturnType<typeof render>) {
  const back = view.queryByRole('button', { name: '返回課程清單' });
  if (back) fireEvent.press(back);
}
async function chooseCourse(view: ReturnType<typeof render>, name = '程式設計 · 115-1 · CS101') {
  returnToCourses(view);
  fireEvent.press(await view.findByRole('button', { name }));
}

function attendanceSnapshot(courseId = 10) {
  return { source: 'tronclass', schoolId: 'pu', courseId, revision,
    fetchedAt: snapshot.fetchedAt, sessions: [{
      id: 51, courseId, title: '課堂點名', method: 'number', status: 'pending', isOpen: true,
      startedAt: snapshot.fetchedAt, endsAt: '2026-11-18T10:05:00.000Z', canCheckIn: true, blockedReason: null,
    }] };
}

it('keeps a verified teacher out of the student check-in flow while preserving exam access', async () => {
  mockSnapshot = { ...snapshot, courses: snapshot.courses.map((course) => ({ ...course, courseRole: 'teacher' as const })) };
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen route={{ params: { tab: 'attendance' } }} />);
  await chooseCourse(view);
  const manage = await view.findByRole('button', { name: '到校方課程管理點名' });
  expect(view.getByRole('button', { name: '測驗' })).toBeTruthy();
  expect(view.queryByLabelText('課堂點名的點名碼')).toBeNull();
  expect(actions('attendance')).toHaveLength(0);
  expect(actions('attendance-check-in')).toHaveLength(0);
  await act(async () => fireEvent.press(manage));
  expect(openURL).toHaveBeenCalledWith('https://tronclass.pu.edu.tw/course/10/content');
});

it('attendance entry requires a verified school course choice and never waits for homework sync', async () => {
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'sync') return new Promise(() => {});
    if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
    return defaultRequest(path, context, input);
  });
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  // Deep-link extras cannot nominate a school course, identity, or binding.
  const params = { tab: 'attendance' as const, courseId: 999, studentId: 'spoofed', revision: nextRevision };
  const view = render(<TronClassWorkspaceScreen route={{ params }} />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('attendance')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(0);
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  expect(view.getByRole('button', { name: '點名' })).toHaveAccessibilityState({ selected: true });
  expect(actions('attendance')).toEqual([{ action: 'attendance', courseId: 10, revision }]);
  expect(actions('sync')).toHaveLength(0);
  expect(actions('attendance-check-in')).toHaveLength(0);
  expect(openURL).not.toHaveBeenCalled();
  expect(isTronClassDataFetchEnabled).toHaveBeenCalledWith('student-workspace');
  fireEvent.press(view.getByRole('button', { name: '作業' }));
  expect(actions('sync')).toEqual([{ action: 'sync', courseId: 10, courseContextVersion: 1, revision }]);
  expect(view.getByLabelText('正在讀取所選課程')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '點名' }));
  await view.findByLabelText('課堂點名的點名碼');
  expect(actions('sync')).toHaveLength(1);
});

it('locks course, tab and account navigation during attendance writes and defers a new entry until readback', async () => {
  let finish!: (value: unknown) => void;
  const sending = new Promise((resolve) => { finish = resolve; });
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
    if (input.action === 'attendance-check-in') return sending;
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen route={{ params: { tab: 'attendance' } }} />);
  await chooseCourse(view);
  fireEvent.changeText(await view.findByLabelText('課堂點名的點名碼'), '0123');
  fireEvent.press(view.getByRole('button', { name: '簽到：課堂點名' }));
  const signal = mockBffRequest.mock.calls.find(call => call[2].action === 'attendance-check-in')![5] as AbortSignal;
  for (const name of ['作業', '公告', '教材', '測驗', '返回課程清單', '管理校方連線']) {
    const control = view.getByRole('button', { name });
    expect(control).toBeDisabled();
    fireEvent.press(control);
  }
  view.rerender(<TronClassWorkspaceScreen route={{ params: { tab: 'attendance' } }} />);
  expect(view.getByLabelText('正在送出並確認簽到')).toBeTruthy();
  expect(signal.aborted).toBe(false);
  expect(actions('status')).toHaveLength(1);
  expect(actions('sync')).toHaveLength(0);
  expect(actions('attendance-check-in')).toHaveLength(1);
  await act(async () => finish({ source: 'tronclass', schoolId: 'pu', courseId: 10, revision,
    rollcallId: 51, outcome: 'unknown', snapshot: attendanceSnapshot() }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  await chooseCourse(view);
  await view.findByText('校方結果尚未確認，請重新查詢。');
  await waitFor(() => expect(view.queryByLabelText('正在讀取點名')).toBeNull());
  expect(view.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
  expect(view.queryByRole('button', { name: '再次送出簽到：課堂點名' })).toBeNull();
});

it.each(['tab', 'course', 'workspace'] as const)('requires a fresh manual result read after unknown attendance returns through %s navigation', async (change) => {
  mockSnapshot = { ...snapshot, courses: [...snapshot.courses,
    { ...snapshot.courses[0], id: 11, name: '資料庫' }] };
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
    if (input.action === 'attendance-check-in') return Promise.resolve({
      source: 'tronclass', schoolId: 'pu', courseId: input.courseId, revision, rollcallId: 51,
      outcome: 'unknown', snapshot: attendanceSnapshot(input.courseId),
    });
    return defaultRequest(path, context, input);
  });
  const route = { params: { tab: 'attendance' as const } };
  let view = render(<TronClassWorkspaceScreen route={route} />);
  await chooseCourse(view);
  fireEvent.changeText(await view.findByLabelText('課堂點名的點名碼'), '0123');
  fireEvent.press(view.getByRole('button', { name: '簽到：課堂點名' }));
  await view.findByText('校方結果尚未確認，請重新查詢。');
  if (change === 'tab') {
    fireEvent.press(view.getByRole('button', { name: '作業' }));
    await view.findByRole('button', { name: homework.title });
    fireEvent.press(view.getByRole('button', { name: '點名' }));
  } else if (change === 'course') {
    await chooseCourse(view, '資料庫 · 115-1 · CS101');
    await view.findByRole('button', { name: '簽到：課堂點名' });
    expect(view.queryByText('校方結果尚未確認，請重新查詢。')).toBeNull();
    await chooseCourse(view);
  } else {
    view.unmount();
    view = render(<TronClassWorkspaceScreen route={route} />);
    await chooseCourse(view);
  }
  await view.findByText('校方結果尚未確認，請重新查詢。');
  await waitFor(() => expect(view.queryByLabelText('正在讀取點名')).toBeNull());
  expect(view.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
  expect(view.queryByRole('button', { name: '再次送出簽到：課堂點名' })).toBeNull();
  expect(actions('attendance-check-in')).toHaveLength(1);
  fireEvent.press(view.getByRole('button', { name: '重新確認點名結果' }));
  expect(await view.findByRole('button', { name: '再次送出簽到：課堂點名' })).toBeDisabled();
  expect(view.getByLabelText('課堂點名的點名碼').props.value).toBe('');
  expect(actions('attendance-check-in')).toHaveLength(1);
});

it.each([undefined, { tab: 'unknown' }, { tab: ['attendance'] }])(
  'normal or malformed entry stays on homework (%p)', async (params) => {
    const view = render(<TronClassWorkspaceScreen route={{ params: params as { tab?: 'attendance' } }} />);
    await chooseCourse(view);
    await view.findByRole('button', { name: homework.title });
    expect(view.getByRole('button', { name: '作業' })).toHaveAccessibilityState({ selected: true });
    expect(actions('sync')).toHaveLength(1);
    expect(actions('attendance')).toHaveLength(0);
  },
);

it('keeps the chosen tab when selecting another course, then lazily reads coursework', async () => {
  mockSnapshot = { ...snapshot, courses: [...snapshot.courses,
    { ...snapshot.courses[0], id: 11, name: '資料庫' }] };
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
    if (input.action === 'sync') return Promise.resolve({ ...mockSnapshot,
      homework: mockSnapshot.homework.filter((row) => row.courseId === input.courseId) });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen route={{ params: { tab: 'attendance' } }} />);
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  fireEvent.changeText(view.getByLabelText('課堂點名的點名碼'), '0123');
  await chooseCourse(view, '資料庫 · 115-1 · CS101');
  expect((await view.findByLabelText('課堂點名的點名碼')).props.value).toBe('');
  expect(actions('attendance').map((input) => input.courseId)).toEqual([10, 11]);
  expect(actions('sync')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '公告' }));
  await view.findByText('這門課目前沒有公告。');
  expect(actions('sync').map((input) => input.courseId)).toEqual([11]);
  await chooseCourse(view);
  await waitFor(() => expect(actions('sync').map((input) => input.courseId)).toEqual([11, 10]));
  expect(view.getByRole('button', { name: '公告' })).toHaveAccessibilityState({ selected: true });
});

it('a repeated route entry returns to the course picker without resetting ordinary tab changes', async () => {
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'attendance'
    ? Promise.resolve(attendanceSnapshot(input.courseId)) : defaultRequest(path, context, input));
  const route = { params: { tab: 'attendance' as const } };
  const view = render(<TronClassWorkspaceScreen route={route} />);
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  fireEvent.press(view.getByRole('button', { name: '作業' }));
  await view.findByRole('button', { name: homework.title });
  view.rerender(<TronClassWorkspaceScreen route={route} />);
  expect(view.getByRole('button', { name: '作業' })).toHaveAccessibilityState({ selected: true });
  view.rerender(<TronClassWorkspaceScreen route={{ params: { tab: 'attendance' } }} />);
  expect(view.getByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '點名' })).toBeNull();
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  expect(actions('sync')).toHaveLength(1);
  expect(actions('attendance-check-in')).toHaveLength(0);
});

it('real navigation reuses the mounted route and consumes only the latest explicit attendance intent', async () => {
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'attendance'
    ? Promise.resolve(attendanceSnapshot(input.courseId)) : defaultRequest(path, context, input));
  type Routes = Pick<PreAuthStackParamList, 'TronClassWorkspace'>;
  const Stack = createNativeStackNavigator<Routes>();
  const navigation = createNavigationContainerRef<Routes>();
  const unhandled = jest.fn();
  let screenNavigation: NativeStackScreenProps<Routes, 'TronClassWorkspace'>['navigation'];
  function Workspace(props: NativeStackScreenProps<Routes, 'TronClassWorkspace'>) {
    React.useLayoutEffect(() => { screenNavigation = props.navigation; }, [props.navigation]);
    return <TronClassWorkspaceScreen route={props.route} />;
  }
  const view = render(<NavigationContainer ref={navigation} onUnhandledAction={unhandled}>
    <Stack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
      <Stack.Screen name="TronClassWorkspace" component={Workspace} />
    </Stack.Navigator>
  </NavigationContainer>);
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  const key = navigation.getCurrentRoute()?.key;
  expect(screenNavigation!.getState().routeNames).toContain('TronClassWorkspace');
  await act(async () => { expect(safeNavigate(screenNavigation, 'TronClassWorkspace', { tab: 'attendance' })).toBe(true); });
  expect(unhandled).not.toHaveBeenCalled();
  await waitFor(() => expect(navigation.getCurrentRoute()).toMatchObject({ key, params: { tab: 'attendance' } }));
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  fireEvent.press(view.getByRole('button', { name: '作業' }));
  await view.findByRole('button', { name: homework.title });
  await act(async () => { safeNavigate(screenNavigation, 'TronClassWorkspace', { tab: 'attendance' }); });
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  await chooseCourse(view);
  await view.findByLabelText('課堂點名的點名碼');
  expect(navigation.getCurrentRoute()?.key).toBe(key);
  expect(actions('sync')).toHaveLength(2);
  expect(actions('attendance-check-in')).toHaveLength(0);
  await act(async () => { safeNavigate(screenNavigation, 'TronClassWorkspace'); });
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  expect(view.getByRole('button', { name: '作業' })).toHaveAccessibilityState({ selected: true });
  expect(navigation.getCurrentRoute()?.params).toBeUndefined();
  expect(unhandled).not.toHaveBeenCalled();
});

it('attendance entry keeps only its tab when sending an unauthenticated student to login', () => {
  mockAuth.session = null;
  const navigate = jest.fn();
  const navigation = { navigate, getState: () => ({ routeNames: ['NuniWorkspace'] }) } as unknown as React.ContextType<typeof NavigationContext>;
  const params = { tab: 'attendance' as const, courseId: 999, studentId: 'spoofed', revision: nextRevision };
  const view = render(<NavigationContext.Provider value={navigation}>
    <TronClassWorkspaceScreen route={{ params }} />
  </NavigationContext.Provider>);
  fireEvent.press(view.getByRole('button', { name: '前往 nuni 登入' }));
  expect(navigate).toHaveBeenCalledWith('NuniWorkspace', { returnTo: 'TronClassWorkspace', tronClassTab: 'attendance' });
  expect(mockBffRequest).not.toHaveBeenCalled();
});

it.each(['complete', 'partial', 'older'] as const)(
  'only a newer complete course directory can retire the selected attendance panel (%s)', async (kind) => {
    let finishOverview!: (value: unknown) => void;
    let finishIndex!: (value: unknown) => void;
    let indexAttempts = 0;
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'courses') {
        if (++indexAttempts === 1) return Promise.reject(new NuniError(504, 'TRONCLASS_TIMEOUT'));
        return new Promise((resolve) => { finishIndex = resolve; });
      }
      if (input.action === 'sync') return input.courseId === undefined
        ? new Promise((resolve) => { finishOverview = resolve; }) : new Promise(() => {});
      if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    const retry = await view.findByRole('button', { name: '重新讀取課程清單' });
    await loadOverview(view);
    fireEvent.press(retry);
    await act(async () => finishOverview(snapshot));
    await view.findByRole('button', { name: homework.title });
    await chooseCourse(view);
    fireEvent.press(view.getByRole('button', { name: '點名' }));
    await view.findByLabelText('課堂點名的點名碼');
    fireEvent.changeText(view.getByLabelText('課堂點名的點名碼'), '0123');
    await act(async () => finishIndex({ kind: 'course-index', revision, courses: [],
      fetchedAt: kind === 'older' ? '2026-11-18T09:59:00.000Z' : '2026-11-18T10:01:00.000Z',
      partial: kind === 'partial',
      errors: kind === 'partial' ? [{ area: 'courses', courseId: null, message: '課程清單尚未完整' }] : [],
    }));
    if (kind === 'complete') {
      expect(view.queryByLabelText('課堂點名的點名碼')).toBeNull();
      expect(view.getByText('我的校方課程')).toBeTruthy();
      expect(view.getByText('目前無法確認課程讀取權限，已收起先前的課務內容。請重新整理課程清單。')).toBeTruthy();
    } else {
      expect(view.getByLabelText('課堂點名的點名碼').props.value).toBe('0123');
      expect(view.getByRole('button', { name: '點名' })).toHaveAccessibilityState({ selected: true });
      expect(view.getByText('程式設計')).toBeTruthy();
      returnToCourses(view);
      expect(view.getByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeTruthy();
    }
    expect(actions('attendance-check-in')).toHaveLength(0);
  },
);

it.each(['NETWORK_ERROR', 'TRONCLASS_BINDING_CHANGED', 'TRONCLASS_COURSE_NOT_FOUND'])(
  'retires an unrelated homework read before entering attendance (%s)', async (code) => {
    let rejectSync!: (error: unknown) => void;
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'sync') return new Promise((_resolve, reject) => { rejectSync = reject; });
      if (input.action === 'attendance') return Promise.resolve(attendanceSnapshot(input.courseId));
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    await chooseCourse(view);
    fireEvent.press(view.getByRole('button', { name: '點名' }));
    await view.findByLabelText('課堂點名的點名碼');
    fireEvent.changeText(view.getByLabelText('課堂點名的點名碼'), '0123');
    await act(async () => rejectSync(new NuniError(409, code)));
    expect(view.getByLabelText('課堂點名的點名碼').props.value).toBe('0123');
    expect(view.queryByRole('button', { name: '重試讀取課務' })).toBeNull();
    expect(actions('status')).toHaveLength(1);
    expect(actions('attendance-check-in')).toHaveLength(0);
  },
);

it('opens attendance inside the selected course even when the coursework read fails', async () => {
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'sync') return Promise.reject(new NuniError(503, 'NETWORK_ERROR'));
    if (input.action === 'attendance') return Promise.resolve({ source: 'tronclass', schoolId: 'pu',
      courseId: 10, revision, fetchedAt: '2026-11-18T10:00:00.000Z', sessions: [] });
    return defaultRequest(path, context, input);
  });
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByText('目前無法連線，請確認網路後重試。');
  fireEvent.press(view.getByRole('button', { name: '點名' }));
  expect(await view.findByText('今天沒有點名紀錄。')).toBeTruthy();
  expect(actions('attendance')).toEqual([{ action: 'attendance', courseId: 10, revision }]);
  expect(openURL).not.toHaveBeenCalled();
});
async function loadOverview(view: ReturnType<typeof render>) {
  const refresh = view.queryByRole('button', { name: '重新讀取跨課程作業' });
  if (refresh) fireEvent.press(refresh);
  else {
    returnToCourses(view);
    fireEvent.press(await view.findByRole('button', { name: '顯示全部課程作業' }));
  }
}
async function selectAssignment(view: ReturnType<typeof render>) {
  await loadOverview(view);
  fireEvent.press(await view.findByRole('button', { name: homework.title }));
}
async function openAssignment(view: ReturnType<typeof render>) {
  await selectAssignment(view);
  await waitFor(() =>
    expect(view.getByRole('button', { name: '預覽並重新核對' })).not.toBeDisabled(),
  );
}
async function previewDraft(view: ReturnType<typeof render>, content = '我的答案') {
  fireEvent.changeText(view.getByLabelText('作業內容'), content);
  fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
  await view.findByText(/^(確認這次作業內容|作業草稿預覽)$/);
  await waitFor(() => expect(view.queryByLabelText('正在準備預覽並重新核對作業…')).toBeNull());
}
async function confirmAndSend(view: ReturnType<typeof render>) {
  fireEvent(view.getByLabelText('我已確認要把這份作業送至校方'), 'valueChange', true);
  fireEvent.press(view.getByRole('button', { name: '確認並繳交至 TronClass' }));
}

it.each([10, null])('opens a selected course or the homework overview inside the bound workspace (%s)', async (target) => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen initialCourse={target} />);
  fireEvent.press(await view.findByRole('button', { name: homework.title }));
  await view.findByRole('button', { name: '返回作業清單' });
  expect(actions('sync')).toEqual([{ action: 'sync', courseContextVersion: 1, revision, ...(target ? { courseId: target } : {}) }]);
  expect(actions('prepare')).toContainEqual(expect.objectContaining({ courseId: 10, homeworkId: 20 }));
  expect(actions('submit')).toHaveLength(0);
  expect(openURL).not.toHaveBeenCalled();
});

it.each([true, false])('offers the school homework page only when needed (%s)', async (enabled) => {
  mockPreparation = { ...preparation, canSubmit: enabled, blockedReason: enabled ? null : preparation.blockedReason };
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  const external = view.queryByRole('button', { name: '開啟校方作業表單' });
  if (enabled) {
    expect(external).toBeNull();
  } else {
    expect(external).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('作業內容'), '留在本頁的答案');
    fireEvent.press(external!);
    expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: homework.href });
    fireEvent.press(view.getByRole('button', { name: '返回課務' }));
    fireEvent.press(view.getByRole('button', { name: '繼續留在校方頁面' }));
    expect(actions('prepare')).toHaveLength(1);
    mockPreparation = { ...mockPreparation, history: submissionHistory };
    fireEvent.press(view.getByRole('button', { name: '返回課務' }));
    fireEvent.press(view.getByRole('button', { name: '離開並查詢校方紀錄' }));
    await view.findByText('校方最新版本 30 · 已繳交');
    expect(actions('prepare')).toHaveLength(2);
    expect(view.getByLabelText('作業內容').props.value).toBe('留在本頁的答案');
    expect(mockOpenBrowser).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: '返回作業清單' })).toBeTruthy();
  }
  expect(actions('submit')).toHaveLength(0);
});

it('keeps an Android visual account check for the current workspace only and reloads coursework after using a school form', async () => {
  const platform = Platform.OS;
  Platform.OS = 'android';
  try {
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));
    press('開啟校方作業表單');
    expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
    press('前往校方登入以核對帳號');
    fireEvent(view.getByTestId('tronclass-school-webview'), 'navigationStateChange',
      { url: 'https://tronclass.pu.edu.tw/user/index', loading: false });
    press('我已在校方頁面確認為 student-a，前往原項目');
    expect(view.getByTestId('tronclass-school-webview').props.source.uri).toBe(homework.href);
    press('返回課務');
    press('離開並查詢校方紀錄');
    await view.findByText('校方尚未提供可確認的最新版本。你可以重新讀取作業。');
    press('開啟校方作業表單');
    expect(view.getByTestId('tronclass-school-webview').props.source.uri).toBe(homework.href);
    press('返回課務');
    press('離開並查詢校方紀錄');
    await view.findByText('校方尚未提供可確認的最新版本。你可以重新讀取作業。');
    mockSnapshot = { ...snapshot, homework: [{ ...homework, submitted: true }] };
    press('返回作業清單');
    await view.findByRole('button', { name: '已繳交，1 份' });
    expect(actions('sync')).toHaveLength(2);
    mockAuth.session = { platformAccountId: accountB, context: 'context-b' };
    view.rerender(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    press('開啟校方作業表單');
    expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
    expect(view.getByRole('button', { name: '前往校方登入以核對帳號' })).toBeTruthy();
    expect(actions('submit')).toHaveLength(0);
  } finally { Platform.OS = platform; }
});

it('opens the selected course score page inside the app, including courses picked from the directory', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  expect(view.queryByRole('button', { name: '查看校方課程成績' })).toBeNull();
  await chooseCourse(view);
  const tabs = await view.findByTestId('tronclass-course-tabs');
  expect(tabs.props.horizontal).toBe(true);
  expect(within(tabs).getAllByRole('button')).toHaveLength(6);
  expect(within(tabs).getByRole('button', { name: '作業' })).toHaveAccessibilityState({ selected: true });
  fireEvent.press(await view.findByRole('button', { name: '成績與其他活動' }));
  expect(within(tabs).getByRole('button', { name: '成績與其他活動' })).toHaveAccessibilityState({ selected: true });
  await view.findByText('課程總成績：0');
  expect(view.getByText('原始成績：校方尚未公開')).toBeTruthy();
  expect(actions('course-grades')).toEqual([{ action: 'course-grades', courseId: 10, revision }]);
  fireEvent.press(await view.findByRole('button', { name: '查看校方課程成績' }));
  expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: 'https://tronclass.pu.edu.tw/course/10/score#/' });
  const previousClose = view.UNSAFE_getByType(TronClassSchoolForm).props.onClose;
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  await waitFor(() => expect(actions('course-grades')).toHaveLength(2));
  fireEvent.press(view.getByRole('button', { name: '開啟校方課程活動' }));
  expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: 'https://tronclass.pu.edu.tw/course/10/content' });
  await act(async () => { previousClose(); });
  expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: 'https://tronclass.pu.edu.tw/course/10/content' });
  expect(actions('sync')).toHaveLength(2);
  expect(actions('course-grades')).toHaveLength(2);
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(3));
  await waitFor(() => expect(actions('course-grades')).toHaveLength(3));
  expect(actions('course-grades').every(input => input.courseId === 10 && input.revision === revision)).toBe(true);
  expect(actions('sync').every(input => input.courseId === 10 && input.revision === revision)).toBe(true);
  expect(mockOpenBrowser).not.toHaveBeenCalled();
  expect(actions('exams')).toHaveLength(0);
  expect(view.getByRole('button', { name: '返回課程清單' })).toBeTruthy();
});

it('refreshes coursework on school activity return while preserving the original tab and school receipt status', async () => {
  const view = render(<TronClassWorkspaceScreen route={{ params: { courseId: '10', view: 'school', campus: 'pu' } }} />);
  fireEvent.press(await view.findByRole('button', { name: '開啟校方課程活動' }));
  mockSnapshot = { ...snapshot, homework: [{ ...homework, submitted: true }] };
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  expect(actions('sync')).toHaveLength(1);
  fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  expect(view.getByRole('button', { name: '成績與其他活動' }).props.accessibilityState.selected).toBe(true);
  expect(actions('prepare')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '作業' }));
  expect(await view.findByRole('button', { name: '已繳交，1 份' })).toBeTruthy();
});

it('does not refresh an old school view when its native close arrives after the nuni account changes', async () => {
  const view = render(<TronClassWorkspaceScreen initialCourse={10} />);
  fireEvent.press(await view.findByRole('button', { name: '成績與其他活動' }));
  fireEvent.press(view.getByRole('button', { name: '開啟校方課程活動' }));
  const lateClose = view.UNSAFE_getByType(TronClassSchoolForm).props.onClose;
  mockAuth.session = { platformAccountId: accountB, context: 'context-b' };
  view.rerender(<TronClassWorkspaceScreen initialCourse={10} />);
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  await act(async () => { lateClose(); });
  expect(actions('sync')).toHaveLength(2);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(actions('submit')).toHaveLength(0);
});

describe('scoped other-activity discovery', () => {
  const activity = { id: 31, courseId: 10, title: '第一週點名', type: 'attendance' as const,
    href: 'https://tronclass.pu.edu.tw/course/10/content' };
  const route = { params: { courseId: '10', view: 'school', campus: 'pu' } };

  it('opens a listed activity in the exact school course and refreshes the same scoped list on return', async () => {
    mockSnapshot = { ...snapshot, otherActivities: [activity,
      { ...activity, id: 32, type: 'forum', title: '期中討論區' }],
    };
    const view = render(<TronClassWorkspaceScreen route={route} />);
    await view.findByRole('button', { name: `${activity.title}，點名` });
    expect(view.getAllByText('點名').length).toBeGreaterThan(0);
    expect(view.getByText('討論區')).toBeTruthy();
    expect(view.queryByText('點名 · 開啟校方課程活動')).toBeNull();
    expect(view.queryByText('討論區 · 開啟校方課程活動')).toBeNull();
    expect(view.getByText(/活動清單讀取於/)).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: `${activity.title}，點名` }));
    expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: activity.href });
    mockSnapshot = { ...snapshot, otherActivities: [{ ...activity, title: '第二週點名' }] };
    fireEvent.press(view.getByRole('button', { name: '返回課務' }));
    expect(actions('sync')).toHaveLength(1);
    fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
    await view.findByRole('button', { name: '第二週點名' });
    expect(actions('sync')).toHaveLength(2);
    expect(actions('sync').every(input => input.courseId === 10 && input.revision === revision)).toBe(true);
    expect(view.getByRole('button', { name: '成績與其他活動' })).toHaveAccessibilityState({ selected: true });
    expect(view.queryByText(/已簽到|已填答/)).toBeNull();
    expect(actions('submit')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
  });

  it('removes stale activity rows during a failed refresh, retains grades and retries only this course', async () => {
    let reads = 0;
    let fail!: (error: unknown) => void;
    mockSnapshot = { ...snapshot, otherActivities: [activity] };
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'sync') {
        reads++;
        if (reads === 2) return new Promise((_resolve, reject) => { fail = reject; });
        if (reads === 3) return Promise.resolve({ ...snapshot,
          otherActivities: [{ ...activity, title: '重新取得的點名' }],
        });
      }
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen route={route} />);
    await view.findByRole('button', { name: `${activity.title}，點名` });
    await view.findByText('課程總成績：0');
    fireEvent.press(view.getByRole('button', { name: '重新讀取活動清單' }));
    expect(view.getByLabelText('正在讀取活動清單')).toBeTruthy();
    expect(view.queryByRole('button', { name: `${activity.title}，點名` })).toBeNull();
    expect(view.getByText('課程總成績：0')).toBeTruthy();
    await act(async () => { fail(new NuniError(0, 'NETWORK_ERROR')); });
    expect(view.getByText('活動清單讀取失敗，請重新讀取，或開啟校方課程活動確認。')).toBeTruthy();
    expect(view.queryByRole('button', { name: `${activity.title}，點名` })).toBeNull();
    expect(view.queryByText(/這次同步沒有列出其他活動/)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '重新讀取活動清單' }));
    await view.findByRole('button', { name: '重新取得的點名，點名' });
    expect(actions('sync').map(input => input.courseId)).toEqual([10, 10, 10]);
    expect(actions('course-grades')).toHaveLength(1);
    expect(view.getByText('課程總成績：0')).toBeTruthy();
  });

  it.each(['teacher', 'unknown'] as const)('keeps authorized activities usable without a personal grade read for %s', async courseRole => {
    mockSnapshot = { ...snapshot, courses: [{ ...snapshot.courses[0], courseRole }], otherActivities: [activity] };
    const view = render(<TronClassWorkspaceScreen route={route} />);
    fireEvent.press(await view.findByRole('button', { name: `${activity.title}，點名` }));
    expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: activity.href });
    expect(actions('course-grades')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
  });

  it('shows scoped source-read errors on the school tab when activities are unavailable without hiding published grades', async () => {
    mockSnapshot = { ...snapshot, partial: true,
      errors: [{ courseId: 10, area: 'materials', message: '課程內容來源暫時無法讀取。' }],
    };
    const view = render(<TronClassWorkspaceScreen route={route} />);
    await view.findByText('部分課程來源未完整讀取，活動清單仍無法確認。');
    expect(view.getByText('課程內容來源暫時無法讀取。')).toBeTruthy();
    expect(view.queryByText(/這次同步沒有列出其他活動/)).toBeNull();
    await view.findByText('課程總成績：0');
    fireEvent.press(view.getByRole('button', { name: '開啟校方課程活動' }));
    expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: activity.href });
  });
});

it('reads course exams only when the exams tab is opened, keeps them for the course and never starts an attempt', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByRole('button', { name: '測驗' });
  expect(actions('exams')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '測驗' }));
  await view.findByText('期中測驗');
  expect(actions('exams')).toEqual([{ action: 'exams', courseId: 10, revision: connection.revision }]);
  expect(view.getByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(view.getByRole('button', { name: '在玩課雲查看：期中測驗' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '作業' }));
  expect(view.queryByText('期中測驗')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '測驗' }));
  expect(await view.findByText('期中測驗')).toBeTruthy();
  // Returning to the tab reuses the list; the exam read budget is not spent again.
  expect(actions('exams')).toHaveLength(1);
  expect(actions('submit')).toHaveLength(0);
});

it('refreshes only connection status after an exam binding conflict and waits for account consent', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '測驗' }));
  await view.findByText('期中測驗');
  mockConnection = { ...connection, account: 'student-b', revision: 'b'.repeat(32), studentKey: 'f'.repeat(64) };
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'exams'
    ? Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'))
    : defaultRequest(path, context, input));
  const statusReads = actions('status').length;
  const courseReads = actions('courses').length;
  const syncReads = actions('sync').length;
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(actions('status')).toHaveLength(statusReads + 1);
  expect(actions('exams')).toHaveLength(2);
  expect(actions('exams').every((input) => input.revision === connection.revision)).toBe(true);
  // The replacement account's coursework waits for explicit consent; nothing is replayed.
  expect(actions('courses')).toHaveLength(courseReads);
  expect(actions('sync')).toHaveLength(syncReads);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it('ignores an old exam binding conflict after a newer status refresh', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  let rejectExam!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'exams'
    ? new Promise((_resolve, reject) => { rejectExam = reject; })
    : defaultRequest(path, context, input));
  fireEvent.press(await view.findByRole('button', { name: '測驗' }));
  await waitFor(() => expect(typeof rejectExam).toBe('function'));
  const statusReads = actions('status').length;
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  fireEvent.press(view.getByRole('button', { name: '重新整理課程清單' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('status')).toHaveLength(statusReads + 1);
  await act(async () => rejectExam(new NuniError(409, 'TRONCLASS_BINDING_CHANGED')));
  expect(actions('status')).toHaveLength(statusReads + 1);
  expect(view.getByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '繼續讀取目前帳號的課程' })).toBeNull();
  expect(actions('exams')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it.each(['conflict', 'success'] as const)('ignores an old exam %s while unlink is pending', async (outcome) => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  let finishExam!: () => void;
  let finishUnlink!: () => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'exams') return new Promise((resolve, reject) => {
      finishExam = () => outcome === 'conflict'
        ? reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED')) : resolve(courseExams);
    });
    if (input.action === 'disconnect') return new Promise((resolve) => {
      finishUnlink = () => resolve(disconnected);
    });
    return defaultRequest(path, context, input);
  });
  fireEvent.press(await view.findByRole('button', { name: '測驗' }));
  await waitFor(() => expect(typeof finishExam).toBe('function'));
  const statusReads = actions('status').length;
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
  fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
  await waitFor(() => expect(typeof finishUnlink).toBe('function'));
  // The binding write already closed the exam tab; its late reply changes nothing.
  await act(async () => finishExam());
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(view.getByLabelText('正在解除連接…')).toBeTruthy();
  expect(view.queryByRole('alert')).toBeNull();
  expect(actions('status')).toHaveLength(statusReads);
  await act(async () => finishUnlink());
  await view.findByLabelText('TronClass 密碼');
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(actions('disconnect')).toHaveLength(1);
  expect(actions('exams')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it('rejects an exam reply that does not match the strict contract', async () => {
  mockExams = { ...courseExams, exams: [{ ...courseExams.exams[0], answers: ['A'] }] };
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '測驗' }));
  await waitFor(() => expect(actions('exams')).toHaveLength(1));
  await waitFor(() => expect(view.queryByLabelText('正在讀取這門課的測驗')).toBeNull());
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(view.getByRole('button', { name: '重新讀取測驗' })).not.toBeDisabled();
});

it('opens an exam on the school page inside the course and reads the list again after leaving', async () => {
  mockExams = { ...courseExams, exams: [{ ...courseExams.exams[0], attempted: false, attempts: 0, score: null, scoreStatus: 'none' }] };
  const view = render(<TronClassWorkspaceScreen route={{ params: { courseId: '10', view: 'exams' } }} />);
  expect(await view.findByText('尚未作答')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '到玩課雲作答：期中測驗' }));
  expect(view.getByTestId('tronclass-school-webview').props.source)
    .toEqual({ uri: 'https://tronclass.pu.edu.tw/course/10/content#/exam/501' });
  mockExams = courseExams;
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  fireEvent.press(view.getByRole('button', { name: '離開並查詢校方紀錄' }));
  // The finished attempt is read back from the school list, never assumed.
  expect(await view.findByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(actions('exams')).toHaveLength(2);
  expect(actions('submit')).toHaveLength(0);
  expect(mockOpenBrowser).not.toHaveBeenCalled();
});

it.each(['teacher', 'unknown'] as const)('lists exam times without personal results for a %s course role', async courseRole => {
  const client = {
    isCurrent: () => true,
    exams: jest.fn(async () => ({ ...courseExams, partial: true })),
  } as unknown as NativeTronClassClient;
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole={courseRole} isBindingCurrent={() => true} onAccessError={jest.fn()} />);
  expect(await view.findByText('期中測驗')).toBeTruthy();
  expect(view.queryByText(/已作答|TronClass 成績 86|部分成績這次沒有讀到/)).toBeNull();
  expect(view.getByText(/不顯示作答紀錄與成績/)).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '在玩課雲查看：期中測驗' }));
  await act(async () => { view.UNSAFE_getByType(TronClassSchoolForm).props.onClose(); });
  // A non-student visit does not read the list again.
  expect(client.exams).toHaveBeenCalledTimes(1);
});

it.each(['course', 'row', 'missing-revision', 'missing-row-course'] as const)('clears cached native exam rows on a successful response with an unverifiable %s scope', async mismatch => {
  const bad = mismatch === 'course' ? { ...courseExams, courseId: 11 }
    : mismatch === 'missing-revision' ? { ...courseExams, revision: undefined }
    : { ...courseExams, exams: courseExams.exams.map(row => ({ ...row, courseId: mismatch === 'row' ? 11 : undefined })) };
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockResolvedValueOnce(bad)
    .mockResolvedValueOnce(courseExams);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await view.findByText(mismatch.startsWith('missing-')
    ? '尚未收到可確認的回覆，請重新查詢。'
    : '測驗資料與目前課程或連線不一致，請重新讀取。');
  expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(onAccessError).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  expect(await view.findByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(['http-409', 'successful-revision-mismatch'] as const)('retires native exam rows and notifies the workspace on %s', async mode => {
  const request = jest.fn(async () => courseExams as unknown).mockResolvedValueOnce(courseExams);
  if (mode === 'http-409') request.mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
  else request.mockResolvedValueOnce({ ...courseExams, revision: 'b'.repeat(32) });
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(onAccessError).toHaveBeenCalledTimes(1));
  expect(onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRONCLASS_BINDING_CHANGED' }));
  expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  [401, 'TRONCLASS_RECONNECT_REQUIRED'],
  [409, 'TRONCLASS_NOT_CONNECTED'],
  [404, 'TRONCLASS_COURSE_NOT_FOUND'],
  [503, 'TRONCLASS_SOURCE_UNAVAILABLE'],
] as const)('handles native exam refresh failure %s %s without relying on a parent rerender', async (status, code) => {
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockRejectedValueOnce(new NuniError(status, code));
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(onAccessError).toHaveBeenCalledTimes(1));
  expect(onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code }));
  if (code === 'TRONCLASS_SOURCE_UNAVAILABLE') {
    expect(view.getByText('已作答 · TronClass 成績 86')).toBeTruthy();
  } else {
    expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
    expect(view.queryByText('期中測驗')).toBeNull();
  }
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([401, 403] as const)('clears cached native exams on unclassified HTTP %s without reconnecting', async status => {
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockRejectedValueOnce(new NuniError(status, 'HTTP_ERROR'))
    .mockResolvedValueOnce(courseExams);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => {
    expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
    expect(view.queryByText('期中測驗')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取測驗' })).not.toBeDisabled();
  });
  expect(onAccessError).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  expect(await view.findByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
  expect(onAccessError).not.toHaveBeenCalled();
});

it('keeps cached native exam results read-only after a failed refresh until a successful retry', async () => {
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockRejectedValueOnce(new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE'))
    .mockResolvedValueOnce(courseExams);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await view.findByText('目前顯示上次讀取的測驗資料，重新讀取成功後才能開啟校方測驗。');
  expect(view.getByText('已作答 · TronClass 成績 86')).toBeTruthy();
  const cachedLink = view.getByRole('button', { name: '在玩課雲查看：期中測驗' });
  expect(cachedLink).toBeDisabled();
  fireEvent.press(cachedLink);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  expect(onAccessError).toHaveBeenCalledTimes(1);
  expect(onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' }));
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(view.getByRole('button', { name: '在玩課雲查看：期中測驗' })).not.toBeDisabled());
  fireEvent.press(view.getByRole('button', { name: '在玩課雲查看：期中測驗' }));
  expect(view.getByTestId('tronclass-school-webview')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
  expect(onAccessError).toHaveBeenCalledTimes(1);
});

it('blocks cached school exam links during a refresh and ignores a retired school-page close', async () => {
  let finishRefresh!: (value: unknown) => void;
  const pendingRefresh = new Promise<unknown>(resolve => { finishRefresh = resolve; });
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockReturnValueOnce(pendingRefresh);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  const link = await view.findByRole('button', { name: '在玩課雲查看：期中測驗' });
  fireEvent.press(link);
  const { onClose: lateClose, isCurrent: lateCurrent } = view.UNSAFE_getByType(TronClassSchoolForm).props;
  expect(lateCurrent()).toBe(true);
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(lateCurrent()).toBe(false);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  const cachedLink = view.getByRole('button', { name: '在玩課雲查看：期中測驗' });
  expect(cachedLink).toBeDisabled();
  fireEvent.press(cachedLink);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  await act(async () => { lateClose(); });
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => { finishRefresh({ ...courseExams, courseId: 11 }); });
  expect(await view.findByText('測驗資料與目前課程或連線不一致，請重新讀取。')).toBeTruthy();
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(onAccessError).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

it('rejects a queued native exam press from a retired snapshot during and after refresh', async () => {
  let finishRefresh!: (value: unknown) => void;
  const pendingRefresh = new Promise<unknown>(resolve => { finishRefresh = resolve; });
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockReturnValueOnce(pendingRefresh);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={onAccessError} />);
  await view.findByRole('button', { name: '在玩課雲查看：期中測驗' });
  const examButton = () => view.UNSAFE_getAllByType(AIButton).find(
    button => button.props.label === '在玩課雲查看：期中測驗',
  )!;
  const oldPress = examButton().props.onPress;
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await act(async () => { oldPress(); });
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  await act(async () => { finishRefresh(courseExams); });
  await waitFor(() => expect(view.getByRole('button', { name: '在玩課雲查看：期中測驗' })).not.toBeDisabled());
  await act(async () => { oldPress(); });
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '在玩課雲查看：期中測驗' }));
  expect(view.getByTestId('tronclass-school-webview')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
  expect(onAccessError).not.toHaveBeenCalled();
});

it('rejects a queued native exam retry after switching binding and deduplicates a current retry', async () => {
  const nextRevision = 'b'.repeat(32);
  const oldClient = {
    isCurrent: () => true,
    exams: jest.fn(async () => courseExams),
  } as unknown as NativeTronClassClient;
  const nextClient = {
    isCurrent: () => true,
    exams: jest.fn(async () => ({ ...courseExams, revision: nextRevision })),
  } as unknown as NativeTronClassClient;
  const props = { visible: true, courseId: 10, courseRole: 'student' as const,
    isBindingCurrent: () => true, onAccessError: jest.fn() };
  const view = render(<TronClassCourseExams {...props} client={oldClient} revision={revision} />);
  await view.findByText('已作答 · TronClass 成績 86');
  const retry = () => view.UNSAFE_getAllByType(AIButton).find(
    button => button.props.label === '重新讀取測驗',
  )!.props.onPress;
  const oldRetry = retry();
  view.rerender(<TronClassCourseExams {...props} client={nextClient} revision={nextRevision} />);
  await view.findByText('已作答 · TronClass 成績 86');
  await act(async () => { oldRetry(); });
  expect(oldClient.exams).toHaveBeenCalledTimes(1);
  expect(nextClient.exams).toHaveBeenCalledTimes(1);
  const currentRetry = retry();
  const currentExam = view.UNSAFE_getAllByType(AIButton).find(
    button => button.props.label === '在玩課雲查看：期中測驗',
  )!.props.onPress;
  await act(async () => {
    currentRetry();
    currentRetry();
    currentExam();
  });
  await waitFor(() => expect(nextClient.exams).toHaveBeenCalledTimes(2));
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  await act(async () => { currentRetry(); });
  expect(nextClient.exams).toHaveBeenCalledTimes(2);
  expect(props.onAccessError).not.toHaveBeenCalled();
});

it.each(['student', 'teacher'] as const)('keeps one native school exam visit during duplicate presses (%s)', async courseRole => {
  const client = {
    isCurrent: () => true,
    exams: jest.fn(async () => courseExams),
  } as unknown as NativeTronClassClient;
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole={courseRole} isBindingCurrent={() => true} onAccessError={onAccessError} />);
  const label = '在玩課雲查看：期中測驗';
  await view.findByRole('button', { name: label });
  const press = view.UNSAFE_getAllByType(AIButton).find(button => button.props.label === label)!.props.onPress;
  await act(async () => { press(); press(); });
  const first = view.UNSAFE_getByType(TronClassSchoolForm).props;
  expect(first.isCurrent()).toBe(true);
  expect(view.getByRole('button', { name: label })).toBeDisabled();
  await act(async () => { press(); });
  expect(first.isCurrent()).toBe(true);
  expect(view.UNSAFE_getByType(TronClassSchoolForm).props.onClose).toBe(first.onClose);
  await act(async () => { first.onClose(); first.onClose(); });
  expect(first.isCurrent()).toBe(false);
  await waitFor(() => expect(client.exams).toHaveBeenCalledTimes(courseRole === 'student' ? 2 : 1));
  await waitFor(() => expect(view.getByRole('button', { name: label })).not.toBeDisabled());
  fireEvent.press(view.getByRole('button', { name: label }));
  expect(view.UNSAFE_getByType(TronClassSchoolForm).props.isCurrent()).toBe(true);
  expect(first.isCurrent()).toBe(false);
  expect(onAccessError).not.toHaveBeenCalled();
});

it.each(['client', 'binding'] as const)('does not refresh a retired native exam form on late close (%s)', async retired => {
  let current = true;
  let bindingCurrent = true;
  const request = jest.fn(async () => courseExams as unknown);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => bindingCurrent} onAccessError={onAccessError} />);
  fireEvent.press(await view.findByRole('button', { name: '在玩課雲查看：期中測驗' }));
  const close = view.UNSAFE_getByType(TronClassSchoolForm).props.onClose;
  if (retired === 'client') current = false;
  else bindingCurrent = false;
  await act(async () => { close(); close(); });
  expect(request).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
});

it('revokes a native school visit immediately on refresh before queued callbacks run', async () => {
  let finishRefresh!: (value: unknown) => void;
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockReturnValueOnce(new Promise<unknown>(resolve => { finishRefresh = resolve; }));
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={jest.fn()} />);
  fireEvent.press(await view.findByRole('button', { name: '在玩課雲查看：期中測驗' }));
  const { onClose, isCurrent } = view.UNSAFE_getByType(TronClassSchoolForm).props;
  const retry = view.UNSAFE_getAllByType(AIButton).find(button => button.props.label === '重新讀取測驗')!.props.onPress;
  expect(isCurrent()).toBe(true);
  await act(async () => {
    retry();
    expect(isCurrent()).toBe(false);
    onClose();
  });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await act(async () => { finishRefresh(courseExams); });
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it('revokes a native exam school-page callback when the platform client is retired before rerender', async () => {
  let current = true;
  const request = jest.fn(async () => courseExams as unknown);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current, request, upload: jest.fn() });
  const view = render(<TronClassCourseExams visible client={client} courseId={10} revision={revision}
    courseRole="student" isBindingCurrent={() => true} onAccessError={jest.fn()} />);
  fireEvent.press(await view.findByRole('button', { name: '在玩課雲查看：期中測驗' }));
  const { isCurrent } = view.UNSAFE_getByType(TronClassSchoolForm).props;
  expect(isCurrent()).toBe(true);
  current = false;
  expect(isCurrent()).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

it('retires native exam rows and ignores an old binding error after switching read scope', async () => {
  let rejectOld!: (error: unknown) => void;
  let finishNew!: (value: typeof courseExams) => void;
  const oldClient = {
    isCurrent: () => true,
    exams: jest.fn()
      .mockResolvedValueOnce(courseExams)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; })),
  } as unknown as NativeTronClassClient;
  const nextRevision = 'b'.repeat(32);
  const nextClient = {
    isCurrent: () => true,
    exams: jest.fn(() => new Promise(resolve => { finishNew = resolve; })),
  } as unknown as NativeTronClassClient;
  const onAccessError = jest.fn();
  const props = { visible: true, courseId: 10, courseRole: 'student' as const, isBindingCurrent: () => true, onAccessError };
  const view = render(<TronClassCourseExams {...props} client={oldClient} revision={revision} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(typeof rejectOld).toBe('function'));
  view.rerender(<TronClassCourseExams {...props} client={nextClient} revision={nextRevision} />);
  expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
  await waitFor(() => expect(typeof finishNew).toBe('function'));
  await act(async () => rejectOld(new NuniError(409, 'TRONCLASS_BINDING_CHANGED')));
  expect(onAccessError).not.toHaveBeenCalled();
  await act(async () => finishNew({ ...courseExams, revision: nextRevision, exams: [] }));
  expect(await view.findByText('這門課目前沒有測驗。')).toBeTruthy();
});

it.each(['expired binding', 'retired client'] as const)('hides cached native exams and closes the school form on %s', async (reason) => {
  let bindingCurrent = true;
  let clientCurrent = true;
  const exams = jest.fn(async () => courseExams);
  const client = { isCurrent: () => clientCurrent, exams } as unknown as NativeTronClassClient;
  const onAccessError = jest.fn();
  const props = { visible: true, client, courseId: 10, revision, courseRole: 'student' as const,
    isBindingCurrent: () => bindingCurrent, onAccessError };
  const view = render(<TronClassCourseExams {...props} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '在玩課雲查看：期中測驗' }));
  const lateClose = view.UNSAFE_getByType(TronClassSchoolForm).props.onClose;
  if (reason === 'expired binding') bindingCurrent = false;
  else clientCurrent = false;
  view.rerender(<TronClassCourseExams {...props} />);
  expect(view.queryByText('已作答 · TronClass 成績 86')).toBeNull();
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(view.getByText('課務連線已變更，請返回重新確認。')).toBeTruthy();
  expect(view.queryByRole('button', { name: '重新讀取測驗' })).toBeNull();
  await act(async () => { lateClose(); });
  expect(exams).toHaveBeenCalledTimes(1);
  if (reason === 'expired binding') {
    expect(onAccessError).toHaveBeenCalledTimes(1);
    expect(onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRONCLASS_RECONNECT_REQUIRED' }));
  } else {
    expect(onAccessError).not.toHaveBeenCalled();
  }
});

it('waits for the tab before reading and ignores a school page close after the course changes', async () => {
  const client = {
    isCurrent: () => true,
    exams: jest.fn(async (_revision: string, courseId: number) => ({ ...courseExams, courseId,
      exams: courseExams.exams.map(exam => ({ ...exam, courseId })) })),
  } as unknown as NativeTronClassClient;
  const props = { client, revision, courseRole: 'student' as const, isBindingCurrent: () => true, onAccessError: jest.fn() };
  const view = render(<TronClassCourseExams visible={false} courseId={10} {...props} />);
  expect(client.exams).not.toHaveBeenCalled();
  view.rerender(<TronClassCourseExams visible courseId={10} {...props} />);
  fireEvent.press(await view.findByRole('button', { name: '在玩課雲查看：期中測驗' }));
  const lateClose = view.UNSAFE_getByType(TronClassSchoolForm).props.onClose;
  view.rerender(<TronClassCourseExams visible courseId={11} {...props} />);
  await waitFor(() => expect(client.exams).toHaveBeenCalledTimes(2));
  await act(async () => { lateClose(); });
  expect(client.exams).toHaveBeenCalledTimes(2);
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
});

it('discards a late exam list after a switch to another course', async () => {
  let finish: (value: unknown) => void = () => { throw new Error('exam read not started'); };
  mockSnapshot = { ...snapshot, courses: [...snapshot.courses, { ...snapshot.courses[0]!, name: '倫理學', id: 11 }] };
  mockBffRequest.mockImplementation(async (path, context, input) => {
    if (input.action !== 'exams') return defaultRequest(path, context, input);
    if (input.courseId === 10) return new Promise(resolve => { finish = resolve; });
    return { ...courseExams, courseId: 11, exams: [] };
  });
  const view = render(<TronClassWorkspaceScreen route={{ params: { courseId: '10', view: 'exams' } }} />);
  await waitFor(() => expect(actions('exams')).toHaveLength(1));
  view.rerender(<TronClassWorkspaceScreen route={{ params: { courseId: '11', view: 'exams' } }} />);
  expect(await view.findByText('這門課目前沒有測驗。')).toBeTruthy();
  await act(async () => finish({ ...courseExams, exams: [{ ...courseExams.exams[0], title: '舊課程測驗' }] }));
  expect(view.queryByText('舊課程測驗')).toBeNull();
  expect(mockOpenBrowser).not.toHaveBeenCalled();
});

it.each(['route blur', 'app background'] as const)('clears an unsent school password on %s without initiating a connection or status refresh', async event => {
  mockConnection = { ...disconnected };
  const listeners: Record<string, () => void> = {};
  let focused = true;
  const navigation = {
    isFocused: () => focused,
    addListener: jest.fn((event: string, listener: () => void) => {
      listeners[event] = listener;
      return jest.fn();
    }),
  } as unknown as React.ContextType<typeof NavigationContext>;
  const appState = jest.spyOn(AppState, 'addEventListener');
  const view = render(<NavigationContext.Provider value={navigation}>
    <TronClassWorkspaceScreen />
  </NavigationContext.Provider>);
  fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
  expect(view.getByRole('button', { name: '驗證並連接 TronClass' })).not.toBeDisabled();
  if (event === 'route blur') {
    focused = false;
    act(() => listeners.blur());
    focused = true;
    act(() => listeners.focus());
  } else {
    const change = appState.mock.calls.find(([name]) => name === 'change')![1];
    act(() => change('background'));
    act(() => change('active'));
  }
  expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
  expect(view.getByRole('button', { name: '驗證並連接 TronClass' })).toBeDisabled();
  expect(actions('status')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('courses')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(0);
});


it('hides the previously connected school account after an uncertain status refresh and retries status only', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  let rejectStatus!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'status'
    ? new Promise((_resolve, reject) => { rejectStatus = reject; })
    : defaultRequest(path, context, input));
  fireEvent.press(view.getByRole('button', { name: '重新整理課程清單' }));
  await act(async () => rejectStatus(new NuniError(503, 'UNAVAILABLE')));
  await view.findByText('連接狀態待確認');
  expect(view.queryByText('已連接 同學 A')).toBeNull();
  expect(view.queryByRole('button', { name: '重新連接或切換校方帳號' })).toBeNull();
  expect(view.queryByRole('button', { name: '解除 TronClass 連接' })).toBeNull();
  expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
  expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
  expect(actions('courses')).toHaveLength(1);
  mockBffRequest.mockImplementation(defaultRequest);
  fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  expect(actions('status')).toHaveLength(3);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
});

it('opens the requested bound homework and never substitutes another visible task', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen route={{ params: { courseId: 10, homeworkId: 15 } }} />);
  await view.findByText('目前的課務資料找不到這份作業。你可以重新讀取這門課，或選擇其他作業。');
  expect(actions('prepare')).toHaveLength(0);
  view.rerender(<TronClassWorkspaceScreen route={{ params: { courseId: 10, homeworkId: 20 } }} />);
  await waitFor(() => expect(actions('prepare')).toEqual([{ action: 'prepare', revision, courseId: 10, homeworkId: 20 }]));
  expect(openURL).not.toHaveBeenCalled();
  expect(actions('submit')).toHaveLength(0);
});

it('opens a homework deep link after the course directory confirms its string identifiers', async () => {
  const view = render(<TronClassWorkspaceScreen route={{ params: { campus: 'pu', courseId: '10', homeworkId: '20' } }} />);
  await view.findByRole('button', { name: '返回作業清單' });
  expect(actions('courses')).toHaveLength(1);
  expect(actions('sync')).toEqual([{ action: 'sync', courseContextVersion: 1, revision, courseId: 10 }]);
  expect(actions('prepare')).toEqual([{ action: 'prepare', revision, courseId: 10, homeworkId: 20 }]);
});

it.each([['materials', '校方教材'], ['announcements', '校方公告']])(
  'opens the %s tab from a school course link and keeps it on subsequent course selection', async (tab, heading) => {
    const view = render(<TronClassWorkspaceScreen route={{ params: { schoolId: 'tw-pu', courseId: '10', view: tab } }} />);
    await view.findByText(heading);
    expect(actions('prepare')).toHaveLength(0);
    await chooseCourse(view);
    expect(await view.findByText(heading)).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: '作業' }));
    expect(await view.findByRole('button', { name: homework.title })).toBeTruthy();
    expect(view.queryByText(heading)).toBeNull();
  },
);

it.each([
  { campus: 'pu', schoolId: 'nthu', courseId: '10' }, { campus: ['pu', 'nthu'], courseId: '10' },
  { homeworkId: '20' }, { courseId: '0010' }, { courseId: '1e1' }, { courseId: '9007199254740992' },
  { courseId: ['10', '11'] }, { courseId: '10', homeworkId: '0' },
  { courseId: '10', view: 'unknown' }, { courseId: '10', homeworkId: '20', view: 'materials' },
])('rejects an ambiguous course/workspace deep link before reading a binding (%j)', (params) => {
  const view = render(<TronClassWorkspaceScreen route={{ params }} />);
  expect(view.getByRole('alert')).toHaveTextContent('這個連結的校園、課程或作業資料無法辨識。請返回重新選擇。');
  expect(mockBffRequest).not.toHaveBeenCalled();
});

it('requires a current school profile for a Firebase-only course handoff and supports an independent platform session', async () => {
  const platform = mockAuth.session;
  mockAuth.session = null;
  mockSchool = { user: { uid: 'alice' }, profile: { uid: 'someone-else', schoolId: 'pu' }, loading: false, tokenExpired: false };
  const view = render(<TronClassWorkspaceScreen initialCourse={null} />);
  expect(await view.findByText('請確認校園帳號')).toBeTruthy();
  expect(mockBffRequest).not.toHaveBeenCalled();
  mockAuth.session = platform;
  view.rerender(<TronClassWorkspaceScreen initialCourse={null} />);
  expect(await view.findByRole('button', { name: homework.title })).toBeTruthy();
  expect(actions('sync')).toEqual([{ action: 'sync', courseContextVersion: 1, revision }]);
});

it('offers an independent school login on the unbound screen without establishing a binding', async () => {
  mockConnection = disconnected;
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen initialCourse={null} />);
  const independent = await view.findByRole('button', { name: '只登入校方網站' });
  expect(openURL).not.toHaveBeenCalled();
  fireEvent.press(independent);
  expect(mockOpenBrowser).toHaveBeenCalledWith('https://tronclass.pu.edu.tw/');
  expect(openURL).not.toHaveBeenCalled();
  expect(actions('connect')).toHaveLength(0);
  expect(actions('courses')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(0);
});

it('keeps the course directory when the bound account cannot see the requested course', async () => {
  const view = render(<TronClassWorkspaceScreen initialCourse={999} />);
  await view.findByText('目前的校方課程清單中找不到這門課，請重新整理或選擇其他課程。');
  expect(actions('sync')).toHaveLength(0);
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  expect(actions('sync')).toEqual([{ action: 'sync', courseContextVersion: 1, revision, courseId: 10 }]);
});

it('separates teaching and personal homework for a mixed-role account', async () => {
  mockSnapshot = { ...snapshot,
    courses: [{ ...snapshot.courses[0], courseRole: 'teacher' },
      { ...snapshot.courses[0], id: 11, name: '研究方法', code: 'RM101', courseRole: 'student' }],
    homework: [{ ...homework, submitted: false },
      { ...homework, id: 21, courseId: 11, courseName: '研究方法', title: '自己的報告',
        deadline: '2026-11-20T10:00:00.000Z', submitted: false }],
  };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: '授課作業，1 份' });
  expect(view.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: homework.title }));
  expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: 'https://tronclass.pu.edu.tw/course/10/content#/activity/20' });
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  expect(actions('prepare')).toHaveLength(0);
  expect(view.queryByLabelText('作業內容')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '待繳交，1 份' }));
  expect(view.getByRole('button', { name: '自己的報告' })).toBeTruthy();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
});

it.each([undefined, 'unknown'] as const)('does not infer a student role from an unsubmitted homework: %s', async courseRole => {
  mockSnapshot = { ...snapshot,
    courses: snapshot.courses.map(course => ({ ...course, courseRole })),
    homework: [{ ...homework, submitted: false }],
  };
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: '狀態待確認，1 份' });
  expect(view.getByRole('button', { name: '待繳交，0 份' })).toBeTruthy();
  expect(view.getByRole('button', { name: '已過截止，0 份' })).toBeTruthy();
  expect(actions('prepare')).toHaveLength(0);
});

it('blocks the workspace before contacting the BFF and returns to the previous screen', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const goBack = jest.fn();
  const navigation = { canGoBack: () => true, goBack } as unknown as React.ContextType<typeof NavigationContext>;
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    const view = render(
      <NavigationContext.Provider value={navigation}>
        <TronClassWorkspaceScreen />
      </NavigationContext.Provider>,
    );
    expect(view.getByRole('alert')).toHaveTextContent('此功能目前未開放');
    expect(view.getAllByRole('button')).toHaveLength(1);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '返回' }));
    });
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(mockBffRequest).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  } finally {
    openURL.mockRestore();
  }
});

it('shows personal school windows and drafts without enabling the native writer', async () => {
  mockPreparation = { ...preparation, availability };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText('一般再次繳交：一般繳交次數已用完，剩餘 0 次')).toBeTruthy();
  expect(view.getByText('個人補交：個人補交已開放')).toBeTruthy();
  expect(view.getByText('個人重繳：作業目前未開放重繳')).toBeTruthy();
  expect(view.getByText('校方草稿：校方有 1 份草稿，請至 TronClass 接續')).toBeTruthy();
  expect(view.getByText(/nuni 可送出的方式仍以本頁繳交區為準/)).toBeTruthy();
  expect(view.getByRole('button', { name: '開啟校方作業表單' })).toBeTruthy();
  await previewDraft(view);
  expect(view.getByText('作業草稿預覽')).toBeTruthy();
  expect(view.queryByLabelText('我已確認要把這份作業送至校方')).toBeNull();
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
});

it.each(['draft', 'returned'] as const)('continues a complete %s school version in the native editor and retains chosen files', async (state) => {
  mockPreparation = { ...preparation, history: { ...submissionHistory, entries: [
    { ...submissionHistory.entries[0], state },
    { ...submissionHistory.entries[0], state, id: '31', isLatest: false, contentTruncated: true },
    { ...submissionHistory.entries[0], id: '32', isLatest: false },
  ] } };
  mockDocument.mockResolvedValueOnce({ canceled: false, assets: [{ name: '本機附件.pdf',
    uri: 'file:///cache/picked-answer.pdf', size: 3, mimeType: 'application/pdf' }] });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('本機附件.pdf · 3 B');
  expect(view.queryByRole('button', { name: '用版本 31 的文字接著寫' })).toBeNull();
  expect(view.queryByRole('button', { name: '用版本 32 的文字接著寫' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '用版本 30 的文字接著寫' }));
  expect(view.getByLabelText('作業內容').props.value).toBe('先前版本的答案');
  expect(view.getByText('本機附件.pdf · 3 B')).toBeTruthy();
  expect(view.queryByRole('button', { name: '用版本 30 的文字接著寫' })).toBeNull();
  fireEvent.changeText(view.getByLabelText('作業內容'), '我的修改');
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  fireEvent.press(view.getByRole('button', { name: '恢復本頁作業草稿' }));
  await view.findByDisplayValue('我的修改');
  expect(view.getByText('本機附件.pdf · 3 B')).toBeTruthy();
  expect(mockUpload).not.toHaveBeenCalled();
  expect(actions('submit')).toHaveLength(0);
});

it.each([true, false])('shows the scoped group submission history with records=%s', async (hasRecords) => {
  mockPreparation = { ...preparation, history: {
    ...submissionHistory, state: 'group-available', latestId: hasRecords ? '30' : null,
    entries: hasRecords ? [{ ...submissionHistory.entries[0], state: 'returned', content: '', attachments: [] }] : [],
  } };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText('小組繳交紀錄')).toBeTruthy();
  expect(view.getByText(hasRecords ? '版本 30（校方標示最新） · 退回' : '校方目前未提供你的小組繳交紀錄。')).toBeTruthy();
  expect(view.queryByText('目前無法讀取歷次紀錄。')).toBeNull();
  expect(view.queryByRole('button', { name: '用版本 30 的文字接著寫' })).toBeNull();
  expect(mockSubmissionDownload).not.toHaveBeenCalled();
});

it.each(['accepted', 'format-rejected', 'owner-changed'] as const)(
  'copies a returned attachment into the current local draft only while permitted (%s)', async (outcome) => {
    mockPreparation = { ...preparation, allowedContentTypes: ['application/pdf'], history: {
      ...submissionHistory, entries: [{ ...submissionHistory.entries[0], state: 'returned' }],
    } };
    let finish!: (value: unknown) => void;
    mockSubmissionDownload.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    fireEvent.changeText(view.getByLabelText('作業內容'), '本機已寫的文字');
    fireEvent.press(view.getByRole('button', { name: '將 先前答案.pdf 加入本頁草稿' }));
    await waitFor(() => expect(mockSubmissionDownload).toHaveBeenCalledTimes(1));
    if (outcome === 'owner-changed') {
      mockAuth.session = { platformAccountId: accountB, context: 'context-b' };
      view.rerender(<TronClassWorkspaceScreen />);
    }
    await act(async () => finish({ bytes: new Uint8Array([4, 5, 6]), filename: '先前答案.pdf',
      contentType: outcome === 'format-rejected' ? 'text/plain' : 'application/pdf' }));
    if (outcome === 'accepted') {
      expect(await view.findByText('已將 先前答案.pdf 加入本頁草稿。')).toBeTruthy();
      expect(view.getByLabelText('作業內容').props.value).toBe('本機已寫的文字');
      const copy = [...fileBytes.keys()].find((uri) => uri.endsWith('.draft'))!;
      expect(Array.from(fileBytes.get(copy)!)).toEqual([4, 5, 6]);
      fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
      fireEvent.press(view.getByRole('button', { name: '恢復本頁作業草稿' }));
      await view.findByDisplayValue('本機已寫的文字');
      fireEvent.press(view.getByRole('button', { name: '移除 先前答案.pdf' }));
    } else if (outcome === 'format-rejected') {
      expect(view.getByText(/其中有目前無法在 nuni 繳交的附件格式/)).toBeTruthy();
      expect(view.getByLabelText('作業內容').props.value).toBe('本機已寫的文字');
    }
    expect([...fileBytes.keys()].filter((uri) => uri.endsWith('.draft'))).toHaveLength(0);
    expect(mockShare).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(actions('submit')).toHaveLength(0);
  },
);

it('retries an unavailable personal status without removing the native answer or existing school history', async () => {
  mockPreparation = { ...preparation, history: submissionHistory, availability: { ...availability, state: 'unavailable',
    ordinary: { state: 'unknown', kind: 'unknown', remainingAttempts: null },
    makeUp: { state: 'unknown', updatedAt: null }, resubmit: { state: 'unknown', updatedAt: null },
    draft: { state: 'unknown', submissionId: null, count: null } } };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText(/暫時無法確認你的校方繳交狀態/)).toBeTruthy();
  expect(view.getByText('先前版本的答案')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('作業內容'), '繼續整理中的答案');
  mockPreparation = { ...mockPreparation, availability: { ...availability,
    ordinary: { state: 'open', kind: 'first', remainingAttempts: null } } };
  fireEvent.press(view.getByRole('button', { name: '重新讀取繳交狀態' }));
  await view.findByText('一般初繳：校方目前開放');
  expect(view.getByLabelText('作業內容').props.value).toBe('繼續整理中的答案');
  expect(view.getByText('先前版本的答案')).toBeTruthy();
  expect(actions('prepare')).toHaveLength(2);
  expect(actions('submit')).toHaveLength(0);
});

it('filters school submission states and orders unfinished work by deadline without hiding unknown status', async () => {
  const items = [
    { ...homework, id: 21, title: '已完成報告', submitted: true, deadline: '2026-11-01T00:00:00.000Z' },
    { ...homework, id: 22, title: '未提供期限的作業', submitted: false, deadline: null },
    { ...homework, id: 23, title: '狀態尚未取得的報告', deadline: '2026-11-13T00:00:00.000Z' },
    { ...homework, id: 24, title: '近期報告', submitted: false, deadline: '2026-11-14T00:00:00.000Z' },
    { ...homework, id: 25, courseId: 11, courseName: '資料庫', title: '資料庫練習', submitted: false, deadline: '2026-11-20T00:00:00.000Z' },
  ];
  mockSnapshot = { ...snapshot,
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 11, name: '資料庫' }],
    homework: items,
  };
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: '全部作業，5 份' });
  const filters = view.getByTestId('tronclass-homework-filters');
  expect(filters.props.horizontal).toBe(true);
  expect(within(filters).getAllByRole('button')).toHaveLength(6);
  expect(within(filters).getByRole('button', { name: '授課作業，0 份' })).toBeTruthy();
  const visibleTitles = () => view.getAllByRole('button')
    .map((button) => button.props.accessibilityLabel as string)
    .filter((label) => items.some((item) => item.title === label));
  expect(visibleTitles()).toEqual(['資料庫練習', '未提供期限的作業', '狀態尚未取得的報告', '近期報告', '已完成報告']);
  fireEvent.press(view.getByRole('button', { name: '待繳交，2 份' }));
  expect(view.getByRole('button', { name: '待繳交，2 份' })).toHaveAccessibilityState({ selected: true });
  expect(visibleTitles()).toEqual(['資料庫練習', '未提供期限的作業']);
  fireEvent.press(view.getByRole('button', { name: '已過截止，1 份' }));
  expect(visibleTitles()).toEqual(['近期報告']);
  fireEvent.press(view.getByRole('button', { name: '狀態待確認，1 份' }));
  expect(visibleTitles()).toEqual(['狀態尚未取得的報告']);
  fireEvent.press(view.getByRole('button', { name: '已繳交，1 份' }));
  expect(visibleTitles()).toEqual(['已完成報告']);
  fireEvent.press(view.getByRole('button', { name: '全部作業，5 份' }));
  fireEvent.changeText(view.getByLabelText('搜尋作業'), '資料庫');
  expect(visibleTitles()).toEqual(['資料庫練習']);
  expect(view.getByRole('button', { name: '待繳交，1 份' })).toBeTruthy();
  expect(view.getByRole('button', { name: '狀態待確認，0 份' })).toBeTruthy();
  expect(actions('sync')).toHaveLength(1);
});

it.each(['confirmed', 'submitted'] as const)(
  'updates the assignment list only after a verified %s result and allows a later source refresh',
  async (status) => {
    mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
    mockSnapshot = { ...snapshot, homework: [{ ...homework, submitted: false }] };
    if (status === 'submitted') mockBffRequest.mockImplementation((path, context, input) =>
      input.action === 'submit' ? Promise.resolve({ status, operationId: input.operationId,
        receipt: { id: 'receipt-30', courseId: 10, homeworkId: 20, status: 'submitted',
          source: 'tronclass', submittedAt: '2026-11-18T10:00:00.000Z', content: '我的答案', attachments: [] },
      }) : defaultRequest(path, context, input));
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    await previewDraft(view);
    await confirmAndSend(view);
    await view.findByText(status === 'confirmed' ? '已確認校方版本' : '校方已確認繳交');
    expect(view.getByText('目前清單狀態：已繳交')).toBeTruthy();
    await waitFor(() => expect(view.getByRole('button', { name: '返回作業清單' })).not.toBeDisabled());
    fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
    expect(view.getByRole('button', { name: '已繳交，1 份' })).toBeTruthy();
    expect(view.getByRole('button', { name: '待繳交，0 份' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: '已繳交，1 份' }));
    expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
    // The school's next explicit read can report a changed/returned state.
    await loadOverview(view);
    await view.findByRole('button', { name: '已過截止，1 份' });
    expect(view.getByRole('button', { name: '已繳交，0 份' })).toBeTruthy();
    expect(actions('submit')).toHaveLength(1);
  },
);

it.each(['submit', 'reconcile'] as const)(
  'keeps assignment and account navigation locked during %s and never marks an unknown result as submitted',
  async (action) => {
    mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
    mockSnapshot = { ...snapshot, homework: [{ ...homework, submitted: false }] };
    let resolveOperation: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => { resolveOperation = resolve; });
    mockBffRequest.mockImplementation((path, context, input) =>
      input.action === action ? pending : defaultRequest(path, context, input));
    if (action === 'reconcile') await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
    const view = render(<TronClassWorkspaceScreen />);
    if (action === 'submit') {
      await openAssignment(view);
      await previewDraft(view);
      await confirmAndSend(view);
    } else await selectAssignment(view);
    await waitFor(() => expect(actions(action)).toHaveLength(1));
    for (const name of ['返回作業清單', '管理校方連線']) {
      expect(view.getByRole('button', { name })).toBeDisabled();
      fireEvent.press(view.getByRole('button', { name }));
    }
    expect(actions('status')).toHaveLength(1);
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    const input = actions(action)[0];
    await act(async () => resolveOperation({ status: 'unknown', operationId: input.operationId, receipt: null }));
    await waitFor(() => expect(view.getByRole('button', { name: '返回作業清單' })).not.toBeDisabled());
    fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
    expect(view.getByRole('button', { name: '已繳交，0 份' })).toBeTruthy();
    expect(view.getByRole('button', { name: '已過截止，1 份' })).toBeTruthy();
    expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(input.operationId);
  },
);

it.each(['platform', 'firebase'] as const)('identifies the account that will own the connection on the %s binding form', async (kind) => {
  mockSchool.user = { uid: 'app-user' };
  mockConnection = { ...disconnected };
  const firebaseStatus = jest.spyOn(nativeTransport, 'nativeTronClassFirebaseRequest').mockResolvedValue(disconnected);
  if (kind === 'firebase') mockAuth.session = null;
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByLabelText('TronClass 帳號');
  if (kind === 'platform') {
    expect(view.getByText(/這筆連接會儲存在目前的 nuni 平台帳號/)).toBeTruthy();
    expect(firebaseStatus).not.toHaveBeenCalled();
  } else {
    expect(view.getByText(/這筆連接會儲存在目前登入 App 的帳號/)).toBeTruthy();
    expect(mockBffRequest).not.toHaveBeenCalled();
  }
});

it('keeps connection management collapsed while reading coursework and clears unlink confirmation on collapse', async () => {
  const view = render(<TronClassWorkspaceScreen initialCourse={10} />);
  await view.findByRole('button', { name: homework.title });
  const manage = () => view.getByRole('button', { name: '管理校方連線' });
  expect(manage()).toHaveAccessibilityState({ expanded: false });
  expect(view.queryByRole('button', { name: '解除 TronClass 連接' })).toBeNull();
  fireEvent.press(manage());
  fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
  expect(view.getByRole('button', { name: '確認解除連接並清除草稿' })).toBeTruthy();
  fireEvent.press(manage());
  expect(view.queryByText('校方連線設定')).toBeNull();
  fireEvent.press(manage());
  expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新連接或切換校方帳號' }));
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'local-test-input');
  fireEvent.press(view.getByRole('button', { name: '取消切換帳號' }));
  expect(manage()).toHaveAccessibilityState({ expanded: false });
  expect(view.queryByDisplayValue('local-test-input')).toBeNull();
  expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
  expect(actions('connect')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(1);
  expect(actions('disconnect')).toHaveLength(0);
});

it.each(['course', 'overview'] as const)('dismisses optional connection settings when explicitly selecting a %s from the directory', async destination => {
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  const manage = () => view.getByRole('button', { name: '管理校方連線' });
  fireEvent.press(manage());
  fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
  expect(view.getByRole('button', { name: '確認解除連接並清除草稿' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: destination === 'course'
    ? '程式設計 · 115-1 · CS101' : '顯示全部課程作業' }));
  await view.findByRole('button', { name: homework.title });
  expect(manage()).toHaveAccessibilityState({ expanded: false });
  expect(view.queryByText('校方連線設定')).toBeNull();
  expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
  fireEvent.press(manage());
  expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
  expect(actions('sync')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
});

it('keeps optional account settings while refreshing the same course', async () => {
  const view = render(<TronClassWorkspaceScreen initialCourse={10} />);
  await view.findByRole('button', { name: homework.title });
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
  fireEvent.press(view.getByRole('button', { name: '重新讀取這門課' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  await waitFor(() => expect(view.getByRole('button', { name: '重新讀取這門課' }))
    .toHaveAccessibilityState({ disabled: false }));
  expect(view.getByRole('button', { name: '管理校方連線' })).toHaveAccessibilityState({ expanded: true });
  expect(view.getByRole('button', { name: '確認解除連接並清除草稿' })).toBeTruthy();
  expect(actions('disconnect')).toHaveLength(0);
});

it('opens and refreshes only the course list until the student requests an assignment overview', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(mockBffRequest.mock.calls.map((call) => call[2].action)).toEqual(['status', 'courses']);
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新整理課程清單' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(mockBffRequest.mock.calls.map((call) => call[2].action)).toEqual(['status', 'courses', 'status', 'courses']);
  await loadOverview(view);
  await view.findByRole('button', { name: homework.title });
  expect(actions('sync')).toEqual([{ action: 'sync', revision, courseContextVersion: 1 }]);
});

it('distinguishes same-name courses by source semester and shows only the selected course workspace', async () => {
  const oldCourse = { ...snapshot.courses[0], id: 11, semester: '114-1', status: 'completed' };
  mockSnapshot = { ...snapshot, courses: [...snapshot.courses, oldCourse] };
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync' && input.courseId === 11
    ? Promise.resolve({ ...mockSnapshot, homework: [{ ...homework, courseId: 11, title: '前一學期的作業' }] })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(view.getByRole('button', { name: '程式設計 · 114-1 · CS101' })).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('搜尋課程'), '114-1');
  expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '程式設計 · 114-1 · CS101' }));
  await view.findByRole('button', { name: '前一學期的作業' });
  expect(view.queryByLabelText('搜尋課程')).toBeNull();
  expect(view.queryByRole('button', { name: '程式設計 · 114-1 · CS101' })).toBeNull();
  expect(view.getByText('114-1 · CS101 · 王老師 · 修課學生 · 已結束')).toBeTruthy();
  expect(actions('sync')).toEqual([{ action: 'sync', revision, courseId: 11, courseContextVersion: 1 }]);
  returnToCourses(view);
  expect(view.getByRole('button', { name: '程式設計 · 114-1 · CS101' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '前一學期的作業' })).toBeNull();
});

it('resets homework search and status filters when the student changes courses', async () => {
  mockSnapshot = { ...snapshot, courses: [...snapshot.courses, { ...snapshot.courses[0], id: 11, name: '資料庫' }],
    homework: [{ ...homework, submitted: true }] };
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync' && input.courseId === 11
    ? Promise.resolve({ ...mockSnapshot, homework: [{ ...homework, courseId: 11, courseName: '資料庫', title: '資料庫新作業' }] })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  fireEvent.press(view.getByRole('button', { name: '已繳交，1 份' }));
  fireEvent.changeText(view.getByLabelText('搜尋作業'), '期中');
  await chooseCourse(view, '資料庫 · 115-1 · CS101');
  await view.findByRole('button', { name: '資料庫新作業' });
  expect(view.getByLabelText('搜尋作業').props.value).toBe('');
  expect(view.getByRole('button', { name: '全部作業，1 份' })).toHaveAccessibilityState({ selected: true });
});

it('does not reopen a course when its response arrives after returning to the directory', async () => {
  let finish!: (value: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync'
    ? new Promise((resolve) => { finish = resolve; }) : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  expect(view.getByLabelText('正在讀取所選課程')).toBeTruthy();
  returnToCourses(view);
  await act(async () => finish(snapshot));
  expect(view.getByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  expect(view.queryByRole('button', { name: '返回課程清單' })).toBeNull();
});

it('keeps last-good coursework after a course access denial without treating it as a disconnect', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync'
    ? Promise.reject(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED'))
    : defaultRequest(path, context, input));
  fireEvent.press(view.getByRole('button', { name: '重新讀取這門課' }));
  await view.findByText('目前無法完成這項操作，請稍後重試。');
  expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  expect(actions('status')).toHaveLength(1);
});

it('clears private course content and stale choices when a same-course refresh returns TRONCLASS_COURSE_NOT_FOUND', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync'
    ? Promise.reject(new NuniError(404, 'TRONCLASS_COURSE_NOT_FOUND'))
    : defaultRequest(path, context, input));
  fireEvent.press(view.getByRole('button', { name: '重新讀取這門課' }));
  await view.findByText('目前無法確認課程讀取權限，已收起先前的課務內容。請重新整理課程清單。');
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
  expect(view.queryByLabelText('作業內容')).toBeNull();
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  expect(actions('status')).toHaveLength(1);
});

it('clears private course content when the course grade read returns TRONCLASS_COURSE_NOT_FOUND', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'course-grades'
    ? Promise.reject(new NuniError(404, 'TRONCLASS_COURSE_NOT_FOUND'))
    : defaultRequest(path, context, input));
  fireEvent.press(view.getByRole('button', { name: '成績與其他活動' }));
  // The grade card hands the revocation to the workspace, which closes every course.
  await view.findByText('目前無法確認課程讀取權限，已收起先前的課務內容。請重新整理課程清單。');
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
  expect(view.queryByText(/課程總成績/)).toBeNull();
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  expect(actions('course-grades')).toHaveLength(1);
  expect(actions('status')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
});

it.each([401, 403])('keeps last-good coursework after sync fails with %s', async (status) => {
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: homework.title });
  let rejectSync!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'sync') return new Promise((_resolve, reject) => { rejectSync = reject; });
    return defaultRequest(path, context, input);
  });
  fireEvent.press(view.getByRole('button', { name: '重新讀取跨課程作業' }));
  await act(async () => rejectSync(new NuniError(status,
    status === 401 ? 'FORBIDDEN' : 'TRONCLASS_COURSE_ACCESS_DENIED')));
  await view.findByText('目前無法完成這項操作，請稍後重試。');
  expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
});

it.each([401, 403])('lets a late course success recover after directory %s', async (status) => {
  let rejectIndex!: (error: unknown) => void;
  let finishSync!: (value: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses') return new Promise((_resolve, reject) => { rejectIndex = reject; });
    if (input.action === 'sync') return new Promise((resolve) => { finishSync = resolve; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await act(async () => rejectIndex(new NuniError(status,
    status === 401 ? 'FORBIDDEN' : 'TRONCLASS_COURSE_ACCESS_DENIED')));
  await view.findByText('目前無法完成這項操作，請稍後重試。');
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  expect(view.getByRole('button', { name: '解除 TronClass 連接' })).toBeTruthy();
  await act(async () => finishSync(snapshot));
  await view.findByRole('button', { name: homework.title });
  expect(view.getByText('已連接 同學 A')).toBeTruthy();
});

it('retires the editor after SESSION_EXPIRED', async () => {
  let rejectIndex!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses') return new Promise((_resolve, reject) => { rejectIndex = reject; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.changeText(view.getByLabelText('作業內容'), '撤銷後不可恢復');
  await act(async () => rejectIndex(new NuniError(401, 'SESSION_EXPIRED')));
  await view.findByText('nuni 登入已到期，請重新登入。');
  expect(view.queryByLabelText('作業內容')).toBeNull();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
});

it.each(['success', 'failure'] as const)(
  'ignores a late course %s after a concurrent directory SESSION_EXPIRED',
  async outcome => {
    let rejectIndex!: (error: unknown) => void;
    let finishSync!: (value: unknown) => void;
    let rejectSync!: (error: unknown) => void;
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'courses') return new Promise((_resolve, reject) => { rejectIndex = reject; });
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    await loadOverview(view);
    await view.findByRole('button', { name: homework.title });
    expect(actions('sync')).toHaveLength(1);
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'sync') return new Promise((resolve, reject) => {
        finishSync = resolve;
        rejectSync = reject;
      });
      return defaultRequest(path, context, input);
    });
    fireEvent.press(view.getByRole('button', { name: '重新讀取跨課程作業' }));
    await waitFor(() => expect(actions('sync')).toHaveLength(2));
    expect(typeof finishSync).toBe('function');
    expect(typeof rejectSync).toBe('function');
    await act(async () => rejectIndex(new NuniError(401, 'SESSION_EXPIRED')));
    await view.findByText('nuni 登入已到期，請重新登入。');
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    await act(async () => {
      if (outcome === 'success') finishSync(snapshot);
      else rejectSync(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED'));
    });
    expect(view.getByText('nuni 登入已到期，請重新登入。')).toBeTruthy();
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByLabelText('作業內容')).toBeNull();
  },
);

it('keeps an open editor when a concurrent directory read returns a feed 403', async () => {
  let rejectIndex!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'courses'
    ? new Promise((_resolve, reject) => { rejectIndex = reject; }) : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.changeText(view.getByLabelText('作業內容'), '保留在本頁的草稿');
  await act(async () => rejectIndex(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED')));
  expect(view.getByLabelText('作業內容')).toBeTruthy();
  expect(view.getByLabelText('作業內容').props.value).toBe('保留在本頁的草稿');
});

it('loads courses, distinguishes unknown submitted state and permits a read-only local preview without writes', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText('目前清單狀態：尚未確認')).toBeTruthy();
  await previewDraft(view);
  expect(view.getByText('作業草稿預覽')).toBeTruthy();
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
  expect(actions('prepare')).toHaveLength(2);
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
it('performs fresh preparation after preview and confirmation, then shows acknowledged readback without inventing a submission time', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  await confirmAndSend(view);
  await view.findByText('已確認校方版本');
  expect(actions('prepare')).toHaveLength(3);
  expect(actions('submit')).toHaveLength(1);
  expect(actions('submit')[0]).toMatchObject({
    courseId: 10,
    homeworkId: 20,
    revision,
    content: '我的答案',
    attachments: [],
    confirmed: true,
  });
  expect(view.getByText('來源紀錄時間：未提供')).toBeTruthy();
  expect(view.queryByText(/^繳交時間：/)).toBeNull();
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBeNull();
});
it('selects native files, freezes bytes for preview, uploads once and submits only the returned verified ID', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  mockDocument.mockResolvedValue({
    canceled: false,
    assets: [
      {
        name: '答案.pdf',
        uri: 'file:///cache/picked-answer.pdf',
        size: 3,
        mimeType: 'application/pdf',
      },
    ],
  });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('答案.pdf · 3 B');
  await previewDraft(view);
  // The source file changed after preview. Only the frozen, confirmed bytes may be sent.
  for (const uri of fileBytes.keys())
    if (uri.endsWith('.draft')) fileBytes.set(uri, new Uint8Array([9, 9, 9]));
  await confirmAndSend(view);
  await view.findByText('已確認校方版本');
  expect(mockDocument).toHaveBeenCalledWith({
    multiple: true,
    copyToCacheDirectory: true,
    type: '*/*',
  });
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(Array.from(mockUpload.mock.calls[0][2])).toEqual([1, 2, 3]);
  expect(actions('submit')[0].attachments).toEqual([mockUpload.mock.calls[0][4].fileId]);
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.setItem).toHaveBeenCalledWith(
    expect.stringContaining('pending.v2:'),
    actions('submit')[0].operationId,
  );
});
it('requires a new confirmation if the final prepare changes the school rules, without uploading or submitting', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  mockPreparation = { ...mockPreparation, title: '校方已更新作業題目' };
  await confirmAndSend(view);
  await view.findByText('校方作業條件已變更，請查看最新要求並重新確認。');
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(view.getByRole('button', { name: '確認並繳交至 TronClass' })).toBeDisabled();
});
it('does not treat a newer observation timestamp as a changed confirmation requirement', async () => {
  const details = {
    status: 'available' as const,
    fetchedAt: '2026-11-18T10:00:00.000Z',
    submissionType: 'individual' as const,
    mode: 'normal' as const,
    opensAt: null,
    deadline: null,
    isInProgress: true,
    isClosed: false,
    attempts: { unlimited: null, limit: null, used: null, remaining: null },
    resubmissionOpen: null,
    retractAllowed: null,
  };
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null, details };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  mockPreparation = {
    ...mockPreparation,
    details: { ...details, fetchedAt: '2026-11-18T10:01:00.000Z' },
  };
  await confirmAndSend(view);
  await view.findByText('已確認校方版本');
  expect(actions('submit')).toHaveLength(1);
});
it('never resends a lost submit reply and only queries the original operation', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  mockBffRequest.mockImplementation((path, context, input) =>
    input.action === 'submit'
      ? Promise.reject(new NuniError(0, 'NETWORK_ERROR'))
      : defaultRequest(path, context, input),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  await confirmAndSend(view);
  await view.findByText('前次送出結果待確認');
  const pending = actions('submit')[0].operationId;
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(pending);
  fireEvent.press(view.getByRole('button', { name: '查詢原送出結果' }));
  await waitFor(() => expect(actions('reconcile')).toHaveLength(1));
  expect(actions('reconcile')[0]).toEqual({ action: 'reconcile', operationId: pending, revision });
  expect(actions('submit')).toHaveLength(1);
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
});
it('restores a pending operation as read-only reconciliation before any editor can send', async () => {
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  const view = render(<TronClassWorkspaceScreen />);
  await selectAssignment(view);
  await view.findByText('前次送出結果待確認');
  await waitFor(() => expect(actions('reconcile')).toHaveLength(1));
  expect(actions('submit')).toHaveLength(0);
  expect(view.queryByLabelText('作業內容')).toBeNull();
});
it.each([studentKey, 'f'.repeat(64)])(
  'reconciles a pending operation after reconnect only for the same student: %s',
  async (key) => {
    await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
    mockConnection = { ...connection, connected: false, studentKey: null };
    const view = render(<TronClassWorkspaceScreen />);
    const passwordInput = await view.findByLabelText('TronClass 密碼');
    mockConnection = { ...connection, revision: nextRevision, studentKey: key };
    mockSnapshot = { ...snapshot, revision: nextRevision };
    mockPreparation = { ...preparation, revision: nextRevision };
    fireEvent.changeText(passwordInput, 'fixture-input');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    if (key === studentKey) {
      await selectAssignment(view);
      await view.findByText('前次送出結果待確認');
      await waitFor(() => expect(actions('reconcile')).toEqual([
        { action: 'reconcile', operationId, revision: nextRevision },
      ]));
    } else {
      await openAssignment(view);
      expect(view.queryByText('前次送出結果待確認')).toBeNull();
      expect(actions('reconcile')).toHaveLength(0);
    }
    expect(actions('submit')).toHaveLength(0);
  },
);
it('unlocks editing only after the server explicitly proves that the final submission was not started', async () => {
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  mockBffRequest.mockImplementation((path, context, input) =>
    input.action === 'reconcile'
      ? Promise.reject(new NuniError(409, 'TRONCLASS_SUBMISSION_NOT_STARTED'))
      : defaultRequest(path, context, input),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await view.findByText('已確認這次作業未送出，請重新預覽與確認後再繳交。');
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBeNull();
  expect(actions('submit')).toHaveLength(0);
});
it('explicitly stops a failed upload preparation, keeps text and files, and requires a fresh preview before a new operation', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  mockDocument.mockResolvedValue({ canceled: false, assets: [{
    name: '答案.pdf', uri: 'file:///cache/picked-answer.pdf', size: 3, mimeType: 'application/pdf',
  }] });
  mockUpload.mockRejectedValueOnce(new NuniError(0, 'NETWORK_ERROR'));
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'cancel-preparation'
    ? Promise.resolve({ status: 'cancelled', operationId: input.operationId,
      courseId: input.courseId, homeworkId: input.homeworkId })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('答案.pdf · 3 B');
  await previewDraft(view, '保留原本整理的答案');
  await confirmAndSend(view);
  await view.findByText('前次送出結果待確認');
  const firstOperation = mockUpload.mock.calls[0][4].operationId;
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(firstOperation);
  expect(actions('cancel-preparation')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
  await view.findByText('已停止尚未送出的準備，文字與附件已保留。請重新預覽與確認後再繳交。');
  expect(actions('cancel-preparation')).toEqual([{ action: 'cancel-preparation',
    courseId: 10, homeworkId: 20, revision, operationId: firstOperation }]);
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBeNull();
  expect(view.getByLabelText('作業內容').props.value).toBe('保留原本整理的答案');
  expect(view.getByText('答案.pdf · 3 B')).toBeTruthy();
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
  for (const uri of fileBytes.keys())
    if (uri.endsWith('.draft')) fileBytes.set(uri, new Uint8Array([9, 8, 7]));
  fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
  await view.findByText('確認這次作業內容');
  await waitFor(() => expect(view.queryByLabelText('正在準備預覽並重新核對作業…')).toBeNull());
  expect(view.getByRole('button', { name: '確認並繳交至 TronClass' })).toBeDisabled();
  await confirmAndSend(view);
  await view.findByText('已確認校方版本');
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(Array.from(mockUpload.mock.calls[1][2])).toEqual([9, 8, 7]);
  expect(actions('submit')).toHaveLength(1);
  expect(actions('submit')[0].operationId).not.toBe(firstOperation);
});
it.each(['unknown', 'malformed', 'network'])(
  'keeps the pending operation and disables editing after a %s cancellation outcome', async (outcome) => {
    await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action !== 'cancel-preparation') return defaultRequest(path, context, input);
      if (outcome === 'network') return Promise.reject(new NuniError(0, 'NETWORK_ERROR'));
      return Promise.resolve({ status: outcome === 'malformed' ? ['cancelled'] : 'unknown',
        operationId, courseId: 10, homeworkId: 20 });
    });
    const view = render(<TronClassWorkspaceScreen />);
    await selectAssignment(view);
    await waitFor(() => expect(view.getByRole('button', { name: '停止準備並返回編輯' })).not.toBeDisabled());
    fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
    await waitFor(() => expect(actions('cancel-preparation')).toHaveLength(1));
    await waitFor(() => expect(view.getByRole('button', { name: '停止準備並返回編輯' })).not.toBeDisabled());
    expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(operationId);
    expect(view.getByText('前次送出結果待確認')).toBeTruthy();
    expect(view.queryByLabelText('作業內容')).toBeNull();
    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    expect(actions('submit')).toHaveLength(0);
    expect(mockUpload).not.toHaveBeenCalled();
  },
);
it('keeps a cancelled operation pending when device storage removal fails and allows explicit retry', async () => {
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'cancel-preparation'
    ? Promise.resolve({ status: 'cancelled', operationId, courseId: 10, homeworkId: 20 })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await selectAssignment(view);
  await waitFor(() => expect(view.getByRole('button', { name: '停止準備並返回編輯' })).not.toBeDisabled());
  jest.mocked(AsyncStorage.removeItem).mockRejectedValueOnce(new Error('storage unavailable'));
  fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
  await view.findByText('已停止準備，但無法更新裝置紀錄。請再次停止準備後再編輯。');
  expect(view.queryByLabelText('作業內容')).toBeNull();
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(operationId);
  fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
  await view.findByLabelText('作業內容');
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBeNull();
  expect(actions('cancel-preparation')).toHaveLength(2);
  expect(actions('submit')).toHaveLength(0);
});
it('preserves a newer same-owner pending operation when an earlier cancellation response arrives', async () => {
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  let finish: (value: unknown) => void = () => undefined;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'cancel-preparation'
    ? new Promise(resolve => { finish = resolve; })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await selectAssignment(view);
  await waitFor(() => expect(view.getByRole('button', { name: '停止準備並返回編輯' })).not.toBeDisabled());
  fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
  await waitFor(() => expect(actions('cancel-preparation')).toHaveLength(1));
  // Another screen has independently resolved the old operation and started a
  // new one while this screen is still waiting for its original cancellation.
  const newer = '22222222-2222-4222-8222-222222222222';
  await clearNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, newer);
  const removals = jest.mocked(AsyncStorage.removeItem).mock.calls.length;
  await act(async () => { finish({ status: 'cancelled', operationId, courseId: 10, homeworkId: 20 }); });
  await view.findByText('裝置已有另一筆待查操作，請返回作業清單再開啟，先查證該筆紀錄。');
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(newer);
  expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(removals);
  expect(view.getByText('前次送出結果待確認')).toBeTruthy();
  expect(view.queryByLabelText('作業內容')).toBeNull();
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
});
it.each(['owner', 'session', 'unmount', 'expired-binding'])(
  'does not clear a pending operation for a delayed cancellation after %s changes', async (change) => {
    await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
    let finish: (value: unknown) => void = () => undefined;
    mockBffRequest.mockImplementation((path, context, input) => input.action === 'cancel-preparation'
      ? new Promise(resolve => { finish = resolve; })
      : defaultRequest(path, context, input));
    const view = render(<TronClassWorkspaceScreen />);
    await selectAssignment(view);
    await waitFor(() => expect(view.getByRole('button', { name: '停止準備並返回編輯' })).not.toBeDisabled());
    fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
    fireEvent.press(view.getByRole('button', { name: '停止準備並返回編輯' }));
    await waitFor(() => expect(actions('cancel-preparation')).toHaveLength(1));
    expect(view.getByRole('button', { name: '查詢原送出結果' })).toBeDisabled();
    if (change === 'unmount') view.unmount();
    else if (change === 'expired-binding')
      jest.mocked(Date.now).mockReturnValue(Date.parse(connection.expiresAt!) + 1);
    else {
      mockAuth = { ...mockAuth, session: {
        platformAccountId: change === 'owner' ? accountB : accountA, context: 'context-next',
      } };
      mockConnection = { ...disconnected };
      view.rerender(<TronClassWorkspaceScreen />);
    }
    await act(async () => { finish({ status: 'cancelled', operationId, courseId: 10, homeworkId: 20 }); });
    expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(operationId);
    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    expect(actions('submit')).toHaveLength(0);
    if (change !== 'unmount') expect(view.queryByLabelText('作業內容')).toBeNull();
  },
);
it('blocks a send if the operation journal cannot be read', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('storage unavailable'));
  const view = render(<TronClassWorkspaceScreen />);
  await selectAssignment(view);
  await view.findByText('無法讀取前次送出紀錄。請重新讀取，確認之前沒有待查操作後才能送出。');
  expect(view.getByRole('button', { name: '預覽並重新核對' })).toBeDisabled();
  expect(actions('submit')).toHaveLength(0);
});
it('does not upload or submit if the operation journal cannot be persisted', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('storage unavailable'));
  await confirmAndSend(view);
  await view.findByText('無法保留送出查證編號，這次尚未送出。請重新讀取作業後再試。');
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
});
it('blocks a changed local file before preview can grant confirmation', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  mockDocument.mockResolvedValue({
    canceled: false,
    assets: [
      {
        name: '答案.pdf',
        uri: 'file:///cache/picked-answer.pdf',
        size: 3,
        mimeType: 'application/pdf',
      },
    ],
  });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('答案.pdf · 3 B');
  for (const uri of fileBytes.keys())
    if (uri.endsWith('.draft')) fileBytes.set(uri, new Uint8Array(9));
  fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
  await view.findByText('附件已變更或無法讀取。請移除後重新選檔，再預覽作業。');
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
});
it('drops a delayed previous-owner response after account switching', async () => {
  let resolveStatus: (value: unknown) => void = () => undefined;
  mockBffRequest.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveStatus = resolve;
      }),
  );
  const view = render(<TronClassWorkspaceScreen />);
  mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
  mockConnection = { ...disconnected };
  view.rerender(<TronClassWorkspaceScreen />);
  await view.findByLabelText('TronClass 帳號');
  await act(async () => {
    resolveStatus(connection);
  });
  expect(view.queryByText('已連接 同學 A')).toBeNull();
  expect(actions('sync')).toHaveLength(0);
});
it('aborts native login, verifies the binding before retry, and ignores the old attempt while a new login is pending', async () => {
  mockConnection = { ...disconnected };
  let finishFirst!: (value: unknown) => void;
  let finishSecond!: (value: unknown) => void;
  let finishStatus!: (value: unknown) => void;
  const first = new Promise(resolve => { finishFirst = resolve; });
  const second = new Promise(resolve => { finishSecond = resolve; });
  const status = new Promise(resolve => { finishStatus = resolve; });
  let statusCount = 0;
  let connectCount = 0;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'status') return ++statusCount === 1 ? Promise.resolve(disconnected) : status;
    if (input.action === 'connect') return ++connectCount === 1 ? first : second;
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
  fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
  await waitFor(() => expect(actions('connect')).toHaveLength(1));
  const firstSignal = mockBffRequest.mock.calls.find(call => call[2].action === 'connect')![5] as AbortSignal;
  expect(firstSignal.aborted).toBe(false);
  fireEvent.press(view.getByRole('button', { name: '取消連接' }));
  expect(firstSignal.aborted).toBe(true);
  await waitFor(() => expect(actions('status')).toHaveLength(2));
  expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
  const fresh = { ...disconnected, revision: nextRevision, account: 'student-a' };
  await act(async () => finishStatus(fresh));
  fireEvent.changeText(await view.findByLabelText('TronClass 密碼'), 'new-password');
  fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
  await waitFor(() => expect(actions('connect')).toHaveLength(2));
  expect(actions('connect')[1].expectedRevision).toBe(nextRevision);
  await act(async () => finishFirst(connection));
  expect(view.getByRole('button', { name: '驗證並連接 TronClass' })).toBeDisabled();
  expect(view.queryByText('已連接 同學 A')).toBeNull();
  expect(actions('sync')).toHaveLength(0);
  mockConnection = { ...connection };
  await act(async () => finishSecond(connection));
  expect(await view.findByText('已連接 同學 A')).toBeTruthy();
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('courses')).toEqual([{ action: 'courses', revision, courseContextVersion: 1 }]);
  expect(actions('sync')).toHaveLength(0);
});

it.each(['student-a', 'student-b'])(
  'requires account confirmation after cancelling an unresolved first login: %s',
  async account => {
    mockConnection = { ...disconnected };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockBffRequest.mockImplementation((path, context, input) =>
      input.action === 'connect' ? pending : defaultRequest(path, context, input));
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(actions('connect')).toHaveLength(1));
    mockConnection = { ...connection, account, revision: nextRevision,
      studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
    fireEvent.press(view.getByRole('button', { name: '取消連接' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    await act(async () => finish(connection));
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('connect')).toHaveLength(1);
  },
);

it.each(['student-a', 'student-b'])(
  'refreshes a native login CAS conflict without replaying credentials or reading the replacement account: %s',
  async account => {
    mockConnection = { ...disconnected };
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'connect') {
        mockConnection = { ...connection, account, revision: nextRevision,
          studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
        return Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      }
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(view.getByText('校方帳號待確認')).toBeTruthy();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.getByText(new RegExp(`帳號：${account}`))).toBeTruthy();
    expect(view.queryByRole('button', { name: '重新連接或切換校方帳號' })).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(view.getByRole('button', { name: '解除 TronClass 連接' })).toBeTruthy();
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(view.queryByText('校方帳號待確認')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    expect(view.getByRole('button', { name: '重新連接或切換校方帳號' })).toBeTruthy();
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('connect')).toHaveLength(1);
  },
);

it.each(['elapsed', 'missing'] as const)(
  'does not expose an initial connected status with %s expiry',
  async expiry => {
    mockConnection = { ...connection,
      expiresAt: expiry === 'elapsed' ? '2026-11-18T10:00:00.000Z' : null };
    const view = render(<TronClassWorkspaceScreen />);
    await view.findByText('連接狀態待確認');
    // The loading view already has the "unknown" heading. Wait for the expired
    // reply and the unlocked retry before simulating recovery.
    await view.findByText('TronClass 登入已到期，請重新連接。');
    await waitFor(() => expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled());
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(actions('status')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
    mockConnection = { ...connection };
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByText('已連接 同學 A');
    await waitFor(() => expect(actions('courses')).toHaveLength(1));
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
  },
);

it.each(['elapsed', 'missing'] as const)(
  'does not accept a successful login with %s expiry',
  async expiry => {
    mockConnection = { ...disconnected };
    let finishConnect!: (value: unknown) => void;
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'connect') {
        mockConnection = { ...connection, account: 'student-b', revision: nextRevision,
          studentKey: 'f'.repeat(64), expiresAt: expiry === 'elapsed' ? '2026-11-18T10:00:01.000Z' : null };
        return new Promise((resolve) => { finishConnect = resolve; });
      }
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(typeof finishConnect).toBe('function'));
    jest.mocked(Date.now).mockReturnValue(Date.parse('2026-11-18T10:00:01.000Z'));
    await act(async () => { finishConnect(mockConnection); });
    await view.findByText('連接狀態待確認');
    expect(view.queryByText(/帳號：student-b/)).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(actions('status')).toHaveLength(1);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
    mockConnection = { ...mockConnection, expiresAt: connection.expiresAt };
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(2);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('submit')).toHaveLength(0);
  },
);

it.each(['status reply', 'consent tap'] as const)(
  'does not expose or accept a replacement binding that expires before %s',
  async stage => {
    mockConnection = { ...disconnected };
    let finishStatus!: (value: unknown) => void;
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'connect') {
        mockConnection = { ...connection, account: 'student-b', revision: nextRevision,
          studentKey: 'f'.repeat(64), expiresAt: '2026-11-18T10:00:01.000Z' };
        return Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      }
      if (input.action === 'status' && mockConnection.connected && stage === 'status reply')
        return new Promise((resolve) => { finishStatus = resolve; });
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    if (stage === 'status reply') {
      await waitFor(() => expect(typeof finishStatus).toBe('function'));
      jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!));
      await act(async () => { finishStatus(mockConnection); });
    } else {
      const consent = await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
      jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!));
      fireEvent.press(consent);
    }
    await view.findByText('連接狀態待確認');
    expect(view.queryByText(/帳號：student-b/)).toBeNull();
    expect(view.queryByRole('button', { name: '繼續讀取目前帳號的課程' })).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
    // Once the server returns a valid replacement, confirmation is still required.
    mockConnection = { ...mockConnection, expiresAt: connection.expiresAt };
    mockBffRequest.mockImplementation(defaultRequest);
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(3);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(1);
  },
);

it('keeps login credentials cleared when the automatic conflict status read fails and retries only status', async () => {
  mockConnection = { ...disconnected };
  let failRefresh = false;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'connect') {
      mockConnection = { ...connection, account: 'student-b', revision: nextRevision,
        studentKey: 'f'.repeat(64) };
      failRefresh = true;
      return Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
    }
    if (input.action === 'status' && failRefresh) {
      failRefresh = false;
      return Promise.reject(new NuniError(504, 'TRONCLASS_TIMEOUT'));
    }
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
  fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
  await view.findByText(/請重新讀取連接狀態，不需再次輸入密碼。/);
  expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
  expect(actions('status')).toHaveLength(2);
  expect(actions('connect')).toHaveLength(1);
  expect(actions('courses')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
  await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  expect(actions('status')).toHaveLength(3);
  expect(actions('connect')).toHaveLength(1);
  expect(actions('courses')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(0);
  expect(actions('prepare')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
  expect(actions('connect')).toHaveLength(1);
});

it.each([
  [0, 'NETWORK_ERROR', 'student-b'],
  [504, 'TRONCLASS_TIMEOUT', 'student-a'],
] as const)(
  'requires confirmation after an ambiguous first login failure (%s %s): %s',
  async (status, code, account) => {
    mockConnection = { ...disconnected };
    mockBffRequest.mockImplementation((path, context, input) => {
      if (input.action === 'connect') {
        mockConnection = { ...connection, account, revision: nextRevision,
          studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
        return Promise.reject(new NuniError(status, code));
      }
      return defaultRequest(path, context, input);
    });
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(actions('connect')).toHaveLength(1));
    await waitFor(() => expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled());
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('connect')).toHaveLength(1);
  },
);

it.each(['student-a', 'student-b'])(
  'requires account confirmation when the same owner context changes during a pending login: %s',
  async account => {
    mockConnection = { ...disconnected };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockBffRequest.mockImplementation((path, context, input) =>
      input.action === 'connect' ? pending : defaultRequest(path, context, input));
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(actions('connect')).toHaveLength(1));
    const signal = mockBffRequest.mock.calls.find(call => call[2].action === 'connect')![5] as AbortSignal;
    mockConnection = { ...connection, account, revision: nextRevision,
      studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
    mockAuth = { ...mockAuth, session: { platformAccountId: accountA, context: 'context-next' } };
    view.rerender(<TronClassWorkspaceScreen />);
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(signal.aborted).toBe(true);
    await act(async () => finish(connection));
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('connect')).toHaveLength(1);
  },
);

it.each(['unmount', 'owner', 'context', 'background'] as const)(
  'aborts a pending native login on %s and discards a late connection response', async change => {
    mockConnection = { ...disconnected };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockBffRequest.mockImplementation((path, context, input) => input.action === 'connect'
      ? pending : defaultRequest(path, context, input));
    const appState = jest.spyOn(AppState, 'addEventListener');
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(actions('connect')).toHaveLength(1));
    const signal = mockBffRequest.mock.calls.find(call => call[2].action === 'connect')![5] as AbortSignal;
    if (change === 'unmount') view.unmount();
    else if (change === 'background') {
      act(() => appState.mock.calls.find(([event]) => event === 'change')![1]('background'));
      expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
      expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
    } else {
      mockAuth = { ...mockAuth, session: { platformAccountId: change === 'owner' ? accountB : accountA, context: 'context-next' } };
      view.rerender(<TronClassWorkspaceScreen />);
      await view.findByLabelText('TronClass 帳號');
    }
    expect(signal.aborted).toBe(true);
    await act(async () => finish(connection));
    expect(actions('sync')).toHaveLength(0);
    expect(actions('courses')).toHaveLength(0);
    if (change !== 'unmount') expect(view.queryByText('已連接 同學 A')).toBeNull();
  },
);
it.each(['student-a', 'student-b'])(
  'reconciles background-cancelled login on foreground without replaying credentials: %s',
  async account => {
    mockConnection = { ...disconnected };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockBffRequest.mockImplementation((path, context, input) =>
      input.action === 'connect' ? pending : defaultRequest(path, context, input));
    const appState = jest.spyOn(AppState, 'addEventListener');
    const view = render(<TronClassWorkspaceScreen />);
    fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await waitFor(() => expect(actions('connect')).toHaveLength(1));
    const signal = mockBffRequest.mock.calls.find(call => call[2].action === 'connect')![5] as AbortSignal;
    const change = appState.mock.calls.find(([event]) => event === 'change')![1];
    act(() => change('background'));
    expect(signal.aborted).toBe(true);
    expect(actions('status')).toHaveLength(1);
    mockConnection = { ...connection, account, revision: nextRevision,
      studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
    act(() => change('active'));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    act(() => change('active'));
    await act(async () => finish(connection));
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(1);
    expect(actions('courses')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(0);
    expect(actions('prepare')).toHaveLength(0);
    expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses')).toEqual([{ action: 'courses', courseContextVersion: 1, revision: nextRevision }]);
    expect(actions('connect')).toHaveLength(1);
  },
);

it.each(['route-only', 'foreground-before-focus', 'focus-before-foreground'] as const)(
  'reconciles interrupted login only when both native route and app are visible: %s',
  async order => {
  mockConnection = { ...disconnected };
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'connect'
    ? pending : defaultRequest(path, context, input));
  let focused = true;
  const listeners: Record<string, () => void> = {};
  const removeBlur = jest.fn();
  const removeFocus = jest.fn();
  const appState = jest.spyOn(AppState, 'addEventListener');
  const navigation = {
    isFocused: () => focused,
    addListener: jest.fn((event: string, listener: () => void) => {
      listeners[event] = listener;
      return event === 'blur' ? removeBlur : removeFocus;
    }),
  } as unknown as React.ContextType<typeof NavigationContext>;
  const view = render(<NavigationContext.Provider value={navigation}>
    <TronClassWorkspaceScreen />
  </NavigationContext.Provider>);
  fireEvent.changeText(await view.findByLabelText('TronClass 帳號'), 'student-a');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'synthetic-password');
  fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
  await waitFor(() => expect(actions('connect')).toHaveLength(1));
  const signal = mockBffRequest.mock.calls.find(call => call[2].action === 'connect')![5] as AbortSignal;
  const change = appState.mock.calls.find(([event]) => event === 'change')![1];
  focused = false;
  act(() => listeners.blur());
  expect(signal.aborted).toBe(true);
  expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
  expect(actions('status')).toHaveLength(1);
  mockConnection = { ...connection, account: 'student-b', revision: nextRevision, studentKey: 'f'.repeat(64) };
  if (order !== 'route-only') act(() => change('background'));
  if (order === 'foreground-before-focus') {
    act(() => change('active'));
    expect(actions('status')).toHaveLength(1);
  }
  focused = true;
  act(() => listeners.focus());
  if (order === 'focus-before-foreground') {
    expect(actions('status')).toHaveLength(1);
    act(() => change('active'));
  }
  await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  act(() => listeners.focus());
  act(() => change('active'));
  await act(async () => finish(connection));
  expect(actions('status')).toHaveLength(2);
  expect(actions('connect')).toHaveLength(1);
  expect(actions('courses')).toHaveLength(0);
  expect(actions('sync')).toHaveLength(0);
  expect(view.queryByDisplayValue('synthetic-password')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('courses')).toEqual([{ action: 'courses', courseContextVersion: 1, revision: nextRevision }]);
  view.unmount();
  expect(removeBlur).toHaveBeenCalledTimes(1);
  expect(removeFocus).toHaveBeenCalledTimes(1);
  },
);
it('requires confirmed rules even if an older prepare response says canSubmit', async () => {
  mockPreparation = { ...preparation, canSubmit: true, rules: undefined };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  await previewDraft(view);
  expect(view.getByText('作業草稿預覽')).toBeTruthy();
  expect(view.queryByRole('button', { name: '確認並繳交至 TronClass' })).toBeNull();
});
it('uses explicitly empty current assignment content and a removed deadline without reviving stale list text', async () => {
  mockPreparation = { ...preparation, title: '新版題目', description: '', deadline: null };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText('新版題目')).toBeTruthy();
  expect(view.getByText('校方尚未提供文字說明。')).toBeTruthy();
  expect(view.getByText('截止時間：未提供')).toBeTruthy();
  expect(view.queryByText(homework.description)).toBeNull();
});
it('masks school data and drops the draft immediately on a nuni owner switch', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.changeText(view.getByLabelText('作業內容'), '帳號 A 的私密草稿');
  mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
  mockConnection = { ...disconnected };
  view.rerender(<TronClassWorkspaceScreen />);
  await view.findByLabelText('TronClass 帳號');
  expect(view.queryByDisplayValue('帳號 A 的私密草稿')).toBeNull();
  expect(view.queryByText(homework.title)).toBeNull();
  expect(mockBffRequest.mock.calls.at(-1)?.[1]).toBe('context-b');
});
it('asks a guest to sign in with a return to the workspace before requesting any school data', () => {
  mockAuth.session = null;
  const navigation = { getState: () => ({ routeNames: ['NuniWorkspace'] }), navigate: jest.fn() };
  const view = render(
    <NavigationContext.Provider value={navigation as never}><TronClassWorkspaceScreen /></NavigationContext.Provider>,
  );
  fireEvent.press(view.getByRole('button', { name: '前往 nuni 登入' }));
  expect(navigation.navigate).toHaveBeenCalledWith('NuniWorkspace', { returnTo: 'TronClassWorkspace' });
  expect(mockBffRequest).not.toHaveBeenCalled();
});
it('does not fall back to stale Firebase when the platform session is unresolved', async () => {
  mockAuth = { session: null, loading: false, error: 'unverified', pendingLogout: false };
  mockSchool = { user: { uid: 'firebase-old-owner' }, loading: false, tokenExpired: false };
  const view = render(<TronClassWorkspaceScreen />);
  expect(view.getByText('請先確認 nuni 登入')).toBeTruthy();
  expect(mockBffRequest).not.toHaveBeenCalled();
});
it.each([studentKey, 'f'.repeat(64)])(
  'restores text and temporary files only for the same verified school fingerprint after reconnect: %s',
  async (key) => {
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    mockDocument.mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          name: '答案.pdf',
          uri: 'file:///cache/picked-answer.pdf',
          size: 3,
          mimeType: 'application/pdf',
        },
      ],
    });
    fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
    await view.findByText('答案.pdf · 3 B');
    fireEvent.changeText(view.getByLabelText('作業內容'), '待恢復草稿');
    mockBffRequest.mockImplementationOnce(async () => {
      throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
    });
    fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
    await view.findByText('本頁草稿等待恢復');
    mockConnection = { ...connection, connected: false, studentKey: null };
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByLabelText('TronClass 密碼');
    mockConnection = { ...connection, revision: nextRevision, studentKey: key };
    mockSnapshot = { ...snapshot, revision: nextRevision };
    mockPreparation = { ...preparation, revision: nextRevision };
    fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'private-password');
    fireEvent.press(view.getByRole('button', { name: '驗證並連接 TronClass' }));
    await openAssignment(view);
    expect(view.getByLabelText('作業內容').props.value).toBe(
      key === studentKey ? '待恢復草稿' : '',
    );
    expect(!!view.queryByText('答案.pdf · 3 B')).toBe(key === studentKey);
    expect([...fileBytes.keys()].some((uri) => uri.endsWith('.draft'))).toBe(key === studentKey);
    expect(actions('submit')).toHaveLength(0);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(view.queryByDisplayValue('private-password')).toBeNull();
  },
);
it.each(['student-a', 'student-b'])(
  'dismisses stale unlink confirmation after a binding refresh: %s',
  async account => {
    const view = render(<TronClassWorkspaceScreen />);
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    expect(view.getByRole('button', { name: '確認解除連接並清除草稿' })).toBeTruthy();
    mockConnection = { ...connection, revision: nextRevision, account,
      studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
    fireEvent.press(view.getByRole('button', { name: '重新整理課程清單' }));
    if (account === 'student-b') {
      const consent = await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
      expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
      fireEvent.press(consent);
    }
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(0);
    // Only a newly initiated confirmation may unlink the observed revision.
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
    await waitFor(() => expect(actions('disconnect')).toHaveLength(1));
    expect(actions('disconnect')[0].expectedRevision).toBe(nextRevision);
  },
);

it.each(['route blur', 'app background'] as const)(
  'requires a fresh unlink confirmation after %s without issuing a write or refresh',
  async event => {
    let focused = true;
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => focused,
      addListener: jest.fn((name: string, listener: () => void) => {
        listeners[name] = listener;
        return jest.fn();
      }),
    } as unknown as React.ContextType<typeof NavigationContext>;
    const appState = jest.spyOn(AppState, 'addEventListener');
    const view = render(<NavigationContext.Provider value={navigation}>
      <TronClassWorkspaceScreen />
    </NavigationContext.Provider>);
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    const statusBefore = actions('status').length;
    const coursesBefore = actions('courses').length;
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    expect(view.getByRole('button', { name: '確認解除連接並清除草稿' })).toBeTruthy();
    if (event === 'route blur') {
      focused = false;
      act(() => listeners.blur());
      focused = true;
      act(() => listeners.focus());
    } else {
      const change = appState.mock.calls.find(([name]) => name === 'change')![1];
      act(() => change('background'));
      act(() => change('active'));
    }
    expect(view.queryByRole('button', { name: '確認解除連接並清除草稿' })).toBeNull();
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('status')).toHaveLength(statusBefore);
    expect(actions('courses')).toHaveLength(coursesBefore);
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
    await waitFor(() => expect(actions('disconnect')).toHaveLength(1));
    expect(actions('disconnect')[0].expectedRevision).toBe(revision);
  },
);

it('clears local content before an explicit unlink even when the unlink reply is lost', async () => {
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.changeText(view.getByLabelText('作業內容'), '不應保留');
  fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
  fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
  mockBffRequest.mockImplementationOnce(async () => {
    throw new NuniError(0, 'NETWORK_ERROR');
  });
  fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
  await view.findByText('目前無法連線，請確認網路後重試。 請讀取狀態，確認是否已解除。');
  expect(view.queryByDisplayValue('不應保留')).toBeNull();
  expect(view.queryByText('本頁草稿等待恢復')).toBeNull();
  expect(actions('disconnect')).toHaveLength(1);
});

it.each(['student-a', 'student-b'])(
  'requires account confirmation after an uncertain unlink reply: %s',
  async account => {
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    fireEvent.changeText(view.getByLabelText('作業內容'), '不應保留的草稿');
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    mockBffRequest.mockImplementationOnce(async () => {
      mockConnection = { ...connection, revision: nextRevision, account,
        studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
      throw new NuniError(0, 'NETWORK_ERROR');
    });
    fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
    await view.findByText('目前無法連線，請確認網路後重試。 請讀取狀態，確認是否已解除。');
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(view.queryByDisplayValue('不應保留的草稿')).toBeNull();
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(actions('disconnect')).toHaveLength(1);
    expect(actions('connect')).toHaveLength(0);
    for (const input of [...actions('courses'), ...actions('sync'), ...actions('prepare')])
      expect(input.revision).toBe(revision);
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('disconnect')).toHaveLength(1);
  },
);

it.each(['student-a', 'student-b'])(
  'refreshes unlink binding conflicts without replay or reading unconfirmed coursework: %s',
  async account => {
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    fireEvent.changeText(view.getByLabelText('作業內容'), '舊連線草稿');
    const readsBefore = actions('courses').length;
    const syncBefore = actions('sync').length;
    const statusBefore = actions('status').length;
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    mockBffRequest.mockImplementationOnce(async () => {
      mockConnection = { ...connection, revision: nextRevision, account,
        studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
      throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    });
    fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(statusBefore + 1);
    expect(actions('courses')).toHaveLength(readsBefore);
    expect(actions('sync')).toHaveLength(syncBefore);
    expect(actions('disconnect')).toHaveLength(1);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
    expect(view.queryByDisplayValue('舊連線草稿')).toBeNull();
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('disconnect')).toHaveLength(1);
  },
);

it.each(['student-a', 'student-b'])(
  'requires account confirmation when the same owner context changes during an unresolved unlink: %s',
  async account => {
    const view = render(<TronClassWorkspaceScreen />);
    await openAssignment(view);
    fireEvent.changeText(view.getByLabelText('作業內容'), '不可恢復的草稿');
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockBffRequest.mockImplementation((path, context, input) =>
      input.action === 'disconnect' ? pending : defaultRequest(path, context, input));
    fireEvent.press(view.getByRole('button', { name: '管理校方連線' }));
    fireEvent.press(view.getByRole('button', { name: '解除 TronClass 連接' }));
    fireEvent.press(view.getByRole('button', { name: '確認解除連接並清除草稿' }));
    await waitFor(() => expect(actions('disconnect')).toHaveLength(1));
    const readsBefore = actions('courses').length;
    const syncBefore = actions('sync').length;
    mockConnection = { ...connection, account, revision: nextRevision,
      studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
    mockAuth = { ...mockAuth, session: { platformAccountId: accountA, context: 'context-next' } };
    view.rerender(<TronClassWorkspaceScreen />);
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    await act(async () => finish(disconnected));
    expect(actions('courses')).toHaveLength(readsBefore);
    expect(actions('sync')).toHaveLength(syncBefore);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(1);
    expect(view.queryByDisplayValue('不可恢復的草稿')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(actions('disconnect')).toHaveLength(1);
  },
);

const material = {
  id: 30,
  courseId: 10,
  courseName: '程式設計',
  title: '第一週講義',
  type: 'document',
  href: 'https://tronclass.pu.edu.tw/course/10/content#/material/30',
  files: [
    {
      name: '講義.pdf',
      allowDownload: true,
      downloadHref: 'https://tronclass.pu.edu.tw/api/uploads/material-key/blob',
    },
  ],
};

it('downloads a permitted submission-history attachment through the private native capability and clears its share copy', async () => {
  mockPreparation = { ...preparation, history: submissionHistory };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '下載並分享作業附件：先前答案.pdf' }));
  await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
  expect(mockSubmissionDownload).toHaveBeenCalledWith({
    courseId: 10, homeworkId: 20, submissionId: '30', uploadId: 50, revision,
  }, 'context-a', expect.any(AbortSignal));
  const sharedUri = mockShare.mock.calls[0][0];
  await waitFor(() => expect(fileBytes.has(sharedUri)).toBe(false));
  expect(deleted).toContain(sharedUri);
  expect(view.getByText('目前清單狀態：尚未確認')).toBeTruthy();
  expect(actions('submit')).toHaveLength(0);
  expect(actions('reconcile')).toHaveLength(0);
  expect(mockDownload).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

it.each(['no-descriptor', 'no-capability'] as const)('keeps history attachment names readable without a %s download', async (condition) => {
  mockSubmissionDownloadEnabled = condition !== 'no-capability';
  mockPreparation = { ...preparation, history: condition === 'no-descriptor' ? {
    ...submissionHistory,
    entries: [{ ...submissionHistory.entries[0], attachments: [{ name: '先前答案.pdf', size: 3 }] }],
  } : submissionHistory };
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  expect(view.getByText('先前答案.pdf · 3 B')).toBeTruthy();
  expect(view.queryByRole('button', { name: '下載並分享作業附件：先前答案.pdf' })).toBeNull();
  expect(mockSubmissionDownload).not.toHaveBeenCalled();
});

it('keeps a denied history download out of the native share sheet without altering the pending operation', async () => {
  mockPreparation = { ...preparation, history: submissionHistory };
  mockSubmissionDownload.mockRejectedValueOnce(new NuniError(403, 'TRONCLASS_SUBMISSION_ATTACHMENT_DENIED'));
  await saveNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20, operationId);
  const view = render(<TronClassWorkspaceScreen />);
  await selectAssignment(view);
  const download = await view.findByRole('button', { name: '下載並分享作業附件：先前答案.pdf' });
  await waitFor(() => expect(download).not.toBeDisabled());
  fireEvent.press(download);
  await view.findByText('校方尚未允許下載這份作業附件，請重新讀取作業紀錄。');
  expect(mockShare).not.toHaveBeenCalled();
  expect(await readNativeTronClassPending(`platform:${accountA}`, studentKey, 10, 20)).toBe(operationId);
  expect(actions('submit')).toHaveLength(0);
  expect(actions('reconcile')).toHaveLength(1);
  expect(view.getByText('前次送出結果待確認')).toBeTruthy();
});

it.each(['owner-change', 'unmount'] as const)('cancels a history download on %s and drops late bytes before sharing', async (change) => {
  mockPreparation = { ...preparation, history: submissionHistory };
  let finish: (value: unknown) => void = () => undefined;
  mockSubmissionDownload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '下載並分享作業附件：先前答案.pdf' }));
  await waitFor(() => expect(mockSubmissionDownload).toHaveBeenCalledTimes(1));
  const signal = mockSubmissionDownload.mock.calls[0][2] as AbortSignal;
  if (change === 'owner-change') {
    mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
    mockConnection = { ...disconnected };
    view.rerender(<TronClassWorkspaceScreen />);
    await view.findByLabelText('TronClass 帳號');
  } else view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ bytes: new Uint8Array([4, 5, 6]), filename: '先前答案.pdf', contentType: 'application/pdf' }));
  expect(mockShare).not.toHaveBeenCalled();
  expect([...fileBytes.keys()].some((uri) => uri.includes('nuni-tronclass-'))).toBe(false);
  expect(actions('submit')).toHaveLength(0);
});

it('does not share a history attachment when the school binding expires before sharing becomes available', async () => {
  mockPreparation = { ...preparation, history: submissionHistory };
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let available: (value: boolean) => void = () => undefined;
  mockSharingAvailable.mockImplementationOnce(() => new Promise((resolve) => { available = resolve; }));
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '下載並分享作業附件：先前答案.pdf' }));
  await waitFor(() => expect(mockSharingAvailable).toHaveBeenCalledTimes(1));
  jest.mocked(Date.now).mockReturnValue(Date.parse('2026-11-18T10:00:02.000Z'));
  await act(async () => available(true));
  await view.findByText('TronClass 登入已到期，請重新連接。');
  expect(mockShare).not.toHaveBeenCalled();
  expect([...fileBytes.keys()].some((uri) => uri.includes('nuni-tronclass-'))).toBe(false);
});

it('reads a text-only material in the app and opens its scoped school source only when requested', async () => {
  mockBffRequest.mockImplementation((path, context, input) =>
    input.action === 'sync' && input.courseId === 10
      ? Promise.resolve({ ...snapshot, materials: [{ ...material, content: '請先閱讀第三章', files: [] }] })
      : defaultRequest(path, context, input),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  expect(await view.findByText('請先閱讀第三章')).toBeTruthy();
  expect(mockDownload).not.toHaveBeenCalled();
  expect(view.queryByTestId('tronclass-school-webview')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '查看教材原頁：第一週講義' }));
  expect(view.getByTestId('tronclass-school-webview').props.source).toEqual({ uri: material.href });
  fireEvent.press(view.getByRole('button', { name: '返回課務' }));
  fireEvent.press(view.getByRole('button', { name: '離開校方頁面' }));
  await waitFor(() => expect(actions('sync')).toHaveLength(2));
  expect(view.getByRole('button', { name: '教材' }).props.accessibilityState.selected).toBe(true);
  expect(await view.findByText('請先閱讀第三章')).toBeTruthy();
  expect(mockDownload).not.toHaveBeenCalled();
  expect(actions('submit')).toHaveLength(0);
});

it('previews permitted text material entirely in the app without a school page or share sheet', async () => {
  mockSnapshot = { ...snapshot, materials: [{ ...material, files: [{ ...material.files[0], name: '筆記.txt' }] }] };
  mockDownload.mockResolvedValueOnce({
    bytes: new Uint8Array([110, 117, 110, 105, 32, 110, 111, 116, 101, 115]),
    filename: '筆記.txt', contentType: 'text/plain',
  });
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '站內預覽：筆記.txt' }));
  expect(await view.findByText('nuni notes')).toBeTruthy();
  expect(mockDownload).toHaveBeenCalledWith({ courseId: 10, activityId: 30, uploadKey: 'material-key', revision }, 'context-a');
  expect(mockShare).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '關閉教材預覽' }));
  expect(view.queryByText('nuni notes')).toBeNull();
});

it('drops a late private preview when the nuni owner changes', async () => {
  mockSnapshot = { ...snapshot, materials: [{ ...material, files: [{ ...material.files[0], name: '筆記.txt' }] }] };
  let finish!: (value: unknown) => void;
  mockDownload.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '站內預覽：筆記.txt' }));
  await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
  mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
  mockConnection = { ...disconnected };
  view.rerender(<TronClassWorkspaceScreen />);
  await act(async () => finish({ bytes: new Uint8Array([115, 101, 99, 114, 101, 116]), filename: '筆記.txt', contentType: 'text/plain' }));
  expect(view.queryByText('secret')).toBeNull();
  expect(mockShare).not.toHaveBeenCalled();
});

it('requests the selected course explicitly and downloads its authorized material through the native BFF', async () => {
  mockBffRequest.mockImplementation((path, context, input) =>
    input.action === 'sync' && input.courseId === 10
      ? Promise.resolve({ ...snapshot, materials: [material] })
      : defaultRequest(path, context, input),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '下載並分享：講義.pdf' }));
  await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
  expect(actions('sync')).toEqual([{ action: 'sync', revision, courseId: 10, courseContextVersion: 1 }]);
  expect(mockDownload).toHaveBeenCalledWith(
    { courseId: 10, activityId: 30, uploadKey: 'material-key', revision },
    'context-a',
  );
  const sharedUri = mockShare.mock.calls[0][0];
  await waitFor(() => expect(fileBytes.has(sharedUri)).toBe(false));
  expect(deleted).toContain(sharedUri);
});
it.each(['student-a', 'student-b'])(
  'refreshes material download binding conflicts without replay or sharing: %s',
  async account => {
    mockSnapshot = { ...snapshot, materials: [material] };
    mockDownload.mockImplementationOnce(async () => {
      mockConnection = { ...connection, revision: nextRevision, account,
        studentKey: account === 'student-a' ? studentKey : 'f'.repeat(64) };
      throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    });
    const view = render(<TronClassWorkspaceScreen />);
    await chooseCourse(view);
    fireEvent.press(await view.findByRole('button', { name: '教材' }));
    fireEvent.press(await view.findByRole('button', { name: '下載並分享：講義.pdf' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(2);
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockShare).not.toHaveBeenCalled();
    expect(view.queryByRole('button', { name: '下載並分享：講義.pdf' })).toBeNull();
    for (const input of [...actions('courses'), ...actions('sync')])
      expect(input.revision).toBe(revision);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
    fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
    await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    expect(actions('courses').at(-1)?.revision).toBe(nextRevision);
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockShare).not.toHaveBeenCalled();
  },
);

it('does not expose a revoked material download even when its source URL is present', async () => {
  mockBffRequest.mockImplementation((path, context, input) =>
    input.action === 'sync' && input.courseId === 10
      ? Promise.resolve({
          ...snapshot,
          materials: [{ ...material, files: [{ ...material.files[0], allowDownload: false }] }],
        })
      : defaultRequest(path, context, input),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  await view.findByText('講義.pdf（校方未開放下載）');
  expect(view.queryByRole('button', { name: '下載並分享：講義.pdf' })).toBeNull();
  expect(mockDownload).not.toHaveBeenCalled();
});
it('keeps the latest selected course when an earlier course read finishes later', async () => {
  const courses = [...snapshot.courses, { ...snapshot.courses[0], id: 11, name: '資料庫' }];
  mockSnapshot = { ...snapshot, courses };
  let resolveFirst: (value: unknown) => void = () => undefined;
  let firstSignal: AbortSignal | undefined;
  mockBffRequest.mockImplementation((path, context, input, _token, _authorization, signal) => {
    if (input.action === 'sync' && input.courseId === 10) {
      firstSignal = signal;
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    }
    if (input.action === 'sync' && input.courseId === 11)
      return Promise.resolve({
        ...snapshot,
        courses,
        homework: [{ ...homework, courseId: 11, courseName: '資料庫', title: '資料庫作業' }],
        otherActivities: [{ id: 31, courseId: 11, title: '資料庫問卷', type: 'survey',
          href: 'https://tronclass.pu.edu.tw/course/11/content' }],
      });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  await chooseCourse(view, '資料庫 · 115-1 · CS101');
  expect(firstSignal?.aborted).toBe(true);
  await view.findByRole('button', { name: '資料庫作業' });
  await act(async () => {
    resolveFirst({ ...snapshot, courses, otherActivities: [{ id: 31, courseId: 10, title: '上一門課點名', type: 'attendance',
      href: 'https://tronclass.pu.edu.tw/course/10/content' }] });
  });
  expect(view.getByRole('button', { name: '資料庫作業' })).toBeTruthy();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '成績與其他活動' }));
  expect(await view.findByRole('button', { name: '資料庫問卷' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '上一門課點名' })).toBeNull();
});
it('retries a partial course read with the same explicit course ID', async () => {
  let failed = false;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'sync' && input.courseId === 10) {
      if (!failed) {
        failed = true;
        return Promise.reject(new NuniError(0, 'NETWORK_ERROR'));
      }
      return Promise.resolve({ ...snapshot, materials: [material] });
    }
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '重試讀取課務' }));
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  await view.findByRole('button', { name: '下載並分享：講義.pdf' });
  expect(actions('sync').map((input) => input.courseId)).toEqual([10, 10]);
  expect(view.queryByText('部分資料尚未讀取完成')).toBeNull();
});
it('discards a delayed download when the owner changes before any native share is opened', async () => {
  mockSnapshot = { ...snapshot, materials: [material] };
  let resolveDownload: (value: unknown) => void = () => undefined;
  mockDownload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveDownload = resolve;
      }),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '下載並分享：講義.pdf' }));
  mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
  mockConnection = { ...disconnected };
  view.rerender(<TronClassWorkspaceScreen />);
  await act(async () => {
    resolveDownload({
      bytes: new Uint8Array([5]),
      filename: '講義.pdf',
      contentType: 'application/pdf',
    });
  });
  expect(mockShare).not.toHaveBeenCalled();
});
it('does not share downloaded bytes after the school session expires while the native sharing capability is pending', async () => {
  mockSnapshot = { ...snapshot, materials: [material] };
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let available: (value: boolean) => void = () => undefined;
  mockSharingAvailable.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        available = resolve;
      }),
  );
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '下載並分享：講義.pdf' }));
  await waitFor(() => expect(mockSharingAvailable).toHaveBeenCalledTimes(1));
  jest.mocked(Date.now).mockReturnValue(Date.parse('2026-11-18T10:00:02.000Z'));
  await act(async () => {
    available(true);
  });
  expect(mockShare).not.toHaveBeenCalled();
  await view.findByText('TronClass 登入已到期，請重新連接。');
  expect([...fileBytes.keys()].some((uri) => uri.includes('nuni-tronclass-'))).toBe(false);
});
it.each([false, true])('rechecks binding when native material sharing returns (expired: %s)', async expired => {
  mockSnapshot = { ...snapshot, materials: [material] };
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let finishShare!: () => void;
  mockShare.mockImplementationOnce(() => new Promise<void>((resolve) => { finishShare = resolve; }));
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  fireEvent.press(await view.findByRole('button', { name: '下載並分享：講義.pdf' }));
  await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
  const requestsBefore = mockBffRequest.mock.calls.length;
  jest.mocked(Date.now).mockReturnValue(Date.parse(
    expired ? '2026-11-18T10:00:01.000Z' : '2026-11-18T10:00:00.000Z',
  ));
  await act(async () => { finishShare(); });
  if (expired) {
    await view.findByText('連接狀態待確認');
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByRole('button', { name: '下載並分享：講義.pdf' })).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    await view.findByRole('button', { name: '下載並分享：講義.pdf' });
    expect(view.getByText('已連接 同學 A')).toBeTruthy();
  }
  expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
  expect(mockDownload).toHaveBeenCalledTimes(1);
  expect(mockShare).toHaveBeenCalledTimes(1);
  expect([...fileBytes.keys()].some((uri) => uri.includes('nuni-tronclass-'))).toBe(false);
});
it('refuses an already expired binding before dispatching a material download', async () => {
  mockSnapshot = { ...snapshot, materials: [material] };
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '教材' }));
  const download = await view.findByRole('button', { name: '下載並分享：講義.pdf' });
  jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!));
  fireEvent.press(download);
  await view.findByText('TronClass 登入已到期，請重新連接。');
  expect(mockDownload).not.toHaveBeenCalled();
});
it('purges abandoned attachment copies when a verified owner merely opens the workspace', async () => {
  directories.add('file:///cache/nuni-tronclass-abandoned');
  fileBytes.set('file:///cache/nuni-tronclass-abandoned/old.draft', new Uint8Array([1]));
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('sync')).toHaveLength(0);
  expect(fileBytes.has('file:///cache/nuni-tronclass-abandoned/old.draft')).toBe(false);
  expect(mockDocument).not.toHaveBeenCalled();
  expect(mockDownload).not.toHaveBeenCalled();
});
it('removes picked cache copies on removal and never leaves a late picker result after an owner switch', async () => {
  const asset = {
    name: '答案.pdf',
    uri: 'file:///cache/picked-answer.pdf',
    size: 3,
    mimeType: 'application/pdf',
  };
  mockDocument.mockResolvedValueOnce({ canceled: false, assets: [asset] });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('答案.pdf · 3 B');
  expect(fileBytes.has(asset.uri)).toBe(false);
  expect([...fileBytes.keys()].some((uri) => uri.endsWith('.draft'))).toBe(true);
  fireEvent.press(view.getByRole('button', { name: '移除 答案.pdf' }));
  expect([...fileBytes.keys()].some((uri) => uri.endsWith('.draft'))).toBe(false);
  let resolvePicker: (value: unknown) => void = () => undefined;
  mockDocument.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePicker = resolve;
      }),
  );
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  mockAuth = { ...mockAuth, session: { platformAccountId: accountB, context: 'context-b' } };
  mockConnection = { ...disconnected };
  view.rerender(<TronClassWorkspaceScreen />);
  fileBytes.set(asset.uri, new Uint8Array([1, 2, 3]));
  await act(async () => {
    resolvePicker({ canceled: false, assets: [asset] });
  });
  expect(fileBytes.has(asset.uri)).toBe(false);
});

it('keeps text and attachment copies when returning to the list and revalidates before restoring them', async () => {
  mockPreparation = { ...preparation, canSubmit: true, blockedReason: null };
  mockDocument.mockResolvedValue({ canceled: false, assets: [{ name: '保留的作業.pdf',
    uri: 'file:///cache/picked-answer.pdf', size: 3, mimeType: 'application/pdf' }] });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('保留的作業.pdf · 3 B');
  await previewDraft(view, '稍後繼續的文字');
  fireEvent(view.getByLabelText('我已確認要把這份作業送至校方'), 'valueChange', true);
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  expect(view.queryByText('稍後繼續的文字')).toBeNull();
  expect([...fileBytes.keys()].filter((uri) => uri.endsWith('.draft'))).toHaveLength(1);
  let resolvePrepare!: (value: unknown) => void;
  const pendingPrepare = new Promise((resolve) => { resolvePrepare = resolve; });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'prepare'
    ? pendingPrepare : defaultRequest(path, context, input));
  fireEvent.press(view.getByRole('button', { name: '恢復本頁作業草稿' }));
  expect(view.queryByDisplayValue('稍後繼續的文字')).toBeNull();
  expect(view.queryByText('保留的作業.pdf · 3 B')).toBeNull();
  await act(async () => resolvePrepare(mockPreparation));
  await view.findByDisplayValue('稍後繼續的文字');
  expect(view.getByText('保留的作業.pdf · 3 B')).toBeTruthy();
  mockBffRequest.mockImplementation(defaultRequest);
  fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
  await view.findByText('確認這次作業內容');
  expect(view.getByLabelText('我已確認要把這份作業送至校方').props.value).toBe(false);
  expect(actions('submit')).toHaveLength(0);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

it('preserves another assignment draft and its files when the current draft is discarded', async () => {
  const second = { ...homework, id: 21, title: '第二份作業' };
  mockSnapshot = { ...snapshot, homework: [homework, second] };
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'prepare'
    ? Promise.resolve({ ...mockPreparation, homeworkId: input.homeworkId, title: input.homeworkId === second.id ? second.title : homework.title })
    : defaultRequest(path, context, input));
  mockDocument.mockResolvedValue({ canceled: false, assets: [{ name: '第一份的附件.pdf',
    uri: 'file:///cache/picked-answer.pdf', size: 3, mimeType: 'application/pdf' }] });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.changeText(view.getByLabelText('作業內容'), '第一份文字');
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('第一份的附件.pdf · 3 B');
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  fireEvent.press(view.getByRole('button', { name: second.title }));
  await waitFor(() => expect(view.getByRole('button', { name: '預覽並重新核對' })).not.toBeDisabled());
  fireEvent.changeText(view.getByLabelText('作業內容'), '第二份文字');
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  expect(view.getByRole('button', { name: '繼續編輯 期中作業' })).toBeTruthy();
  expect(view.getByRole('button', { name: '繼續編輯 第二份作業' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '丟棄 第二份作業 的草稿' }));
  expect([...fileBytes.keys()].filter((uri) => uri.endsWith('.draft'))).toHaveLength(1);
  fireEvent.press(view.getByRole('button', { name: '恢復本頁作業草稿' }));
  await view.findByDisplayValue('第一份文字');
  expect(view.getByText('第一份的附件.pdf · 3 B')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '丟棄本頁草稿' }));
  expect([...fileBytes.keys()].filter((uri) => uri.endsWith('.draft'))).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  expect(view.queryByRole('button', { name: '恢復本頁作業草稿' })).toBeNull();
});

it('allows a single-course read from the directory before the full coursework request finishes', async () => {
  let resolveFull!: (value: unknown) => void;
  const pendingFull = new Promise((resolve) => { resolveFull = resolve; });
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'sync' && input.courseId === undefined) return pendingFull;
    if (input.action === 'sync' && input.courseId === 10) return Promise.resolve({ ...snapshot,
      homework: [{ ...homework, title: '單課先讀到的作業' }] });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await chooseCourse(view);
  await view.findByRole('button', { name: '單課先讀到的作業' });
  await act(async () => resolveFull({ ...snapshot, homework: [{ ...homework, title: '晚到的全量結果' }] }));
  expect(view.queryByRole('button', { name: '晚到的全量結果' })).toBeNull();
  expect(actions('sync').map((value) => value.courseId)).toEqual([undefined, 10]);
});

it('keeps the course picker after the first full sync fails without reporting an empty assignment list', async () => {
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'sync' && input.courseId === undefined
    ? Promise.reject(new NuniError(504, 'TRONCLASS_TIMEOUT')) : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: '重試讀取課務' });
  expect(view.queryByText('目前沒有符合條件的作業。')).toBeNull();
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  expect(actions('sync').map((value) => value.courseId)).toEqual([undefined, 10]);
});

it('refreshes changed course choices from a newer sync without letting a late initial index restore removed courses', async () => {
  const initialSnapshot = { ...snapshot, courses: [snapshot.courses[0], { ...snapshot.courses[0], id: 11, name: '即將移除的課程' }] };
  mockSnapshot = initialSnapshot;
  let resolveIndex!: (value: unknown) => void;
  const oldIndex = new Promise((resolve) => { resolveIndex = resolve; });
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'courses'
    ? oldIndex : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: homework.title });
  returnToCourses(view);
  await view.findByRole('button', { name: '即將移除的課程 · 115-1 · CS101' });
  mockSnapshot = { ...snapshot, courses: [snapshot.courses[0], { ...snapshot.courses[0], id: 12, name: '新增課程' }] };
  await chooseCourse(view);
  await view.findByRole('button', { name: homework.title });
  returnToCourses(view);
  await view.findByRole('button', { name: '新增課程 · 115-1 · CS101' });
  expect(view.queryByRole('button', { name: '即將移除的課程 · 115-1 · CS101' })).toBeNull();
  await act(async () => resolveIndex({ kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt,
    courses: initialSnapshot.courses.map((course) => ({ ...course, href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false }));
  expect(view.getByRole('button', { name: '新增課程 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '即將移除的課程 · 115-1 · CS101' })).toBeNull();
});

it.each([false, true])('keeps newer coursework when a later-started directory returns older data (prior snapshot: %s)', async (hasPriorSnapshot) => {
  const directories: { resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = [];
  const coursework: ((value: unknown) => void)[] = [];
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses') return new Promise((resolve, reject) => { directories.push({ resolve, reject }); });
    if (input.action === 'sync') return new Promise((resolve) => { coursework.push(resolve); });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await act(async () => directories[0].reject(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED')));
  fireEvent.press(await view.findByRole('button', { name: '重新讀取課程清單' }));
  await waitFor(() => expect(directories).toHaveLength(2));

  if (hasPriorSnapshot) {
    await act(async () => coursework[0]({ ...snapshot, fetchedAt: '2026-11-18T10:00:00.000Z' }));
    await view.findByRole('button', { name: homework.title });
    await act(async () => directories[1].reject(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED')));
    fireEvent.press(view.getByRole('button', { name: '重新讀取跨課程作業' }));
    await waitFor(() => expect(coursework).toHaveLength(2));
    fireEvent.press(await view.findByRole('button', { name: '重新讀取課程清單' }));
    await waitFor(() => expect(directories).toHaveLength(3));
  }

  // The sync started first, but finishes while the newer directory request is
  // still pending. Request ordering alone cannot reject that directory.
  const freshCoursework = {
    ...snapshot,
    fetchedAt: '2026-11-18T10:02:00.000Z',
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 12, name: '最新修課課程' }],
    homework: [{ ...homework, title: '最新課務的作業' }],
  };
  await act(async () => coursework.at(-1)!(freshCoursework));
  fireEvent.press(await view.findByRole('button', { name: '最新課務的作業' }));
  await view.findByLabelText('作業內容');
  fireEvent.changeText(view.getByLabelText('作業內容'), '保留最新課務的草稿');
  await act(async () => directories.at(-1)!.resolve({
    kind: 'course-index', revision, fetchedAt: '2026-11-18T10:01:00.000Z',
    courses: snapshot.courses.map(course => ({ ...course, courseRole: 'teacher',
      href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false,
  }));

  expect(view.getByLabelText('作業內容').props.value).toBe('保留最新課務的草稿');
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  expect(view.getByRole('button', { name: '最新課務的作業' })).toBeTruthy();
  returnToCourses(view);
  expect(view.getByRole('button', { name: '最新修課課程 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByText(/授課教師/)).toBeNull();
});

it.each(['teacher', 'unknown'] as const)('retires the student editor when a newer complete directory changes the course role to %s', async courseRole => {
  let rejectInitialIndex!: (error: unknown) => void;
  let finishIndex!: (value: unknown) => void;
  let finishSync!: (value: unknown) => void;
  let indexReads = 0;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses') {
      if (++indexReads === 1) return new Promise((_resolve, reject) => { rejectInitialIndex = reject; });
      return new Promise(resolve => { finishIndex = resolve; });
    }
    if (input.action === 'sync') return new Promise(resolve => { finishSync = resolve; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await act(async () => rejectInitialIndex(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED')));
  fireEvent.press(await view.findByRole('button', { name: '重新讀取課程清單' }));
  await waitFor(() => expect(indexReads).toBe(2));
  await act(async () => finishSync({ ...snapshot, fetchedAt: '2026-11-18T10:00:00.000Z' }));
  fireEvent.press(await view.findByRole('button', { name: homework.title }));
  await view.findByLabelText('作業內容');
  fireEvent.changeText(view.getByLabelText('作業內容'), '角色更新前的草稿');

  await act(async () => finishIndex({
    kind: 'course-index', revision, fetchedAt: '2026-11-18T10:01:00.000Z',
    courses: snapshot.courses.map(course => ({ ...course, courseRole,
      href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false,
  }));

  expect(view.queryByLabelText('作業內容')).toBeNull();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  expect(view.getByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeTruthy();
  expect(view.getByText(courseRole === 'teacher' ? /授課教師/ : /課程身分待確認/)).toBeTruthy();
  expect(view.getByText('本頁草稿等待恢復')).toBeTruthy();
  expect(actions('prepare')).toHaveLength(1);
});

it('keeps the newer directory after returning from coursework before an older directory reply', async () => {
  let rejectInitialIndex!: (error: unknown) => void;
  let finishIndex!: (value: unknown) => void;
  let finishSync!: (value: unknown) => void;
  let indexReads = 0;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses') {
      if (++indexReads === 1) return new Promise((_resolve, reject) => { rejectInitialIndex = reject; });
      return new Promise(resolve => { finishIndex = resolve; });
    }
    if (input.action === 'sync') return new Promise(resolve => { finishSync = resolve; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await act(async () => rejectInitialIndex(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED')));
  fireEvent.press(await view.findByRole('button', { name: '重新讀取課程清單' }));
  await waitFor(() => expect(indexReads).toBe(2));
  await act(async () => finishSync({
    ...snapshot, fetchedAt: '2026-11-18T10:02:00.000Z',
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 12, name: '最新修課課程',
      href: 'https://tronclass.pu.edu.tw/course/12/content' }],
  }));
  await view.findByRole('button', { name: homework.title });
  returnToCourses(view);
  expect(view.getByRole('button', { name: '最新修課課程 · 115-1 · CS101' })).toBeTruthy();

  await act(async () => finishIndex({
    kind: 'course-index', revision, fetchedAt: '2026-11-18T10:01:00.000Z',
    courses: snapshot.courses.map(course => ({ ...course, courseRole: 'teacher',
      href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false,
  }));

  expect(view.getByRole('button', { name: '最新修課課程 · 115-1 · CS101' })).toBeTruthy();
  expect(view.queryByText(/授課教師/)).toBeNull();
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
});

it('rejects a file selection in a second draft without deleting the first draft attachment', async () => {
  const second = { ...homework, id: 21, title: '第二份作業' };
  mockSnapshot = { ...snapshot, homework: [homework, second] };
  mockPreparation = { ...preparation, allowedContentTypes: ['application/pdf'] };
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'prepare'
    ? Promise.resolve({ ...mockPreparation, homeworkId: input.homeworkId, title: input.homeworkId === second.id ? second.title : homework.title })
    : defaultRequest(path, context, input));
  mockDocument.mockResolvedValueOnce({ canceled: false, assets: [{ name: '不能丟失的附件.pdf',
    uri: 'file:///cache/picked-answer.pdf', size: 3, mimeType: 'application/pdf' }] });
  const view = render(<TronClassWorkspaceScreen />);
  await openAssignment(view);
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('不能丟失的附件.pdf · 3 B');
  const firstCopy = [...fileBytes.keys()].find((uri) => uri.endsWith('.draft'))!;
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  fireEvent.press(view.getByRole('button', { name: second.title }));
  await waitFor(() => expect(view.getByRole('button', { name: '預覽並重新核對' })).not.toBeDisabled());
  fileBytes.set('file:///cache/not-accepted.txt', new Uint8Array([4, 5]));
  mockDocument.mockResolvedValueOnce({ canceled: false, assets: [{ name: '不支援.txt',
    uri: 'file:///cache/not-accepted.txt', size: 2, mimeType: 'text/plain' }] });
  fireEvent.press(view.getByRole('button', { name: '選擇作業附件' }));
  await view.findByText('其中有目前無法在 nuni 繳交的附件格式，請重新選檔或至 TronClass 處理。');
  expect(fileBytes.has(firstCopy)).toBe(true);
  expect([...fileBytes.keys()].filter((uri) => uri.endsWith('.draft'))).toEqual([firstCopy]);
  fireEvent.press(view.getByRole('button', { name: '返回作業清單' }));
  fireEvent.press(view.getByRole('button', { name: '恢復本頁作業草稿' }));
  await view.findByText('不能丟失的附件.pdf · 3 B');
  fireEvent.press(view.getByRole('button', { name: '預覽並重新核對' }));
  await view.findByText('作業草稿預覽');
  expect(mockUpload).not.toHaveBeenCalled();
});

it.each([
  'initial courses', 'retry courses', 'initial sync', 'retry sync', 'course sync',
  'prepare', 'session refresh after lost', 'new context after lost', 'new context before detection',
])('clears the workspace and refreshes only read conflicts during %s', async (stage) => {
  const replacementRevision = 'b'.repeat(32);
  let refreshStarted = false;
  const schoolReads = jest.fn();
  function rebind() {
    mockConnection = { ...connection, revision: replacementRevision, account: 'student-b' };
    mockPreparation = { ...preparation, revision: replacementRevision };
    mockSnapshot = { ...snapshot, revision: replacementRevision,
      homework: [{ ...homework, title: '新帳號的私人作業' }] };
  }
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses' || input.action === 'sync' || input.action === 'prepare') {
      if ((stage === 'initial courses' && input.action === 'courses') ||
          ((stage === 'initial sync' || (stage === 'retry sync' && refreshStarted)) && input.action === 'sync' &&
            mockConnection.revision === revision)) rebind();
      if (input.revision !== mockConnection.revision) return Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      schoolReads(input.revision);
      if (stage === 'retry courses' && mockConnection.revision === revision)
        return Promise.reject(new NuniError(504, 'TRONCLASS_TIMEOUT'));
    }
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  if (!['initial courses', 'retry courses'].includes(stage)) await loadOverview(view);
  if (stage === 'retry courses') {
    const retry = await view.findByRole('button', { name: '重新讀取課程清單' });
    rebind();
    fireEvent.press(retry);
  } else if (stage === 'retry sync' || stage === 'course sync') {
    await view.findByRole('button', { name: homework.title });
    if (stage === 'retry sync') refreshStarted = true;
    else rebind();
    if (stage === 'course sync') await chooseCourse(view);
    else await loadOverview(view);
  }

  if (stage === 'prepare') {
    await view.findByRole('button', { name: homework.title });
    rebind();
    fireEvent.press(view.getByRole('button', { name: homework.title }));
  }
  const remounts = stage.includes('context') || stage.includes('session refresh');
  if (remounts) {
    await view.findByRole('button', { name: homework.title });
    rebind();
    if (stage !== 'new context before detection') {
      await chooseCourse(view);
      await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    }
    mockAuth = { ...mockAuth, loading: true };
    view.rerender(<TronClassWorkspaceScreen />);
    mockAuth = { ...mockAuth, loading: false, session: {
      platformAccountId: accountA, context: stage.includes('context') ? 'context-new' : 'context-a',
    } };
    view.rerender(<TronClassWorkspaceScreen />);
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  } else if (stage === 'prepare') {
    await view.findByText('TronClass 連接已變更，請重新讀取狀態。');
  } else {
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  }
  expect(view.queryByRole('button', { name: homework.title })).toBeNull();
  expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
  expect(view.queryByRole('button', { name: '新帳號的私人作業' })).toBeNull();
  // Read conflicts refresh status only; preparation stays manual.
  const expectedStatusReads = stage === 'prepare' ? 1 :
    remounts && stage !== 'new context before detection' ? 3 : 2;
  expect(actions('status')).toHaveLength(expectedStatusReads);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  for (const input of [...actions('courses'), ...actions('sync')]) expect(input.revision).toBe(revision);
  if (stage === 'course sync') expect(actions('sync').at(-1)?.courseId).toBe(10);
  expect(schoolReads).not.toHaveBeenCalledWith(replacementRevision);

  for (const input of actions('prepare')) expect(input.revision).toBe(revision);
  if (stage === 'prepare') {
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
    expect(actions('status')).toHaveLength(2);
  }
  expect(view.getByText(/帳號：student-b/)).toBeTruthy();
  expect(view.queryByRole('button', { name: '新帳號的私人作業' })).toBeNull();
  for (const input of [...actions('courses'), ...actions('sync')]) expect(input.revision).toBe(revision);
  expect(schoolReads).not.toHaveBeenCalledWith(replacementRevision);
  fireEvent.press(view.getByRole('button', { name: '繼續讀取目前帳號的課程' }));
  await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
  expect(actions('sync').some(input => input.revision === replacementRevision)).toBe(false);
  await loadOverview(view);
  await view.findByRole('button', { name: '新帳號的私人作業' });
  expect(actions('courses').at(-1)?.revision).toBe(replacementRevision);
  expect(actions('sync').at(-1)?.revision).toBe(replacementRevision);
});

it.each([false, true])('checks binding expiration on foreground without replaying login (expired: %s)', async expired => {
  const appState = jest.spyOn(AppState, 'addEventListener');
  const view = render(<TronClassWorkspaceScreen />);
  await loadOverview(view);
  await view.findByRole('button', { name: homework.title });
  const change = appState.mock.calls.find(([event]) => event === 'change')![1];
  act(() => change('background'));
  jest.mocked(Date.now).mockReturnValue(Date.parse(
    expired ? '2026-11-19T10:00:00.000Z' : '2026-11-19T09:59:59.000Z',
  ));
  act(() => change('active'));
  if (expired) {
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
  }
  expect(actions('status')).toHaveLength(1);
  expect(actions('sync')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
  if (expired) {
    mockConnection = { ...disconnected };
    fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
    await view.findByLabelText('TronClass 帳號');
    expect(actions('status')).toHaveLength(2);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('sync')).toHaveLength(1);
  }
});

it.each(['route focus', 'clock tick'] as const)(
  'retires expired private coursework on %s without replaying requests',
  async event => {
    let focused = true;
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => focused,
      addListener: jest.fn((name: string, listener: () => void) => {
        listeners[name] = listener;
        return jest.fn();
      }),
    } as unknown as React.ContextType<typeof NavigationContext>;
    const clock = jest.spyOn(global, 'setInterval');
    const view = render(<NavigationContext.Provider value={navigation}>
      <TronClassWorkspaceScreen />
    </NavigationContext.Provider>);
    await loadOverview(view);
    await view.findByRole('button', { name: homework.title });
    const tick = clock.mock.calls.find(([, delay]) => delay === 60_000)?.[0];
    if (typeof tick !== 'function') throw new Error('workspace expiry clock was not registered');
    const runCheck = () => {
      if (event === 'route focus') {
        focused = false;
        act(() => listeners.blur());
        focused = true;
        act(() => listeners.focus());
      } else {
        act(() => { tick(); });
      }
    };
    const requestsBefore = mockBffRequest.mock.calls.length;
    jest.mocked(Date.now).mockReturnValue(Date.parse(connection.expiresAt!) - 1);
    runCheck();
    expect(view.getByRole('button', { name: homework.title })).toBeTruthy();
    jest.mocked(Date.now).mockReturnValue(Date.parse(connection.expiresAt!));
    runCheck();
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByLabelText('TronClass 密碼')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
    runCheck();
    expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
    view.unmount();
  },
);

it.each([
  ['courses', false], ['courses', true], ['sync', false], ['sync', true],
] as const)('checks expiry when a delayed %s reply arrives (expired: %s)', async (action, expired) => {
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let finish!: (value: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === action) return new Promise((resolve) => { finish = resolve; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  if (action === 'sync') await loadOverview(view);
  await waitFor(() => expect(actions(action)).toHaveLength(1));
  expect(typeof finish).toBe('function');
  const requestsBefore = mockBffRequest.mock.calls.length;
  jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!) - (expired ? 0 : 1));
  await act(async () => { finish(await defaultRequest('', '', { action })); });
  const privateButton = action === 'courses' ? '程式設計 · 115-1 · CS101' : homework.title;
  if (expired) {
    await view.findByText('連接狀態待確認');
    expect(view.queryByRole('button', { name: privateButton })).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    await view.findByRole('button', { name: privateButton });
    expect(view.getByText('已連接 同學 A')).toBeTruthy();
  }
  expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it.each([
  ['courses', false], ['courses', true], ['sync', false], ['sync', true],
] as const)('checks expiry when a delayed %s network error arrives (expired: %s)', async (action, expired) => {
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let rejectRead!: (error: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === action) return new Promise((_resolve, reject) => { rejectRead = reject; });
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  if (action === 'sync') await loadOverview(view);
  await waitFor(() => expect(actions(action)).toHaveLength(1));
  expect(typeof rejectRead).toBe('function');
  const requestsBefore = mockBffRequest.mock.calls.length;
  jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!) - (expired ? 0 : 1));
  await act(async () => { rejectRead(new NuniError(0, 'NETWORK_ERROR')); });
  if (expired) {
    await view.findByText('連接狀態待確認');
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    await view.findByText('目前無法連線，請確認網路後重試。');
    expect(view.getByText('已連接 同學 A')).toBeTruthy();
  }
  expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it.each([false, true])('checks expiry when a delayed exam reply arrives (expired: %s)', async expired => {
  mockConnection = { ...connection, expiresAt: '2026-11-18T10:00:01.000Z' };
  let finish!: (value: unknown) => void;
  mockBffRequest.mockImplementation((path, context, input) => input.action === 'exams'
    ? new Promise((resolve) => { finish = resolve; })
    : defaultRequest(path, context, input));
  const view = render(<TronClassWorkspaceScreen />);
  await chooseCourse(view);
  fireEvent.press(await view.findByRole('button', { name: '測驗' }));
  await waitFor(() => expect(typeof finish).toBe('function'));
  const requestsBefore = mockBffRequest.mock.calls.length;
  jest.mocked(Date.now).mockReturnValue(Date.parse(mockConnection.expiresAt!) - (expired ? 0 : 1));
  await act(async () => { finish(courseExams); });
  if (expired) {
    await view.findByText('連接狀態待確認');
    expect(view.queryByText('期中測驗')).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    await view.findByText('期中測驗');
    expect(view.getByText('已連接 同學 A')).toBeTruthy();
  }
  expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
  expect(actions('exams')).toHaveLength(1);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});

it('offers a status-only retry when automatic read-conflict recovery fails', async () => {
  let conflict = false;
  let failedStatus = false;
  mockBffRequest.mockImplementation((path, context, input) => {
    if (input.action === 'courses' && !conflict) {
      conflict = true;
      mockConnection = { ...connection, revision: nextRevision, account: 'student-b', studentKey: 'f'.repeat(64) };
      return Promise.reject(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
    }
    if (input.action === 'status' && conflict && !failedStatus) {
      failedStatus = true;
      return Promise.reject(new NuniError(0, 'NETWORK_ERROR'));
    }
    return defaultRequest(path, context, input);
  });
  const view = render(<TronClassWorkspaceScreen />);
  await view.findByText(/請重新讀取連接狀態，不需再次輸入密碼。/);
  expect(actions('status')).toHaveLength(2);
  expect(actions('courses')).toHaveLength(1);
  expect(actions('sync')).toHaveLength(0);
  expect(actions('connect')).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '重新讀取連接狀態' }));
  await view.findByRole('button', { name: '繼續讀取目前帳號的課程' });
  expect(actions('status')).toHaveLength(3);
  expect(actions('courses')).toHaveLength(1);
  expect(actions('prepare')).toHaveLength(0);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
});

it.each(['course', 'assignment'] as const)(
  'rejects an expired binding before opening a %s without replaying requests',
  async target => {
    const view = render(<TronClassWorkspaceScreen />);
    const course = await view.findByRole('button', { name: '程式設計 · 115-1 · CS101' });
    if (target === 'assignment') {
      await loadOverview(view);
      await view.findByRole('button', { name: homework.title });
    }
    const requestsBefore = mockBffRequest.mock.calls.length;
    jest.mocked(Date.now).mockReturnValue(Date.parse(connection.expiresAt!));
    fireEvent.press(target === 'course' ? course : view.getByRole('button', { name: homework.title }));
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByLabelText('作業內容')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
    expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
    expect(actions('prepare')).toHaveLength(0);
    expect(actions('submit')).toHaveLength(0);
    expect(actions('connect')).toHaveLength(0);
    expect(actions('disconnect')).toHaveLength(0);
  },
);

it.each([
  ['course', false], ['course', true], ['assignment', false], ['assignment', true],
] as const)('rechecks expiry before returning from private coursework (%s, expired: %s)', async (target, expired) => {
  const view = render(<TronClassWorkspaceScreen />);
  if (target === 'assignment') await openAssignment(view);
  else {
    await chooseCourse(view);
    await view.findByRole('button', { name: homework.title });
  }
  const back = view.getByRole('button', { name: target === 'assignment' ? '返回作業清單' : '返回課程清單' });
  expect(back).not.toBeDisabled();
  const requestsBefore = mockBffRequest.mock.calls.length;
  jest.mocked(Date.now).mockReturnValue(Date.parse(connection.expiresAt!) - (expired ? 0 : 1));
  fireEvent.press(back);
  if (expired) {
    expect(view.queryByText('已連接 同學 A')).toBeNull();
    expect(view.queryByRole('button', { name: '程式設計 · 115-1 · CS101' })).toBeNull();
    expect(view.queryByRole('button', { name: homework.title })).toBeNull();
    expect(view.queryByLabelText('作業內容')).toBeNull();
    expect(view.getByRole('button', { name: '重新讀取連接狀態' })).not.toBeDisabled();
  } else {
    expect(view.getByText('已連接 同學 A')).toBeTruthy();
    expect(view.getByRole('button', { name: target === 'assignment' ? homework.title : '程式設計 · 115-1 · CS101' })).toBeTruthy();
  }
  expect(mockBffRequest).toHaveBeenCalledTimes(requestsBefore);
  expect(actions('connect')).toHaveLength(0);
  expect(actions('disconnect')).toHaveLength(0);
  expect(actions('submit')).toHaveLength(0);
});
