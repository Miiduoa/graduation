import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NativeAssignmentComposer } from '../screens/NativeAssignmentComposer';
import { NativeAssistantControls } from '../screens/NativeAssistantControls';
import { NativeAssistantReply } from '../screens/NativeAssistantReply';
import type { NativeAssistantCard, NativeAssistantReply as Reply, NativeAssistantTask, NativeAssistantV2Client,
  NativeAssignmentDraft } from '../services/nativeAssistantV2';
import { assignmentArgs, assignmentCard, assignmentTargets, calendarReceipt, nativeAccount, nativeCard } from './helpers/nativeAssistantFixtures';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const draft = (): NativeAssignmentDraft => ({ read: { ...assignmentTargets, version: 1 }, body: assignmentArgs.body });
const reply: Reply = { answer: '核對作業與原文', cards: [{ ...assignmentCard, tool: 'propose_assignment_submission', conversationId: 'scope-a' }], dataRead: true };
function fixture() {
  let active = true;
  const previewAssignment = jest.fn(async () => reply), perform = jest.fn(), capability = jest.fn(async () => ({ ready: true, writesEnabled: true }));
  const client = { scope: { accountId: nativeAccount, schoolId: 'pu' }, isCurrent: () => active,
    isIssued: () => true, previewAssignment, perform, capability } as unknown as NativeAssistantV2Client;
  return { client, previewAssignment, perform, capability, expire: () => { active = false; } };
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

test('cancelled preparation keeps the literal draft and an old callback cannot release a newer preparation', async () => {
  const f = fixture(), first = deferred<Reply>(), second = deferred<Reply>();
  f.previewAssignment.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const onBusy = jest.fn(), onReply = jest.fn();
  const view = render(<NativeAssignmentComposer draft={draft()} client={f.client} disabled={false} onBusy={onBusy} onReply={onReply} />);
  fireEvent.press(view.getByRole('button', { name: '核對作業與原文' }));
  fireEvent.press(view.getByRole('button', { name: '停止準備並保留草稿' }));
  expect(view.getByLabelText('要繳交的作業原文').props.value).toBe(assignmentArgs.body);
  fireEvent.press(view.getByRole('button', { name: '核對作業與原文' }));
  expect(onBusy.mock.calls.map(call => call[0])).toEqual([true, false, true]);
  await act(async () => first.resolve(reply));
  expect(onReply).not.toHaveBeenCalled();
  expect(onBusy.mock.calls.map(call => call[0])).toEqual([true, false, true]);
  expect(view.getByRole('button', { name: '停止準備並保留草稿' })).toBeTruthy();
  await act(async () => second.resolve(reply));
  expect(onReply).toHaveBeenCalledTimes(1);
  expect(onBusy.mock.calls.map(call => call[0])).toEqual([true, false, true, false]);
});

test('same-frame scope invalidation hides the private draft and drops its late reply', async () => {
  const f = fixture(), pending = deferred<Reply>(), original = draft(), onReply = jest.fn(), onBusy = jest.fn();
  f.previewAssignment.mockReturnValueOnce(pending.promise);
  const view = render(<NativeAssignmentComposer draft={original} client={f.client} disabled={false} onBusy={onBusy} onReply={onReply} />);
  fireEvent.press(view.getByRole('button', { name: '核對作業與原文' }));
  f.expire();
  view.rerender(<NativeAssignmentComposer draft={original} client={f.client} disabled={false} onBusy={onBusy} onReply={onReply} />);
  expect(view.queryByLabelText('要繳交的作業原文')).toBeNull();
  await act(async () => pending.resolve(reply));
  expect(onReply).not.toHaveBeenCalled();
  expect(onBusy).toHaveBeenCalledTimes(1);
});

test('an over-limit paste is retained in full and cannot preview a silently truncated original', () => {
  const f = fixture(), onReply = jest.fn();
  const view = render(<NativeAssignmentComposer draft={draft()} client={f.client} disabled={false} onBusy={jest.fn()} onReply={onReply} />);
  const body = '開頭\n\t  保留縮排\n\n' + '文'.repeat(8001);
  fireEvent.changeText(view.getByLabelText('要繳交的作業原文'), body);
  expect(view.getByLabelText('要繳交的作業原文').props.value).toBe(body);
  expect(view.getByRole('button', { name: '核對作業與原文' })).toBeDisabled();
  expect(view.getByText(/原文超過 8,000 字/)).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '核對作業與原文' }));
  expect(f.previewAssignment).not.toHaveBeenCalled();
});

