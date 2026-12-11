import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentAwarenessMutation, AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { AgentMemorySettings, mergeAgentAwarenessPreferences } from './AgentMemorySettings';
import { awarenessAlice as alice, awarenessBob as bob, awarenessDeferred as deferred, awarenessJson as json, awarenessSnapshot as snapshot } from '@/lib/agentAwareness.testSupport';

const identity = vi.hoisted(() => ({ accountId: '', context: '', schoolId: 'pu', loading: false }));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({ session: identity.accountId
  ? { platformAccountId: identity.accountId, context: identity.context } : null,
  loading: identity.loading, pendingLogout: false, error: '', refresh: vi.fn(), logout: vi.fn() }) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({ useCampusBrowseContext: () => ({
  status: identity.schoolId ? 'ready' : 'unselected', schoolId: identity.schoolId || null,
}) }));

let stored: AgentAwarenessSnapshot;
let mutations: AgentAwarenessMutation[];
let fetcher: ReturnType<typeof vi.fn>;
const enabled = () => screen.getByRole('switch', { name: '在伺服器持續留意' }) as HTMLInputElement;
async function ready() { await waitFor(() => expect(enabled().disabled).toBe(false)); }
function open(title: string) { fireEvent.click(screen.getByText(title, { selector: 'summary' })); }
async function server(_url: string, init: RequestInit): Promise<Response> {
  if (init.method === 'GET') return json(stored);
  const input = JSON.parse(String(init.body)) as AgentAwarenessMutation;
  mutations.push(input);
  if (input.expectedRevision !== stored.revision) return json({ error: 'AGENT_AWARENESS_REVISION_CONFLICT' }, 409);
  const command = input.command;
  stored = { ...stored, revision: stored.revision + 1 };
  if (command.type === 'preferences.update') stored.preferences = command.preferences;
  if (command.type === 'memory.upsert') stored.memories = [...stored.memories.filter(item => item.id !== command.memory.id),
    { ...command.memory, createdAt: stored.serverTime, updatedAt: stored.serverTime }];
  if (command.type === 'memory.delete') stored.memories = stored.memories.filter(item => item.id !== command.id);
  if (command.type === 'memory.clear') stored.memories = [];
  if (command.type === 'notification.read' || command.type === 'notification.dismiss') stored.notifications = stored.notifications.map(item => item.id === command.id
    ? { ...item, state: command.type === 'notification.read' ? 'read' : 'dismissed' } : item);
  return json(stored);
}
beforeEach(() => {
  window.history.replaceState({}, '', '/settings?section=assistant');
  identity.accountId = alice.accountId; identity.context = alice.context; identity.schoolId = alice.schoolId; identity.loading = false;
  stored = snapshot(); mutations = [];
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  fetcher = vi.fn(server); vi.stubGlobal('fetch', fetcher); localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('loads a compact collapsed editor and persists scope-specific settings only after save', async () => {
  render(<AgentMemorySettings />); await ready();
  expect(Array.from(document.querySelectorAll('details')).every(section => !section.open)).toBe(true);
  open('資料來源與提醒方式');
  const sourceSection = screen.getByText('資料來源與提醒方式', { selector: 'summary' }).closest('details');
  fireEvent.click(enabled());
  expect(mutations).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶與提醒設定' }));
  await screen.findByText('記憶與提醒設定已同步至帳號。');
  expect(mutations).toEqual([{ schoolId: 'pu', expectedRevision: 0, command: { type: 'preferences.update', preferences: { ...snapshot().preferences, enabled: false } } }]);
  expect(stored.preferences.enabled).toBe(false);
  await ready();
  expect(screen.getByText('資料來源與提醒方式', { selector: 'summary' }).closest('details')).toBe(sourceSection);
  expect(sourceSection?.open).toBe(true);
});

it('opens the requested cloud memory only after its account read resolves, preserving the campus and making no writes', async () => {
  window.history.replaceState({}, '', '/settings?section=assistant&schoolId=pu#agent-memory-settings');
  const pendingRead = deferred<Response>();
  fetcher.mockImplementationOnce(() => pendingRead.promise);
  render(<AgentMemorySettings />);
  expect(document.getElementById('agent-memory-settings')).toBeNull();
  await act(async () => pendingRead.resolve(json(stored)));
  await ready();
  const memory = document.getElementById('agent-memory-settings') as HTMLDetailsElement;
  expect(memory.open).toBe(true);
  expect(document.activeElement).toBe(memory);
  expect(screen.getByText('資料來源與提醒方式', { selector: 'summary' }).closest('details')?.open).toBe(false);
  expect(new URL(window.location.href).searchParams.get('schoolId')).toBe('pu');
  expect(mutations).toEqual([]);
});

it('preserves a conflicting draft and merges only locally changed fields before a new save', async () => {
  render(<AgentMemorySettings />); await ready(); fireEvent.click(enabled());
  stored = { ...stored, revision: 1, preferences: { ...stored.preferences, frequency: 'daily' } };
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶與提醒設定' }));
  await screen.findByRole('alert');
  expect(enabled().checked).toBe(false);
  expect(enabled().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '讀取最新版本並保留變更' }));
  await ready();
  expect(enabled().checked).toBe(false);
  open('資料來源與提醒方式');
  expect((screen.getByLabelText('提醒頻率') as HTMLSelectElement).value).toBe('daily');
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶與提醒設定' }));
  await screen.findByText('記憶與提醒設定已同步至帳號。');
  expect(mutations[1].expectedRevision).toBe(1);
  expect(stored.preferences).toMatchObject({ enabled: false, frequency: 'daily' });
});

