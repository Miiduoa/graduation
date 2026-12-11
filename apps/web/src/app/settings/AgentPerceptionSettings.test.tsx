import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { analyzeAgentUtterance, answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import { AGENT_INSIGHT_GROUPS } from '@campus/shared/src/agentInsights';
import { rememberInAgentMind, type AgentMindState } from '@campus/shared/src/agentMind';
import { AgentPerceptionContext, type AgentPerceptionValue } from '@/components/agentPerception/AgentPerceptionContext';
import { devicePerception, noticedMind } from '@/components/agentPerception/perception.testSupport';
import { AgentPerceptionSettings } from './AgentPerceptionSettings';

afterEach(() => { cleanup(); window.history.replaceState({}, '', '/'); });

/** A mind the user has already taught: one memory, one standing watch, one reminder. */
function taughtMind(patch: Partial<AgentMindState['settings']> = {}): AgentMindState {
  const now = Date.now();
  let mind = rememberInAgentMind(noticedMind(patch), analyzeAgentUtterance('我比較喜歡早上讀書').candidates[0], 'learned', now).state;
  for (const sentence of ['幫我留意獎學金的公告', '明天早上八點提醒我帶報告']) {
    const intent = parseAgentAsk(sentence, now);
    if (!intent) throw new Error('The engine no longer understands: ' + sentence);
    mind = answerAgentAsk(mind, intent, now).state;
  }
  return mind;
}
function renderSettings(value: AgentPerceptionValue | null) {
  return render(
    <AgentPerceptionContext.Provider value={value}>
      <AgentPerceptionSettings />
    </AgentPerceptionContext.Provider>,
  );
}
const switchFor = (name: string | RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

it('renders nothing where the attention layer is not mounted or has not looked yet', () => {
  const first = renderSettings(null);
  expect(first.container.innerHTML).toBe('');
  first.unmount();
  const device = devicePerception(noticedMind());
  const waiting = renderSettings({ ...device.value, ready: false, state: null });
  expect(waiting.container.innerHTML).toBe('');
});

it('opens and focuses the requested memory panel when the device scope becomes ready without changing preferences', async () => {
  window.history.replaceState({}, '', '/settings?section=assistant#agent-perception-memory');
  const device = devicePerception(taughtMind());
  const view = renderSettings({ ...device.value, ready: false, state: null });
  expect(document.getElementById('agent-perception-memory')).toBeNull();
  view.rerender(
    <AgentPerceptionContext.Provider value={device.value}>
      <AgentPerceptionSettings />
    </AgentPerceptionContext.Provider>,
  );
  const memory = document.getElementById('agent-perception-memory') as HTMLDetailsElement;
  await waitFor(() => expect(memory.open).toBe(true));
  expect(document.activeElement).toBe(memory);
  expect(device.value.updateSettings).not.toHaveBeenCalled();
  expect(device.value.forget).not.toHaveBeenCalled();
});

it('says plainly where the data lives and that nothing is reminded once the browser is closed', () => {
  renderSettings(devicePerception(noticedMind()).value);
  const panel = screen.getByRole('region', { name: '這台裝置上的持續留意' });
  expect(within(panel).getByText('這份資料存在哪裡')).toBeTruthy();
  expect(within(panel).getByText(/內容只保存在這個瀏覽器本機；關閉分頁後就不再提醒。/)).toBeTruthy();
  expect(within(panel).getByText('正在留意 2 種資料')).toBeTruthy();
  expect(panel.textContent).not.toMatch(/為你推薦|智慧|AI 幫你/);
});

it('turns the whole thing, and each way of being told, on and off', () => {
  const device = devicePerception(noticedMind());
  renderSettings(device.value);
  fireEvent.click(switchFor(/^持續留意/));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ enabled: false });
  fireEvent.click(switchFor(/^在畫面上先告訴我/));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ nudge: false });
  fireEvent.click(switchFor(/^從對話記住我說的事/));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ learn: false });
  fireEvent.click(switchFor(/^記錄我常用的功能/));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ activity: false });
  fireEvent.change(screen.getByLabelText('上課或活動前幾分鐘提醒'), { target: { value: '30' } });
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ leadMinutes: 30 });
});