test('collapsing the preparation returns the full text and chosen target to the owning conversation', () => {
  const f = fixture(), onDismiss = jest.fn();
  const view = render(<NativeAssignmentComposer draft={draft()} client={f.client} disabled={false}
    onBusy={jest.fn()} onReply={jest.fn()} onDismiss={onDismiss} />);
  const text = '段落一\n\n\t  原有縮排\n段落二';
  fireEvent.changeText(view.getByLabelText('要繳交的作業原文'), text);
  fireEvent.press(view.getByRole('button', { name: '收起作業草稿' }));
  expect(onDismiss).toHaveBeenCalledWith(text, '資料庫／期末報告');
});

test.each(['unknown', 'absent', 'conflict'] as const)('%s cards offer only read-only reconciliation, not cancel or confirm', async state => {
  const f = fixture();
  const card = { ...assignmentCard, tool: 'propose_assignment_submission', conversationId: 'scope-a' } as NativeAssistantCard;
  f.perform.mockResolvedValue({ card, state, message: '尚未核對' });
  const view = render(<NativeAssistantReply client={f.client} recovered={[{ card, state }]} disabled={false}
    navigation={undefined} onBusy={jest.fn()} />);
  expect(view.queryByRole('button', { name: '取消原提議' })).toBeNull();
  expect(view.queryByRole('button', { name: '取消這筆提議' })).toBeNull();
  expect(view.queryByRole('button', { name: '確認繳交這段原文' })).toBeNull();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對原操作' })));
  expect(f.perform).toHaveBeenCalledWith('reconcile', card);
});

test('an invalidated result hides private text and receipts synchronously', () => {
  const f = fixture();
  const view = render(<NativeAssistantReply client={f.client} reply={reply} disabled={false} navigation={undefined} onBusy={jest.fn()} />);
  expect(view.getByText(assignmentArgs.body)).toBeTruthy();
  f.expire();
  view.rerender(<NativeAssistantReply client={f.client} reply={reply} disabled={false} navigation={undefined} onBusy={jest.fn()} />);
  expect(view.queryByText(assignmentArgs.body)).toBeNull();
});

test('a late capability reply cannot opt a changed session into cloud processing', async () => {
  const f = fixture(), pending = deferred<{ ready: boolean; writesEnabled: boolean }>(), onConsent = jest.fn();
  f.capability.mockReturnValueOnce(pending.promise);
  const view = render(<NativeAssistantControls client={f.client} consent={false} disabled={false} onConsent={onConsent} />);
  fireEvent.press(view.getByRole('button', { name: '使用雲端助理' }));
  fireEvent.press(view.getByRole('button', { name: '同意並使用雲端助理' }));
  f.expire();
  view.rerender(<NativeAssistantControls client={f.client} consent={false} disabled={false} onConsent={onConsent} />);
  await act(async () => pending.resolve({ ready: true, writesEnabled: true }));
  expect(onConsent).not.toHaveBeenCalled();
  expect(view.queryByText('先確認資料使用')).toBeNull();
});

test('cloud success with a failed local mirror keeps a warning and opens the cloud service, not a missing local row', async () => {
  const f = fixture();
  const card = { ...nativeCard, tool: 'propose_personal_event', conversationId: 'scope-a' } as NativeAssistantCard;
  const task: NativeAssistantTask = { card, state: 'verified', receipt: calendarReceipt(), local: 'unavailable' };
  const navigation = { navigate: jest.fn(), getState: () => ({ routeNames: ['PersonalCalendar'] }) };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<NativeAssistantReply client={f.client} recovered={[task]} disabled={false} navigation={navigation} onBusy={jest.fn()} />);
  expect(view.getByText('手機行事曆尚未同步')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '查看雲端行事曆 ↗' })));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/calendar?schoolId=pu');
  expect(navigation.navigate).not.toHaveBeenCalled();
  open.mockRestore();
});
