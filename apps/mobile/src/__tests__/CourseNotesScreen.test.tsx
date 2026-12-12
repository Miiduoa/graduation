import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { courseNotesStorageKey, type CourseNotesScope } from '@campus/shared/src/courseNotes';
import CourseNotesScreen from '../screens/CourseNotesScreen';
import { listNativeCourseNotes, writeNativeCourseNote } from '../services/courseNotes';
import { getScopedStorageKey } from '../services/scopedStorage';
let mockUid = 'alice',
  mockSchool = 'pu',
  mockSeq = 0,
  mockBlocked = false;
let mockRemove: (event: { data: { action: { type: string } } }) => void;
jest.mock('@react-navigation/native', () => ({
  usePreventRemove: (flag: boolean, fn: typeof mockRemove) => {
    mockBlocked = flag;
    mockRemove = fn;
  },
}));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockUid }, loading: false }) }));
jest.mock('../state/school', () => ({
  useOptionalSchool: () => ({ selectionReady: true, schoolId: mockSchool }),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => `note${++mockSeq}` }));
jest.mock('../ui/components', () => {
  const R = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    Button: ({
      text,
      disabled,
      onPress,
    }: {
      text: string;
      disabled?: boolean;
      onPress: () => void;
    }) =>
      R.createElement(
        Pressable,
        { accessibilityRole: 'button', disabled, onPress },
        R.createElement(Text, null, text),
      ),
  };
});
const scope: CourseNotesScope = {
  source: 'school-group',
  ownerId: 'alice',
  schoolId: 'pu',
  courseId: 'db',
};
const args = { params: { courseId: 'db', courseName: '資料庫' } };
const nav = { goBack: jest.fn(), dispatch: jest.fn() };
const old = {
  id: 'old',
  text: '第一章 #期末',
  tags: ['期末'],
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};
beforeEach(async () => {
  mockUid = 'alice';
  mockSchool = 'pu';
  mockSeq = 0;
  await AsyncStorage.clear();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());
it('reads the existing native key and shape, then writes by exact source, school, owner and course', async () => {
  const legacy = getScopedStorageKey('course-notes-db', { uid: 'alice', schoolId: 'pu' });
  await AsyncStorage.setItem(legacy, JSON.stringify([old]));
  expect(await listNativeCourseNotes(scope)).toEqual([old]);
  for (const next of [
    { ...scope, source: 'nuni' as const },
    { ...scope, source: 'tronclass' as const },
    { ...scope, ownerId: 'other' },
    { ...scope, schoolId: 'other' },
    { ...scope, courseId: 'different' },
  ])
    expect(await listNativeCourseNotes(next)).toEqual([]);
  await Promise.all([
    writeNativeCourseNote(
      scope,
      { id: 'b', text: '第二章 #期末', expectedUpdatedAt: null },
      () => true,
    ),
    writeNativeCourseNote(scope, { id: 'c', text: '第三章', expectedUpdatedAt: null }, () => true),
  ]);
  expect(await listNativeCourseNotes(scope)).toHaveLength(3);
  expect(await AsyncStorage.getItem(legacy)).toBe(JSON.stringify([old]));
  const storage = courseNotesStorageKey(scope);
  expect(await AsyncStorage.getItem(storage)).toContain('第三章');
  await writeNativeCourseNote(scope, { id: old.id, expectedUpdatedAt: old.updatedAt }, () => true);
  expect((await listNativeCourseNotes(scope)).some((n) => n.id === old.id)).toBe(false);
});
it('keeps invalid old data untouched and refuses identifiers that collide after legacy sanitization', async () => {
  const key = getScopedStorageKey('course-notes-db', { uid: 'alice', schoolId: 'pu' });
  await AsyncStorage.setItem(key, '{oops');
  await expect(
    writeNativeCourseNote(scope, { id: 'x', text: '草稿', expectedUpdatedAt: null }, () => true),
  ).rejects.toThrow();
  expect(await AsyncStorage.getItem(key)).toBe('{oops');
  const legacy = getScopedStorageKey('course-notes-db.a', { uid: 'alice', schoolId: 'pu' });
  await AsyncStorage.setItem(legacy, JSON.stringify([old]));
  expect(await listNativeCourseNotes({ ...scope, courseId: 'db.a' })).toEqual([]);
  expect(await listNativeCourseNotes({ ...scope, courseId: 'db-a' })).toEqual([]);
});
it('retains failed text and id, handles cancelled sharing, and announces a save only after storage resolves', async () => {
  const ui = render(<CourseNotesScreen navigation={nav} route={args} />);
  fireEvent.press(await ui.findByText('新增第一則筆記'));
  fireEvent.changeText(ui.getByLabelText('筆記內容'), '內容 #資料庫');
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(Error('quota'));
  fireEvent.press(ui.getByText('儲存筆記'));
  await ui.findByText('筆記尚未儲存');
  expect(await listNativeCourseNotes(scope)).toEqual([]);
  fireEvent.press(ui.getByText('分享文字備份'));
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });
  await act(async () => {
    fireEvent.press(ui.getByText('開啟分享選單'));
  });
  expect(share).toHaveBeenCalledWith({ message: '資料庫\n\n內容 #資料庫' });
  expect(ui.getByText('分享課程筆記')).toBeTruthy();
  fireEvent.press(ui.getByText('返回筆記'));
  fireEvent.press(ui.getByText('重新儲存'));
  await ui.findByText('新增筆記');
  expect((await listNativeCourseNotes(scope)).map((n) => n.text)).toEqual(['內容 #資料庫']);
});
it('keeps the unsaved edit with navigation cancel, supports tags and explicit deletion', async () => {
  await AsyncStorage.setItem(courseNotesStorageKey(scope), JSON.stringify([old]));
  const ui = render(<CourseNotesScreen navigation={nav} route={args} />);
  fireEvent.press(await ui.findByText('標籤篩選'));
  fireEvent.press(ui.getByText('期末'));
  fireEvent.press(ui.getByText('完成'));
  fireEvent.press(ui.getByText('第一章 #期末'));
  fireEvent.changeText(ui.getByLabelText('筆記內容'), '修訂');
  expect(mockBlocked).toBe(true);
  act(() => mockRemove({ data: { action: { type: 'GO_BACK' } } }));
  expect(ui.getByText('保留筆記草稿')).toBeTruthy();
  fireEvent.press(ui.getByText('繼續編輯'));
  expect(ui.getByDisplayValue('修訂')).toBeTruthy();
  fireEvent.press(ui.getByText('刪除筆記'));
  fireEvent.press(ui.getByText('保留'));
  expect(ui.getByDisplayValue('修訂')).toBeTruthy();
  fireEvent.press(ui.getByText('刪除筆記'));
  fireEvent.press(ui.getByText('刪除筆記'));
  await ui.findByText('新增第一則筆記');
  expect(await listNativeCourseNotes(scope)).toEqual([]);
});
it('drops private draft and stale events on account/school transitions; direct TronClass routes cannot supply a student identity', async () => {
  const ui = render(<CourseNotesScreen navigation={nav} route={args} />);
  fireEvent.press(await ui.findByText('新增第一則筆記'));
  fireEvent.changeText(ui.getByLabelText('筆記內容'), '前一個人的私密內容');
  mockUid = 'bob';
  mockSchool = 'ncu';
  ui.rerender(<CourseNotesScreen navigation={nav} route={args} />);
  await ui.findByText('尚未有課程筆記');
  expect(ui.queryByDisplayValue('前一個人的私密內容')).toBeNull();
  ui.rerender(
    <CourseNotesScreen
      navigation={nav}
      route={{ params: { ...args.params, source: 'tronclass', ownerId: 'bob', schoolId: 'ncu' } }}
    />,
  );
  expect(ui.getByText('請從目前帳號與學校的課程開啟筆記。')).toBeTruthy();
  for (const schoolId of ['personal', ' ncu']) {
    mockSchool = schoolId;
    ui.rerender(<CourseNotesScreen navigation={nav} route={args} />);
    expect(ui.getByText('請從目前帳號與學校的課程開啟筆記。')).toBeTruthy();
  }
});
