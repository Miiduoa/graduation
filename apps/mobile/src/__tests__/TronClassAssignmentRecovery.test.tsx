import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NuniError } from '@campus/shared/src/nuni';
import { TronClassAssignmentPanel } from '../screens/tronclass/TronClassAssignmentPanel';
import { createNativeTronClassClient } from '../services/tronClassIntegration';
import { NativeTronClassFileCache } from '../services/tronClassNativeFileCache';
import { readNativeTronClassPending, saveNativeTronClassPending } from '../services/tronClassNativeDraft';
import { acknowledged, homework, operationId, preparation, revision, studentKey } from './fixtures/tronClassIntegration';
import { resetFileSystem } from './fixtures/tronClassFileSystem';

jest.mock('expo-file-system', () => require('./fixtures/tronClassFileSystem'));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));
jest.mock('../screens/tronclass/TronClassSchoolForm', () => ({ TronClassSchoolForm: () => null }));
jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555', border: '#ddd', danger: '#c00' },
    AICard: ({ title, children }: { title?: string; children: React.ReactNode }) => (
      <View>{title && <Text>{title}</Text>}{children}</View>
    ),
    // Like the real AIButton, the spoken name may extend the visible label.
    AIButton: ({ label, accessibilityLabel, disabled, onPress }: {
      label: string; accessibilityLabel?: string; disabled?: boolean; onPress(): void;
    }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}>
        <Text>{label}</Text>
      </Pressable>
    ),
  };
});

