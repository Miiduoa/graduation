import React from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import CourseNotesScreen from '../screens/CourseNotesScreen';
import { getScopedStorageKey } from '../services/scopedStorage';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'alice' }, profile: { schoolId: 'pu' } }),
}));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));

const key = getScopedStorageKey('course-notes-ds', { uid: 'alice', schoolId: 'pu' });
const route = { params: { courseId: 'ds', courseName: '資料結構' } };
const note = (id: string, text: string, tags: string[]) => ({
  id,
  text,
  tags,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => jest.restoreAllMocks());

test('saved notes are read once, not re-read on every render', async () => {
  await AsyncStorage.setItem(key, JSON.stringify([note('n1', '第一章重點', [])]));
  const getItem = jest.spyOn(AsyncStorage, 'getItem');
  const view = render(<CourseNotesScreen route={route} />);
  await waitFor(() => expect(view.getByText('第一章重點')).toBeTruthy());
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
  expect(getItem.mock.calls.filter(([read]) => read === key)).toHaveLength(1);
});

test('each row action has its own name, and a filter with no notes left falls back to all', async () => {
  await AsyncStorage.setItem(
    key,
    JSON.stringify([note('n1', '期中考範圍 #考試', ['考試']), note('n2', '作業提醒', [])]),
  );
  const view = render(<CourseNotesScreen route={route} />);
  await waitFor(() => expect(view.getByText('作業提醒')).toBeTruthy());
  expect(view.getByRole('button', { name: '編輯筆記：作業提醒' })).toBeTruthy();
  expect(view.getByRole('button', { name: '刪除筆記：期中考範圍 #考試' })).toBeTruthy();

  fireEvent.press(view.getByRole('button', { name: '#考試' }));
  expect(view.queryByText('作業提醒')).toBeNull();
  // Editing the tag away leaves the filter with nothing: show every note, not "no notes".
  fireEvent.press(view.getByRole('button', { name: '編輯筆記：期中考範圍 #考試' }));
  fireEvent.changeText(view.getByLabelText('編輯筆記內容'), '期中考範圍');
  await act(async () => fireEvent.press(view.getByText('更新筆記')));
  await waitFor(() => expect(view.getByText('作業提醒')).toBeTruthy());
  expect(view.getByText('期中考範圍')).toBeTruthy();
  expect(view.queryByText(/還沒有筆記/)).toBeNull();
});

test('a note this device did not store stays in the box and is not listed as saved', async () => {
  await AsyncStorage.setItem(key, JSON.stringify([note('n1', '第一章重點', [])]));
  const view = render(<CourseNotesScreen route={route} />);
  await waitFor(() => expect(view.getByText('第一章重點')).toBeTruthy());
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  fireEvent.changeText(view.getByLabelText('新筆記內容'), '第二章重點');
  await act(async () => fireEvent.press(view.getByText('加入筆記')));
  expect(view.getByText('沒有存到這台手機，內容仍在輸入框，請再試一次。')).toBeTruthy();
  // Failure is never shown as saved: the list is what is stored, the draft is kept.
  expect(view.queryByText('第二章重點')).toBeNull();
  expect(view.getByLabelText('新筆記內容').props.value).toBe('第二章重點');
  expect(view.getByText('1 則筆記 · 只存在這台裝置')).toBeTruthy();

  await act(async () => fireEvent.press(view.getByText('加入筆記')));
  await waitFor(() => expect(view.getByText('第二章重點')).toBeTruthy());
  expect(view.queryByText(/沒有存到這台手機/)).toBeNull();
  expect(view.getByLabelText('新筆記內容').props.value).toBe('');
  expect(JSON.parse((await AsyncStorage.getItem(key)) ?? '[]')).toHaveLength(2);
});