it('keeps the quiet hours as a whole when one end changes, and ignores a half-typed time', () => {
  const device = devicePerception(noticedMind({ quiet: { enabled: true, start: '23:00', end: '07:00' } }));
  renderSettings(device.value);
  fireEvent.change(screen.getByLabelText('開始'), { target: { value: '22:30' } });
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ quiet: { enabled: true, start: '22:30', end: '07:00' } });
  vi.mocked(device.value.updateSettings).mockClear();
  fireEvent.change(screen.getByLabelText('結束'), { target: { value: '' } });
  expect(device.value.updateSettings).not.toHaveBeenCalled();
});

it('lists every kind of proactive note exactly once and mutes a whole group together', () => {
  const device = devicePerception(noticedMind());
  renderSettings(device.value);
  for (const group of AGENT_INSIGHT_GROUPS) expect(switchFor(new RegExp('^' + group.label)).checked).toBe(true);
  const coursework = AGENT_INSIGHT_GROUPS.find((group) => group.id === 'coursework')!;
  fireEvent.click(switchFor(new RegExp('^' + coursework.label)));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ mutedKinds: [...coursework.kinds] });
});

it('un-mutes only the kinds of the group that was switched back on', () => {
  const [first, second] = AGENT_INSIGHT_GROUPS;
  const device = devicePerception(noticedMind({ mutedKinds: [...first.kinds, ...second.kinds] }));
  renderSettings(device.value);
  expect(switchFor(new RegExp('^' + first.label)).checked).toBe(false);
  fireEvent.click(switchFor(new RegExp('^' + first.label)));
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ mutedKinds: [...second.kinds] });
});

it('asks the browser before turning system notifications on, and explains a refusal', async () => {
  const device = devicePerception(noticedMind());
  const request = vi.fn(async () => 'denied' as const);
  renderSettings({ ...device.value, requestSystemNotifications: request });
  const toggle = switchFor(/^分頁在背景時用系統通知/);
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);
  expect(request).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('瀏覽器沒有允許通知，所以系統通知維持關閉。')).toBeTruthy();
  expect(device.value.updateSettings).not.toHaveBeenCalled();
});

it('shows the switch as off, and locked, while the browser blocks notifications', () => {
  const device = devicePerception(noticedMind({ systemNotify: true }));
  renderSettings({ ...device.value, notificationPermission: 'denied' });
  const toggle = switchFor(/^分頁在背景時用系統通知/);
  expect(toggle.checked).toBe(false);
  expect(toggle.disabled).toBe(true);
  expect(screen.getByText(/瀏覽器目前封鎖了這個網站的通知/)).toBeTruthy();
});

it('turns system notifications off without asking the browser again', () => {
  const device = devicePerception(noticedMind({ systemNotify: true }));
  const request = vi.fn(async () => 'granted' as const);
  renderSettings({ ...device.value, notificationPermission: 'granted', requestSystemNotifications: request });
  const toggle = switchFor(/^分頁在背景時用系統通知/);
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  expect(request).not.toHaveBeenCalled();
  expect(device.value.updateSettings).toHaveBeenLastCalledWith({ systemNotify: false });
});

