import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AgentAwarenessEditor } from '../components/AgentAwarenessSettings';
import { applyTheme } from '../ui/theme';
import { awarenessAccount, awarenessDeferred, awarenessSnapshot } from './agentAwarenessFixtures';
import type { NativeAgentAwarenessClient } from '../services/agentAwareness';
import { NuniError } from '@campus/shared/src/nuni';

jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => null }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
function setup() {
  const client = { scope: { accountId: awarenessAccount, schoolId: 'pu' }, read: jest.fn().mockResolvedValue(awarenessSnapshot()),
    mutate: jest.fn().mockResolvedValue(awarenessSnapshot({ revision: 2 })) } satisfies NativeAgentAwarenessClient;
  return client;
}
beforeEach(() => { jest.clearAllMocks(); applyTheme('light'); });
async function screen(client = setup()) {
  const view = render(<AgentAwarenessEditor client={client} />);
  await act(async () => undefined);
  return { view, client };
}
test('initial failure cannot save defaults, and retry reads the actual server values', async () => {
  const api = setup(); api.read.mockRejectedValueOnce(new Error('offline'));
  const { view } = await screen(api);
  expect(view.queryByText('儲存助理設定')).toBeNull();
  expect(api.mutate).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('重新讀取助理資料')));
  expect(view.getByLabelText('開啟持續留意').props.value).toBe(false);
  expect(view.getAllByText('尚未連線')).toHaveLength(4);
});
test('failed CAS preserves edits; refreshed settings merge only fields this device changed', async () => {
  const api = setup();
  api.mutate.mockRejectedValueOnce(new NuniError(409, 'AGENT_AWARENESS_REVISION_CONFLICT'));
  const { view } = await screen(api);
  fireEvent(view.getByLabelText('開啟持續留意'), 'valueChange', true);
  await act(async () => fireEvent.press(view.getByText('儲存助理設定')));
  expect(view.getByLabelText('開啟持續留意').props.value).toBe(true);
  expect(view.getByText(/其他裝置已更新/)).toBeTruthy();
  expect(view.queryByText('已保存到帳號，其他裝置重新讀取後即可同步。')).toBeNull();
  const remote = awarenessSnapshot({ revision: 8 }); remote.preferences.quietHours.end = '09:00';
  api.read.mockResolvedValueOnce(remote);
  await act(async () => fireEvent.press(view.getByText('重新讀取助理資料')));
  expect(view.getByLabelText('開啟持續留意').props.value).toBe(true);
  expect(view.getByLabelText('助理免打擾結束').props.value).toBe('09:00');
  await act(async () => fireEvent.press(view.getByText('儲存助理設定')));
  expect(api.mutate.mock.calls[1][0].revision).toBe(8);
  expect(api.mutate.mock.calls[1][1].preferences).toMatchObject({ enabled: true, quietHours: { end: '09:00' } });
});
test('lost memory receipt keeps its text and stable ID for reconciliation instead of claiming success', async () => {
  const api = setup(); api.mutate.mockRejectedValue(new Error('response lost'));
  const { view } = await screen(api);
  fireEvent.changeText(view.getByLabelText('助理記憶內容'), '專題展示前先檢查資料來源');
  await act(async () => fireEvent.press(view.getByText('新增這筆記憶')));
  expect(view.getByLabelText('助理記憶內容').props.value).toBe('專題展示前先檢查資料來源');
  expect(view.getByText(/尚未確認這次變更已完成/)).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('新增這筆記憶')));
  expect(api.mutate.mock.calls[0][1].memory.id).toBe(api.mutate.mock.calls[1][1].memory.id);
});
test('memory clear is explicit and sends only its current scoped CAS command', async () => {
  const api = setup(); const now = new Date().toISOString();
  api.read.mockResolvedValueOnce(awarenessSnapshot({ memories: [{ id: 'mem_1', kind: 'note', text: '我的筆記', createdAt: now, updatedAt: now, expiresAt: null }] }));
  const { view } = await screen(api);
  fireEvent.press(view.getByText('清除全部記憶'));
  expect(api.mutate).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認清除全部記憶')));
  expect(api.mutate).toHaveBeenCalledWith(expect.objectContaining({ accountId: awarenessAccount, schoolId: 'pu', revision: 1 }),
    { type: 'memory.clear' }, expect.any(AbortSignal));
  expect(view.getByText('尚未保存記憶。')).toBeTruthy();
});
test('unmount aborts an old read and cannot publish its private memory into a new editor', async () => {
  const api = setup(); const pending = awarenessDeferred<ReturnType<typeof awarenessSnapshot>>();
  api.read.mockReturnValueOnce(pending.promise);
  const old = render(<AgentAwarenessEditor client={api} />);
  const signal = api.read.mock.calls[0][0] as AbortSignal;
  old.unmount(); expect(signal.aborted).toBe(true);
  const fresh = await screen();
  await act(async () => pending.resolve(awarenessSnapshot({ memories: [{ id: 'mem_private', kind: 'note', text: 'OLD ACCOUNT PRIVATE',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: null }] })));
  expect(fresh.view.queryByText(/OLD ACCOUNT PRIVATE/)).toBeNull();
});