const owner = 'platform:student-a';
const otherOperation = '22222222-2222-4222-8222-222222222222';
function recoveryReply(id: string | null) {
  return { source: 'tronclass', schoolId: 'pu', courseId: homework.courseId,
    homeworkId: homework.id, revision, operationId: id };
}
function fixture(options: {
  lookup?: (input: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  student?: string | null;
  canSubmit?: boolean;
} = {}) {
  const live = { owner: true, binding: true };
  const lookup = jest.fn(options.lookup ?? (async () => recoveryReply(null)));
  const reconcile = jest.fn(async (input: Record<string, unknown>): Promise<unknown> => ({
    status: 'unknown', operationId: input.operationId, receipt: null,
  }));
  const request = jest.fn(async (input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> => {
    if (input.action === 'recover-operation') return lookup(input, signal);
    if (input.action === 'prepare') return { ...preparation, canSubmit: options.canSubmit ?? false };
    if (input.action === 'reconcile') return reconcile(input);
    throw new Error(`Unexpected mutation or request: ${String(input.action)}`);
  });
  const upload = jest.fn();
  const client = createNativeTronClassClient({ owner, isCurrent: () => live.owner, request, upload });
  const callbacks = { onDraftChange: jest.fn(), onConnectionLost: jest.fn(), onBusy: jest.fn(),
    onSubmitted: jest.fn(), onClose: jest.fn(), isBindingCurrent: () => live.binding };
  const view = render(<TronClassAssignmentPanel client={client} fileCache={new NativeTronClassFileCache()}
    revision={revision} studentKey={options.student === undefined ? studentKey : options.student}
    homework={homework} {...callbacks} />);
  return { view, client, request, lookup, reconcile, upload, callbacks, live };
}
function pending() {
  return readNativeTronClassPending(owner, studentKey, homework.courseId, homework.id);
}
async function ready(view: ReturnType<typeof render>, name: string | RegExp = '找回先前的繳交操作') {
  await waitFor(() => expect(view.getByRole('button', { name })).toBeEnabled());
}
/** The pending-result check: its spoken name says it only checks and never resubmits. */
const CHECK_RESULT = '核對結果，只核對原紀錄，不會重送作業';
function expectNoWrite(test: ReturnType<typeof fixture>) {
  expect(test.request.mock.calls.map(([input]) => input.action)).not.toContain('submit');
  expect(test.request.mock.calls.map(([input]) => input.action)).not.toContain('cancel-preparation');
  expect(test.upload).not.toHaveBeenCalled();
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  resetFileSystem();
});
afterEach(() => jest.restoreAllMocks());

it('finds an operation without device storage and waits for an explicit check of the original result', async () => {
  const test = fixture({ lookup: async () => recoveryReply(operationId), canSubmit: true });
  await ready(test.view, CHECK_RESULT);
  expect(test.lookup).toHaveBeenCalledWith({ action: 'recover-operation', courseId: homework.courseId,
    homeworkId: homework.id, revision }, expect.any(AbortSignal));
  expect(await pending()).toBe(operationId);
  expect(test.reconcile).not.toHaveBeenCalled();
  expect(test.view.queryByLabelText('作業內容')).toBeNull();
  expect(test.callbacks.onSubmitted).not.toHaveBeenCalled();
  expectNoWrite(test);

  test.reconcile.mockResolvedValueOnce(acknowledged());
  fireEvent.press(test.view.getByRole('button', { name: CHECK_RESULT }));
  expect(await test.view.findByText('已確認校方版本')).toBeTruthy();
  expect(test.reconcile).toHaveBeenCalledWith({ action: 'reconcile', operationId, revision });
  await waitFor(async () => expect(await pending()).toBeNull());
  expect(test.callbacks.onSubmitted).toHaveBeenCalledTimes(1);
  expectNoWrite(test);
});

it('retains ordinary pending recovery on reopening the same student and does not need another lookup', async () => {
  await saveNativeTronClassPending(owner, studentKey, homework.courseId, homework.id, operationId);
  const test = fixture();
  await ready(test.view, CHECK_RESULT);
  expect(test.lookup).not.toHaveBeenCalled();
  expect(test.reconcile).toHaveBeenCalledWith({ action: 'reconcile', operationId, revision });
  expect(await pending()).toBe(operationId);
  expectNoWrite(test);
});

it('can manually find a later server claim without turning a prior miss into evidence of an unsubmitted assignment', async () => {
  const test = fixture();
  await ready(test.view);
  fireEvent.changeText(test.view.getByLabelText('作業內容'), '這份草稿仍留在本頁');
  fireEvent.press(test.view.getByRole('button', { name: '找回先前的繳交操作' }));
  expect(await test.view.findByText('未找到這份作業可查證的站內繳交操作。請一併核對繳交紀錄。')).toBeTruthy();
  expect(test.view.queryByText(/不代表/)).toBeNull();
  await ready(test.view);
  expect(test.view.getByLabelText('作業內容').props.value).toBe('這份草稿仍留在本頁');
  expect(test.view.queryByRole('button', { name: '確認繳交' })).toBeNull();
  test.lookup.mockResolvedValueOnce(recoveryReply(operationId));
  fireEvent.press(test.view.getByRole('button', { name: '找回先前的繳交操作' }));
  await ready(test.view, CHECK_RESULT);
  expect(test.lookup).toHaveBeenCalledTimes(3);
  expect(test.reconcile).not.toHaveBeenCalled();
  expect(test.callbacks.onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ content: '這份草稿仍留在本頁' }));
  expect(await pending()).toBe(operationId);
  expectNoWrite(test);
});

it.each(['failure', 'missing', 'foreign'] as const)('blocks a new dispatch after %s recovery while keeping assignment details readable and retry available', async kind => {
  const test = fixture({ canSubmit: true, lookup: async () => {
    if (kind === 'failure') throw new NuniError(0, 'NETWORK_ERROR');
    return kind === 'missing' ? undefined : { ...recoveryReply(operationId), homeworkId: 999 };
  } });
  await ready(test.view);
  expect(test.view.getByText(homework.description)).toBeTruthy();
  expect(test.view.getByRole('button', { name: '預覽並送出' })).toBeDisabled();
  expect(test.view.queryByRole('button', { name: '確認繳交' })).toBeNull();
  expect(test.view.queryByRole('button', { name: '開啟校方作業表單' })).toBeNull();
  expect(await pending()).toBeNull();
  expectNoWrite(test);

  test.lookup.mockResolvedValueOnce(recoveryReply(null));
  fireEvent.press(test.view.getByRole('button', { name: '找回先前的繳交操作' }));
  await ready(test.view, '預覽並送出');
  expectNoWrite(test);
});

