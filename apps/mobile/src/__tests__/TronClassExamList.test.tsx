import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import { TronClassExamList } from '../screens/tronclass/TronClassExamList';
import { AIButton } from '../ui/aiFirst';
import { createNativeTronClassClient, type NativeTronClassClient } from '../services/tronClassIntegration';
import { revision } from './fixtures/tronClassIntegration';

jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555', border: '#ddd', danger: '#c00' },
    AICard: ({ title, children }: { title?: string; children?: React.ReactNode }) => (
      <View>
        {title ? <Text>{title}</Text> : null}
        {children}
      </View>
    ),
    AIButton: ({
      label, disabled, onPress,
    }: { label: string; disabled?: boolean; onPress: () => void }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
      >
        <Text>{label}</Text>
      </Pressable>
    ),
  };
});

const expiresAt = '2026-11-19T10:00:00.000Z';
const courseExams = {
  kind: 'course-exams' as const, revision, courseId: 10,
  fetchedAt: '2026-11-18T09:00:00.000Z', partial: false,
  exams: [{
    id: 501, courseId: 10, courseName: '程式設計', title: '期中測驗', kind: 'exam' as const,
    opensAt: '2026-11-17T01:00:00.000Z',
    closesAt: '2026-11-25T01:00:00.000Z', window: 'open' as const, attempted: true, attempts: 1,
    score: '86', scoreStatus: 'available' as const, href: 'https://tronclass.pu.edu.tw/course/10/content',
  }],
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-18T10:00:00.000Z'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

function retryPress(view: ReturnType<typeof render>) {
  return view.UNSAFE_getAllByType(AIButton).find(button => button.props.label === '重新讀取測驗')!.props.onPress;
}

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
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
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
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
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
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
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
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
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
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await view.findByText('目前顯示上次讀取的測驗資料，重新讀取成功後才能開啟校方測驗。');
  expect(view.getByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
  expect(onAccessError).toHaveBeenCalledTimes(1);
  expect(onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' }));
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(view.queryByText('目前顯示上次讀取的測驗資料，重新讀取成功後才能開啟校方測驗。')).toBeNull());
  expect(view.getByText('已作答 · TronClass 成績 86')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
  expect(onAccessError).toHaveBeenCalledTimes(1);
});

it('keeps cached native exam titles during a refresh and then clears a mismatched course', async () => {
  let finishRefresh!: (value: unknown) => void;
  const pendingRefresh = new Promise<unknown>(resolve => { finishRefresh = resolve; });
  const request = jest.fn(async () => courseExams as unknown)
    .mockResolvedValueOnce(courseExams)
    .mockReturnValueOnce(pendingRefresh);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
  expect(await view.findByText('期中測驗')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '重新讀取測驗' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(view.getByText('期中測驗')).toBeTruthy();
  expect(view.getByRole('button', { name: '重新讀取測驗' })).toBeDisabled();
  await act(async () => { finishRefresh({ ...courseExams, courseId: 11 }); });
  expect(await view.findByText('測驗資料與目前課程或連線不一致，請重新讀取。')).toBeTruthy();
  expect(view.queryByText('期中測驗')).toBeNull();
  expect(onAccessError).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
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
  const props = { courseId: 10, expiresAt, onAccessError: jest.fn() };
  const view = render(<TronClassExamList {...props} client={oldClient} revision={revision} />);
  await view.findByText('已作答 · TronClass 成績 86');
  const oldRetry = retryPress(view);
  view.rerender(<TronClassExamList {...props} client={nextClient} revision={nextRevision} />);
  await view.findByText('已作答 · TronClass 成績 86');
  await act(async () => { oldRetry(); });
  expect(oldClient.exams).toHaveBeenCalledTimes(1);
  expect(nextClient.exams).toHaveBeenCalledTimes(1);
  const currentRetry = retryPress(view);
  await act(async () => {
    currentRetry();
    currentRetry();
  });
  await waitFor(() => expect(nextClient.exams).toHaveBeenCalledTimes(2));
  await act(async () => { currentRetry(); });
  expect(nextClient.exams).toHaveBeenCalledTimes(2);
  expect(props.onAccessError).not.toHaveBeenCalled();
});

it('does not refresh exams from a retired native client', async () => {
  let current = true;
  const request = jest.fn(async () => courseExams as unknown);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current, request, upload: jest.fn() });
  const onAccessError = jest.fn();
  const view = render(<TronClassExamList client={client} courseId={10} revision={revision}
    expiresAt={expiresAt} onAccessError={onAccessError} />);
  await view.findByText('已作答 · TronClass 成績 86');
  const retry = retryPress(view);
  current = false;
  await act(async () => { retry(); retry(); });
  expect(request).toHaveBeenCalledTimes(1);
  expect(onAccessError).not.toHaveBeenCalled();
});
