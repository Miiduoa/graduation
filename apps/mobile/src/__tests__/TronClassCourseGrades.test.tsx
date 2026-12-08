import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import { TronClassCourseGrades } from '../screens/tronclass/TronClassCourseGrades';
import { createNativeTronClassClient } from '../services/tronClassIntegration';
import { revision, stamp } from './fixtures/tronClassIntegration';

jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555' },
    AICard: ({ title, children }: { title: string; children: React.ReactNode }) => (
      <View><Text>{title}</Text>{children}</View>
    ),
    AIButton: ({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress(): void }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}>
        <Text>{label}</Text>
      </Pressable>
    ),
  };
});

const grades: TronClassCourseGradesResult = {
  source: 'tronclass', schoolId: 'pu', courseId: 10, revision, fetchedAt: stamp,
  totalScore: { state: 'published', score: 0 }, rawScore: { state: 'published', score: 88.25 },
};
function fixture(options: {
  courseRole?: TronClassCourseRole | null;
  read?: (input: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
} = {}) {
  const live = { owner: true, binding: true };
  const request = jest.fn(options.read ?? (async () => grades));
  const client = createNativeTronClassClient({ owner: 'platform:student-a', isCurrent: () => live.owner,
    request, upload: jest.fn() });
  const props = { client, courseId: 10, revision, refreshKey: 0,
    courseRole: options.courseRole === null ? undefined : options.courseRole ?? 'student' as TronClassCourseRole,
    isBindingCurrent: () => live.binding, onConnectionChanged: jest.fn(), onOpenSchoolGrades: jest.fn() };
  const view = render(<TronClassCourseGrades {...props} />);
  return { view, props, client, request, live };
}
async function ready(view: ReturnType<typeof render>) {
  await waitFor(() => expect(view.getByRole('button', { name: '重新讀取本人成績' })).toBeEnabled());
}
beforeEach(() => jest.clearAllMocks());

it('shows the two published scores including zero and leaves the school grade page available', async () => {
  const test = fixture();
  expect(await test.view.findByText('課程總成績：0')).toBeTruthy();
  expect(test.view.getByText('原始成績：88.25')).toBeTruthy();
  expect(test.request).toHaveBeenCalledWith({ action: 'course-grades', courseId: 10, revision }, expect.any(AbortSignal));
  fireEvent.press(test.view.getByRole('button', { name: '查看校方課程成績' }));
  expect(test.props.onOpenSchoolGrades).toHaveBeenCalledTimes(1);
  expect(test.request).toHaveBeenCalledTimes(1);
});

it.each([
  [{ state: 'unpublished', score: null }, { state: 'unavailable', score: null }, '校方尚未公開', '目前無法取得'],
  [{ state: 'published', score: 85 }, { state: 'unpublished', score: null }, '85', '校方尚未公開'],
  [{ state: 'unavailable', score: null }, { state: 'published', score: 0 }, '目前無法取得', '0'],
] as const)('distinguishes independent publication and source availability %#', async (totalScore, rawScore, totalLabel, rawLabel) => {
  const test = fixture({ read: async () => ({ ...grades, totalScore, rawScore }) });
  expect(await test.view.findByText(`課程總成績：${totalLabel}`)).toBeTruthy();
  expect(test.view.getByText(`原始成績：${rawLabel}`)).toBeTruthy();
});

it.each(['teacher', 'unknown', null] as const)('does not request personal grades for %s and retains the official page', async courseRole => {
  const test = fixture({ courseRole });
  await act(async () => {});
  expect(test.request).not.toHaveBeenCalled();
  expect(test.view.queryByRole('button', { name: '重新讀取本人成績' })).toBeNull();
  fireEvent.press(test.view.getByRole('button', { name: '查看校方課程成績' }));
  expect(test.props.onOpenSchoolGrades).toHaveBeenCalledTimes(1);
  expect(test.request).not.toHaveBeenCalled();
});

it('drops earlier scores on manual refresh and never displays hidden score values', async () => {
  const test = fixture();
  await test.view.findByText('原始成績：88.25');
  let finish!: (value: unknown) => void;
  test.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.press(test.view.getByRole('button', { name: '重新讀取本人成績' }));
  expect(test.view.queryByText('原始成績：88.25')).toBeNull();
  await act(async () => { finish({ ...grades, rawScore: { state: 'unpublished', score: 88.25 } }); });
  expect(await test.view.findByText('尚未收到可確認的回覆，請重新查詢。')).toBeTruthy();
  expect(test.view.queryByText(/88\.25/)).toBeNull();
  expect(test.view.queryByText('課程總成績：0')).toBeNull();
  await ready(test.view);
});

it('refreshes the same current course after the validated school-page return', async () => {
  const test = fixture();
  await test.view.findByText('原始成績：88.25');
  test.request.mockResolvedValueOnce({ ...grades, totalScore: { state: 'unpublished', score: null },
    rawScore: { state: 'published', score: 90 } });
  test.view.rerender(<TronClassCourseGrades {...test.props} refreshKey={1} />);
  expect(test.view.queryByText('原始成績：88.25')).toBeNull();
  expect(await test.view.findByText('原始成績：90')).toBeTruthy();
  expect(test.view.getByText('課程總成績：校方尚未公開')).toBeTruthy();
  expect(test.request).toHaveBeenCalledTimes(2);
});

it.each(['teacher', 'unknown'] as const)('revokes visible grades and captured callbacks when the course changes to %s without a remount', async role => {
  const test = fixture();
  await test.view.findByText('原始成績：88.25');
  const oldRefresh = test.view.UNSAFE_getByProps({ label: '重新讀取本人成績' }).props.onPress;
  const oldOpen = test.view.UNSAFE_getByProps({ label: '查看校方課程成績' }).props.onPress;
  test.view.rerender(<TronClassCourseGrades {...test.props} courseRole={role} />);
  expect(test.view.queryByText(/88\.25/)).toBeNull();
  await act(async () => { oldRefresh(); oldOpen(); });
  expect(test.request).toHaveBeenCalledTimes(1);
  expect(test.props.onOpenSchoolGrades).not.toHaveBeenCalled();
  test.request.mockResolvedValueOnce({ ...grades, rawScore: { state: 'unpublished', score: null } });
  test.view.rerender(<TronClassCourseGrades {...test.props} />);
  expect(test.view.queryByText(/88\.25/)).toBeNull();
  expect(await test.view.findByText('原始成績：校方尚未公開')).toBeTruthy();
});

it.each(['course', 'revision', 'role', 'unmount'] as const)('aborts and ignores a late score after changing %s', async changed => {
  let finish!: (value: unknown) => void;
  const test = fixture({ read: () => new Promise(resolve => { finish = resolve; }) });
  await waitFor(() => expect(test.request).toHaveBeenCalledTimes(1));
  const firstFinish = finish;
  const signal = test.request.mock.calls[0][1]!;
  if (changed === 'unmount') test.view.unmount();
  else if (changed === 'course') test.view.rerender(<TronClassCourseGrades {...test.props} courseId={11} />);
  else if (changed === 'revision') test.view.rerender(<TronClassCourseGrades {...test.props} revision={'b'.repeat(32)} />);
  else test.view.rerender(<TronClassCourseGrades {...test.props} courseRole="teacher" />);
  expect(signal.aborted).toBe(true);
  await act(async () => { firstFinish(grades); });
  if (changed !== 'unmount') expect(test.view.queryByText(/88\.25/)).toBeNull();
  expect(test.props.onConnectionChanged).not.toHaveBeenCalled();
});

it.each(['owner', 'binding'] as const)('does not disclose a late score after the current %s expires', async scope => {
  let finish!: (value: unknown) => void;
  const test = fixture({ read: () => new Promise(resolve => { finish = resolve; }) });
  await waitFor(() => expect(test.request).toHaveBeenCalledTimes(1));
  test.live[scope] = false;
  await act(async () => { finish(grades); });
  expect(test.view.queryByText(/88\.25/)).toBeNull();
  if (scope === 'binding') expect(test.props.onConnectionChanged).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'TRONCLASS_RECONNECT_REQUIRED' }));
  else expect(test.props.onConnectionChanged).not.toHaveBeenCalled();
});