it('stores a new memory with a stable id, modifies that id, and clears only after explicit confirmation', async () => {
  render(<AgentMemorySettings />); await ready(); open('記住的事 · 1');
  fireEvent.click(screen.getByRole('button', { name: '新增記憶' }));
  fireEvent.change(screen.getByLabelText('記憶內容'), { target: { value: '週三下午不安排讀書' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶' }));
  await screen.findByText('記憶已儲存，其他裝置可讀取。');
  await ready();
  const saved = stored.memories.find(item => item.text === '週三下午不安排讀書')!;
  fireEvent.click(screen.getByRole('button', { name: '修改記憶：週三下午不安排讀書' }));
  fireEvent.change(screen.getByLabelText('記憶內容'), { target: { value: '週三下午安排社團活動' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶' }));
  await waitFor(() => expect(stored.memories.find(item => item.id === saved.id)?.text).toBe('週三下午安排社團活動'));
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '清除全部記憶' }));
  expect(stored.memories).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '確認清除全部記憶' }));
  await screen.findByText('帳號中的記憶已清除。');
  expect(stored.memories).toEqual([]);
  expect(mutations.filter(input => input.command.type === 'memory.upsert').map(input => input.command.type === 'memory.upsert' && input.command.memory.id)).toEqual([saved.id, saved.id]);
});

it('does not resurrect an existing memory deleted by another device while its editor was open', async () => {
  render(<AgentMemorySettings />); await ready(); open('記住的事 · 1');
  fireEvent.click(screen.getByRole('button', { name: '修改記憶：重要作業提早一天提醒' }));
  fireEvent.change(screen.getByLabelText('記憶內容'), { target: { value: '我的未儲存變更' } });
  stored = { ...stored, revision: 1, memories: [] };
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: '讀取最新版本並保留變更' }));
  await screen.findByText('這筆記憶已在其他裝置移除；你的草稿仍保留，可另存為新記憶。');
  expect((screen.getByLabelText('記憶內容') as HTMLTextAreaElement).value).toBe('我的未儲存變更');
  expect(screen.queryByRole('button', { name: '儲存記憶' })).toBeNull();
  expect(stored.memories).toEqual([]);
  expect(mutations).toHaveLength(1);
});

