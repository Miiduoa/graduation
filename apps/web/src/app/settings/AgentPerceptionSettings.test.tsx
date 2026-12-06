import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { analyzeAgentUtterance, answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import { AGENT_INSIGHT_GROUPS } from '@campus/shared/src/agentInsights';
import { rememberInAgentMind, type AgentMindState } from '@campus/shared/src/agentMind';
import { AgentPerceptionContext, type AgentPerceptionValue } from '@/components/agentPerception/AgentPerceptionContext';
import { devicePerception, noticedMind } from '@/components/agentPerception/perception.testSupport';
import { AgentPerceptionSettings } from './AgentPerceptionSettings';

afterEach(() => { cleanup(); });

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

it('says plainly where the data lives and that nothing is reminded once the browser is closed', () => {
  renderSettings(devicePerception(noticedMind()).value);
  const panel = screen.getByRole('region', { name: '這台裝置上的持續留意' });
  expect(within(panel).getByText(/內容只存在這台裝置，不會上傳；瀏覽器關閉後不會提醒。/)).toBeTruthy();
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
  fireEvent.click(screen.getByRole('button', { name: `取消提醒：${reminder.text}` }));
  expect(device.value.cancelReminders).toHaveBeenLastCalledWith([reminder.id]);
  expect(screen.getByText('1 個留意・1 個提醒')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部忘記' }));
  expect(device.forget).toHaveBeenLastCalledWith('all');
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
