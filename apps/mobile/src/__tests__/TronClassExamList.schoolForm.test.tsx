import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import { TronClassExamList } from '../screens/tronclass/TronClassExamList';
import { AIButton } from '../ui/aiFirst';
import type { NativeTronClassClient } from '../services/tronClassIntegration';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { revision } from './fixtures/tronClassIntegration';

jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));
jest.mock('../screens/tronclass/TronClassExamForm', () => {
  const React = require('react'); const { View } = require('react-native');
  return { TronClassExamForm: (props: object) => <View testID="school-form" {...props} /> };
});
jest.mock('../ui/aiFirst', () => {
  const { View, Text, Pressable } = require('react-native');
  return { aiTokens: { text: '#111' },
    AICard: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    AIButton: ({ label, accessibilityLabel, onPress, disabled }: { label: string; accessibilityLabel?: string; onPress(): void; disabled?: boolean }) =>
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable> };
});
const now = Date.parse('2026-12-12T01:00:00Z');
const value = { kind: 'course-exams' as const, revision, courseId: 10, fetchedAt: new Date(now).toISOString(), partial: false,
  exams: [{ id: 501, courseId: 10, courseName: '資料庫管理', title: '期末測驗', kind: 'exam' as const,
    opensAt: null, closesAt: null, window: 'unknown' as const, attempted: false, attempts: 0,
    score: null, scoreStatus: 'unavailable' as const, href: 'https://other.test/untrusted', receipts: [] }] };
describe('school exam visits scoped to the current list', () => {
beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); jest.setSystemTime(now); jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true); });
afterEach(() => jest.useRealTimers());
function screen() {
  const exams = jest.fn(async () => value);
  const client = { isCurrent: () => true, exams } as unknown as NativeTronClassClient;
  const props = { client, courseId: 10, revision, expiresAt: new Date(now + 60_000).toISOString(),
    account: 'A101', courseRole: 'student' as const, onAccessError: jest.fn() };
  const view = render(<TronClassExamList {...props} />);
  const open = () => fireEvent.press(view.getByRole('button', { name: '開啟校方測驗：期末測驗' }));
  const form = () => view.getByTestId('school-form');
  const captureOpen = () => view.UNSAFE_getAllByType(AIButton).find(button => button.props.label === '開啟校方測驗')!.props.onPress;
  return { ...view, props, exams, open, form, captureOpen };
}
it('uses the exact exam URL and fresh account, then reads back without inventing a submitted receipt', async () => {
  const v = screen(); await act(async () => {}); v.open();
  expect(v.form().props.url).toBe('https://tronclass.pu.edu.tw/course/10/content#/exam/501');
  expect(v.form().props.account).toBe('A101');
  expect(v.form().props.courseName).toBe('資料庫管理');
  expect(v.form().props.isCurrent()).toBe(true);
  const close = v.form().props.onClose;
  await act(async () => { close(); close(); });
  expect(v.exams).toHaveBeenCalledTimes(2);
  expect(v.queryByTestId('school-form')).toBeNull();
  expect(v.queryByLabelText('校方交卷紀錄')).toBeNull();
});
it('consumes one visible open tap before React commits and prevents duplicate forms', async () => {
  const v = screen(); await act(async () => {}); const open = v.captureOpen();
  act(() => { open(); open(); });
  expect(v.getAllByTestId('school-form')).toHaveLength(1);
  const first = v.form().props;
  act(() => open());
  expect(v.form().props.isCurrent).toBe(first.isCurrent);
  expect(v.exams).toHaveBeenCalledTimes(1);
});
it('retires a form before refreshing and ignores its later close callback', async () => {
  const v = screen(); await act(async () => {}); v.open();
  const old = v.form().props;
  fireEvent.press(v.getByRole('button', { name: '重新讀取測驗' }));
  await act(async () => {});
  expect(v.queryByTestId('school-form')).toBeNull();
  expect(old.isCurrent()).toBe(false);
  await act(async () => old.onClose());
  expect(v.exams).toHaveBeenCalledTimes(2);
});
it('ignores old open and close callbacks after A to B to A', async () => {
  const v = screen(); await act(async () => {}); const open = v.captureOpen(); v.open(); const old = v.form().props;
  const other = { isCurrent: () => true, exams: jest.fn(async () => ({ ...value, revision: 'b'.repeat(32) })) } as unknown as NativeTronClassClient;
  v.rerender(<TronClassExamList {...v.props} client={other} revision={'b'.repeat(32)} account="B202" />);
  await act(async () => {});
  expect(v.queryByTestId('school-form')).toBeNull();
  v.rerender(<TronClassExamList {...v.props} />); await act(async () => {});
  await act(async () => { open(); old.onClose(); });
  expect(v.queryByTestId('school-form')).toBeNull();
  expect(v.exams).toHaveBeenCalledTimes(2);
  expect(other.exams).toHaveBeenCalledTimes(1);
});
it('masks the form and retires its callbacks at binding expiry', async () => {
  const v = screen(); await act(async () => {}); v.open(); const old = v.form().props;
  act(() => jest.advanceTimersByTime(60_000));
  expect(v.queryByTestId('school-form')).toBeNull();
  expect(old.isCurrent()).toBe(false);
  await act(async () => old.onClose());
  expect(v.exams).toHaveBeenCalledTimes(1);
  expect(v.props.onAccessError).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRONCLASS_RECONNECT_REQUIRED' }));
});
it.each(['account', 'role', 'feature'] as const)('requires a fresh %s before offering the school form', async field => {
  const v = screen();
  if (field === 'feature') jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  v.rerender(<TronClassExamList {...v.props} account={field === 'account' ? null : 'A101'} courseRole={field === 'role' ? 'unknown' : 'student'} />);
  await act(async () => {});
  expect(v.getByText('期末測驗')).toBeTruthy();
  expect(v.queryByRole('button', { name: '開啟校方測驗：期末測驗' })).toBeNull();
});
it.each(['teacher', 'unknown'] as const)('does not show a personal attempt to a %s course role', async courseRole => {
  const v = screen();
  v.rerender(<TronClassExamList {...v.props} courseRole={courseRole} />);
  await act(async () => {});
  expect(v.getByText('期末測驗')).toBeTruthy();
  expect(v.queryByText('尚未作答')).toBeNull();
  expect(v.queryByLabelText('校方交卷紀錄')).toBeNull();
});
it('keeps a cached title read-only when the read-back fails', async () => {
  const v = screen(); await act(async () => {}); v.open();
  v.exams.mockRejectedValueOnce(new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE'));
  await act(async () => v.form().props.onClose());
  expect(v.getByText('重新讀取失敗，顯示上次取得的測驗資料。')).toBeTruthy();
  expect(v.queryByRole('button', { name: '開啟校方測驗：期末測驗' })).toBeNull();
  expect(v.queryByLabelText('校方交卷紀錄')).toBeNull();
});

it('lets the exact open modal dismiss after access is lost without issuing another read', async () => {
  const v = screen(); await act(async () => {}); v.open();
  const old = v.form().props;
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  expect(old.isCurrent()).toBe(false);
  await act(async () => old.onClose());
  expect(v.queryByTestId('school-form')).toBeNull();
  expect(v.exams).toHaveBeenCalledTimes(1);
});
});