it('hides previous-account memory and ignores an old save response after switching identities', async () => {
  const pending = deferred<Response>();
  fetcher.mockImplementation((url: string, init: RequestInit) => init.method === 'POST' ? pending.promise : server(url, init));
  const view = render(<AgentMemorySettings />); await ready(); fireEvent.click(enabled());
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶與提醒設定' }));
  const oldResult = { ...snapshot(), revision: 1, preferences: { ...snapshot().preferences, enabled: false } };
  identity.accountId = bob.accountId; identity.context = bob.context;
  stored = { ...snapshot(bob), memories: [] };
  view.rerender(<AgentMemorySettings />); await ready();
  await act(async () => pending.resolve(json(oldResult)));
  expect(enabled().checked).toBe(true);
  expect(screen.queryByText('重要作業提早一天提醒')).toBeNull();
  expect(screen.queryByText('記憶與提醒設定已同步至帳號。')).toBeNull();
  expect(localStorage.length).toBe(0);
});

it('does not infer source authorization from an enabled preference or claim unknown work completed', async () => {
  stored.preferences.sources.tronclass = true;
  stored.sources[0] = { source: 'coursework', status: 'unavailable', coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0, message: null };
  stored.observations[0].state = 'unknown';
  render(<AgentMemorySettings />); await ready(); open('資料來源與提醒方式');
  expect(screen.getByText('尚未連線或授權')).toBeTruthy();
  expect(screen.getByText('暫時無法讀取')).toBeTruthy();
  expect(screen.queryByText(/全部.*完成/)).toBeNull();
});

it('records reminder acknowledgement against the original notification id and campus', async () => {
  render(<AgentMemorySettings />); await ready(); open('助理提醒 · 1');
  expect(screen.getByRole('link', { name: '查看來源' }).getAttribute('href')).toContain('?schoolId=pu#assignment-task-1');
  fireEvent.click(screen.getByRole('button', { name: '標記已讀' }));
  await screen.findByText('提醒狀態已更新。');
  expect(mutations[0]).toEqual({ schoolId: 'pu', expectedRevision: 0, command: { type: 'notification.read', id: 'notice-1' } });
  expect(stored.notifications[0].state).toBe('read');
});

it('does not request private state for a guest or an unselected campus', async () => {
  identity.accountId = ''; const view = render(<AgentMemorySettings />);
  expect(screen.getByRole('link', { name: '登入後管理跨裝置記憶' })).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  identity.accountId = alice.accountId; identity.schoolId = '';
  view.rerender(<AgentMemorySettings />);
  expect(screen.getByText('先選擇校園，再管理這個校園的記憶與提醒。')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('hides an unsaved private memory draft when account authority is lost', async () => {
  render(<AgentMemorySettings />); await ready(); open('記住的事 · 1');
  fireEvent.click(screen.getByRole('button', { name: '修改記憶：重要作業提早一天提醒' }));
  fireEvent.change(screen.getByLabelText('記憶內容'), { target: { value: '尚未儲存的私人備註' } });
  fetcher.mockImplementation(async () => json({ error: 'SESSION_CHANGED' }, 409));
  fireEvent.click(screen.getByRole('button', { name: '儲存記憶' }));
  await screen.findByRole('alert');
  expect(screen.queryByLabelText('記憶內容')).toBeNull();
  expect(screen.queryByText('重要作業提早一天提醒')).toBeNull();
  expect(screen.queryByDisplayValue('尚未儲存的私人備註')).toBeNull();
  fetcher.mockImplementation(server);
  fireEvent.click(screen.getByRole('button', { name: '讀取最新版本並保留變更' }));
  await ready();
  expect((screen.getByLabelText('記憶內容') as HTMLTextAreaElement).value).toBe('尚未儲存的私人備註');
});

it('merges source and quiet-hour fields without replacing unrelated changes from another device', () => {
  const base = snapshot().preferences;
  const draft = { ...base, sources: { ...base.sources, announcements: true }, quietHours: { ...base.quietHours, start: '21:30' } };
  const remote = { ...base, frequency: 'hourly' as const, sources: { ...base.sources, tronclass: true }, quietHours: { ...base.quietHours, end: '09:00' } };
  expect(mergeAgentAwarenessPreferences(base, draft, remote)).toEqual({ ...remote,
    sources: { ...remote.sources, announcements: true }, quietHours: { ...remote.quietHours, start: '21:30' } });
});