it('reports an authoritative binding failure and lets a transient failure retry only this read', async () => {
  const test = fixture({ read: async () => { throw new NuniError(0, 'NETWORK_ERROR'); } });
  expect(await test.view.findByText('目前無法連線，請確認網路後重試。')).toBeTruthy();
  expect(test.props.onConnectionChanged).not.toHaveBeenCalled();
  test.request.mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
  fireEvent.press(test.view.getByRole('button', { name: '重新讀取本人成績' }));
  await waitFor(() => expect(test.props.onConnectionChanged).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'TRONCLASS_BINDING_CHANGED' })));
  expect(test.request.mock.calls.map(([input]) => input.action)).toEqual(['course-grades', 'course-grades']);
});

it.each([
  [true, 403, 'TRONCLASS_COURSE_NOT_FOUND', 'TRONCLASS_COURSE_NOT_FOUND'],
  [false, 0, 'NETWORK_ERROR', 'TRONCLASS_RECONNECT_REQUIRED'],
  [false, 409, 'TRONCLASS_BINDING_CHANGED', 'TRONCLASS_BINDING_CHANGED'],
] as const)('retires private coursework on grade failure (live=%s, status=%s, code=%s)', async (bindingLive, status, code, expected) => {
  const test = fixture();
  await test.view.findByText('原始成績：88.25');
  let reject!: (error: unknown) => void;
  test.request.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  fireEvent.press(test.view.getByRole('button', { name: '重新讀取本人成績' }));
  await waitFor(() => expect(test.request).toHaveBeenCalledTimes(2));
  test.live.binding = bindingLive;
  await act(async () => { reject(new NuniError(status, code)); });
  expect(test.props.onConnectionChanged).toHaveBeenCalledTimes(1);
  expect(test.props.onConnectionChanged).toHaveBeenCalledWith(expect.objectContaining({ code: expected }));
  expect(test.view.queryByText(/88\\.25/)).toBeNull();
  expect(test.request.mock.calls.map(([input]) => input.action)).toEqual(['course-grades', 'course-grades']);
  expect(test.props.onOpenSchoolGrades).not.toHaveBeenCalled();
});