it('shows what it remembers, watches and will remind, each with its own way out', () => {
  const device = devicePerception(taughtMind());
  renderSettings(device.value);
  const [memory] = device.current().memories;
  const [watch] = device.current().watches;
  const [reminder] = device.current().reminders;
  fireEvent.click(screen.getByRole('button', { name: `忘記：${memory.text}` }));
  expect(device.forget).toHaveBeenLastCalledWith([memory.id]);
  fireEvent.click(screen.getByRole('button', { name: `不再留意：${watch.text}` }));
  expect(device.value.unwatch).toHaveBeenLastCalledWith([watch.id]);
  // The name of the control says when as well: tomorrow at eight, as the reminder was asked for.
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^取消提醒：${reminder.text}，.+ 08:00$`) }));
  expect(device.value.cancelReminders).toHaveBeenLastCalledWith([reminder.id]);
  expect(screen.getByText('1 個留意・1 個提醒')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部忘記' }));
  expect(device.forget).toHaveBeenLastCalledWith('all');
});

it('words a reminder put off past midnight for the day it is read on', () => {
  // Said on Monday evening and put off for an hour late that night: by Tuesday "明天的考試" is that day's exam.
  const later = new Date('2026-12-08T00:05:00+08:00').getTime();
  const device = devicePerception({
    ...noticedMind({}, later),
    reminders: [
      { id: 'rem_00000000000000a1', text: '準備明天的考試', at: later + 25 * 60_000, repeat: null, createdAt: later - 3 * 3_600_000, doneAt: null },
      { id: 'rem_00000000000000a2', text: '明天要早起', at: later + 22 * 3_600_000, repeat: 'daily', createdAt: later - 3 * 3_600_000, doneAt: null },
    ],
  });
  renderSettings({ ...device.value, now: later });
  expect(screen.getByText('準備12/8的考試')).toBeTruthy();
  expect(screen.queryByText('準備明天的考試')).toBeNull();
  // One that repeats is worded for every day it comes on, and keeps its words.
  expect(screen.getByText('明天要早起')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 00:30' }));
  expect(device.value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000a1']);
});

it('names the control of each reminder with its time, so two that read the same are told apart', () => {
  // Both set on Monday evening, one with the date and one with 明天: by Tuesday morning they read the same.
  const set = new Date('2026-12-07T21:30:00+08:00').getTime();
  const morning = new Date('2026-12-08T06:00:00+08:00').getTime();
  const device = devicePerception({
    ...noticedMind({}, morning),
    reminders: [
      { id: 'rem_00000000000000b1', text: '準備12/8的考試', at: set + 10 * 3_600_000, repeat: null, createdAt: set, doneAt: null },
      { id: 'rem_00000000000000b2', text: '準備明天的考試', at: set + 11 * 3_600_000, repeat: null, createdAt: set, doneAt: null },
    ],
  });
  renderSettings({ ...device.value, now: morning });
  expect(screen.getAllByText('準備12/8的考試')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 07:30' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 08:30' }));
  expect(device.value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000b2']);
});

it('names the control of a reminder that repeats with its repeat, so it is told apart from one that comes once', () => {
  // The same task at the same time, once and every day: the time alone would name both controls alike.
  const monday = new Date('2026-12-07T09:55:00+08:00').getTime();
  const at = new Date('2026-12-07T18:00:00+08:00').getTime();
  const device = devicePerception({
    ...noticedMind({}, monday),
    reminders: [
      { id: 'rem_00000000000000c1', text: '吃藥', at, repeat: null, createdAt: monday - 3_600_000, doneAt: null },
      { id: 'rem_00000000000000c2', text: '吃藥', at, repeat: 'daily', createdAt: monday - 3_600_000, doneAt: null },
    ],
  });
  renderSettings({ ...device.value, now: monday });
  expect(screen.getAllByText('吃藥')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '取消提醒：吃藥，今天 18:00' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消提醒：吃藥，每天，下次今天 18:00' }));
  expect(device.value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000c2']);
});

it('erases only after a second, explicit confirmation', () => {
  const device = devicePerception(taughtMind());
  renderSettings(device.value);
  fireEvent.click(screen.getByRole('button', { name: '清除這台裝置上的留意紀錄' }));
  expect(device.value.erase).not.toHaveBeenCalled();
  expect(screen.getByText(/上面的開關設定會保留。無法復原。/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '先不要' }));
  expect(device.value.erase).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '清除這台裝置上的留意紀錄' }));
  fireEvent.click(screen.getByRole('button', { name: '確定清除' }));
  expect(device.value.erase).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '清除這台裝置上的留意紀錄' })).toBeTruthy();
});

it('keeps the taught things reachable, and reads nothing, while noticing is off', () => {
  const device = devicePerception(taughtMind({ enabled: false }));
  renderSettings(device.value);
  expect(screen.getByText('已關閉')).toBeTruthy();
  expect(screen.getByText('持續留意關閉時不讀取任何資料。')).toBeTruthy();
  expect(switchFor(/^在畫面上先告訴我/).disabled).toBe(true);
  // Learning from conversation is its own choice and stays adjustable.
  expect(switchFor(/^從對話記住我說的事/).disabled).toBe(false);
  expect(screen.getByRole('button', { name: /^忘記：/ })).toBeTruthy();
});