it.each(['unmount', 'owner', 'binding'] as const)('does not retain a late recovery after %s', async scopeChange => {
  let finish!: (value: unknown) => void;
  const test = fixture({ lookup: () => new Promise(resolve => { finish = resolve; }) });
  await waitFor(() => expect(test.lookup).toHaveBeenCalledTimes(1));
  const signal = test.lookup.mock.calls[0][1]!;
  if (scopeChange === 'unmount') test.view.unmount();
  else test.live[scopeChange] = false;
  await act(async () => { finish(recoveryReply(operationId)); });
  if (scopeChange === 'unmount') expect(signal.aborted).toBe(true);
  expect(await pending()).toBeNull();
  expect(test.reconcile).not.toHaveBeenCalled();
  expect(test.callbacks.onSubmitted).not.toHaveBeenCalled();
  expect(test.request.mock.calls.map(([input]) => input.action)).not.toContain('prepare');
  expectNoWrite(test);
});

it('does not import another school student’s local marker into a server miss', async () => {
  await saveNativeTronClassPending(owner, studentKey, homework.courseId, homework.id, operationId);
  const otherStudent = 'd'.repeat(64);
  const test = fixture({ student: otherStudent });
  await ready(test.view);
  expect(test.lookup).toHaveBeenCalledTimes(1);
  expect(test.reconcile).not.toHaveBeenCalled();
  expect(await pending()).toBe(operationId);
  expect(await readNativeTronClassPending(owner, otherStudent, homework.courseId, homework.id)).toBeNull();
  expectNoWrite(test);
});

it.each([null, operationId])('keeps an operation reserved locally while the server lookup was in flight: %s', async remoteId => {
  let finish!: (value: unknown) => void;
  const test = fixture({ lookup: () => new Promise(resolve => { finish = resolve; }) });
  await waitFor(() => expect(test.lookup).toHaveBeenCalledTimes(1));
  await saveNativeTronClassPending(owner, studentKey, homework.courseId, homework.id, otherOperation);
  await act(async () => { finish(recoveryReply(remoteId)); });
  await ready(test.view, CHECK_RESULT);
  expect(test.view.getByText(`操作編號：${otherOperation}`)).toBeTruthy();
  expect(await pending()).toBe(otherOperation);
  expect(test.reconcile).not.toHaveBeenCalled();
  fireEvent.press(test.view.getByRole('button', { name: CHECK_RESULT }));
  await waitFor(() => expect(test.reconcile).toHaveBeenCalledWith({ action: 'reconcile', operationId: otherOperation, revision }));
  expectNoWrite(test);
});

it('retains a recovered server operation in memory if its device marker cannot be saved', async () => {
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('device storage unavailable'));
  const test = fixture({ lookup: async () => recoveryReply(operationId) });
  await ready(test.view, CHECK_RESULT);
  expect(test.view.getByText('已找回原操作，但裝置未能保留查證編號。請先查詢原送出結果；重新開啟後可再次找回。')).toBeTruthy();
  expect(await pending()).toBeNull();
  fireEvent.press(test.view.getByRole('button', { name: CHECK_RESULT }));
  await waitFor(() => expect(test.reconcile).toHaveBeenCalledWith({ action: 'reconcile', operationId, revision }));
  expect(test.view.queryByLabelText('作業內容')).toBeNull();
  expectNoWrite(test);
});

it('keeps server-confirmed recovery available for an older binding without a local student key', async () => {
  const test = fixture({ student: null, lookup: async () => recoveryReply(operationId), canSubmit: true });
  await ready(test.view, CHECK_RESULT);
  expect(await pending()).toBeNull();
  expect(test.view.queryByRole('button', { name: '確認繳交' })).toBeNull();
  fireEvent.press(test.view.getByRole('button', { name: CHECK_RESULT }));
  await waitFor(() => expect(test.reconcile).toHaveBeenCalledTimes(1));
  expectNoWrite(test);
});