it.each([
  ['replacement revision', { revision: 'b'.repeat(32) }, true],
  ['replacement revision and course', { revision: 'b'.repeat(32), courseId: 11 }, true],
  ['different course only', { courseId: 11 }, false],
  ['missing revision', { revision: undefined }, false],
  ['malformed revision', { revision: 'invalid' }, false],
] as const)('rejects a successful grade response with %s without replaying credentials', async (_label, change, bindingChanged) => {
  const test = fixture();
  await test.view.findByText('原始成績：88.25');
  test.request.mockResolvedValueOnce({
    ...grades, ...change, rawScore: { state: 'published', score: 98.5 },
  });
  fireEvent.press(test.view.getByRole('button', { name: '重新讀取本人成績' }));
  const message = bindingChanged ? 'TronClass 連接已變更，請重新讀取狀態。' : '尚未收到可確認的回覆，請重新查詢。';
  expect(await test.view.findByText(message)).toBeTruthy();
  expect(test.view.queryByText('原始成績：88.25')).toBeNull();
  expect(test.view.queryByText('原始成績：98.5')).toBeNull();
  expect(test.view.queryByText('課程總成績：0')).toBeNull();
  expect(test.request.mock.calls.map(([input]) => input)).toEqual([
    { action: 'course-grades', courseId: 10, revision },
    { action: 'course-grades', courseId: 10, revision },
  ]);
  if (bindingChanged) {
    expect(test.props.onConnectionChanged).toHaveBeenCalledTimes(1);
    expect(test.props.onConnectionChanged).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TRONCLASS_BINDING_CHANGED' }));
  } else {
    expect(test.props.onConnectionChanged).not.toHaveBeenCalled();
    test.request.mockResolvedValueOnce({ ...grades, rawScore: { state: 'published', score: 72 } });
    fireEvent.press(test.view.getByRole('button', { name: '重新讀取本人成績' }));
    expect(await test.view.findByText('原始成績：72')).toBeTruthy();
    expect(test.request).toHaveBeenCalledTimes(3);
    expect(test.props.onConnectionChanged).not.toHaveBeenCalled();
  }
  expect(test.props.onOpenSchoolGrades).not.toHaveBeenCalled();
});
