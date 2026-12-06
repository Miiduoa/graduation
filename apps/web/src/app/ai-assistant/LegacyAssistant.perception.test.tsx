import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentPerceptionContext } from '@/components/agentPerception/AgentPerceptionContext';
import { devicePerception, noticedMind } from '@/components/agentPerception/perception.testSupport';
import { callCampusAssistant } from '@/lib/campusAssistantClient';
import { AssistantConversation } from './LegacyAssistant';

const functions = vi.hoisted(() => ({ ready: true }));
vi.mock('@/lib/functionsUrl', async (original) => ({
  ...(await original<typeof import('@/lib/functionsUrl')>()),
  areFunctionsConfigured: () => functions.ready,
}));
vi.mock('@/lib/campusAssistantClient', async (original) => ({
  ...(await original<typeof import('@/lib/campusAssistantClient')>()),
  callCampusAssistant: vi.fn(),
}));

function renderConversation(device?: ReturnType<typeof devicePerception>) {
  return render(
    <AgentPerceptionContext.Provider value={device?.value ?? null}>
      <AssistantConversation userId="alice" localOwner="school:alice" groupId="" schoolId="pu" initialDraft="" />
    </AgentPerceptionContext.Provider>,
  );
}
async function send(text: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
}

beforeEach(() => {
  functions.ready = true;
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('carries out a reminder on this device even where the cloud assistant is not set up', async () => {
  functions.ready = false;
  const device = devicePerception(noticedMind());
  renderConversation(device);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '明天早上八點提醒我帶報告' } });
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  const log = screen.getByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(/提醒你「帶報告」/)).toBeTruthy();
  expect(within(log).getByText('提醒存在這台裝置')).toBeTruthy();
  expect(device.current().reminders.map((reminder) => reminder.text)).toEqual(['帶報告']);
  expect(callCampusAssistant).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
});

it('keeps device answers out of what is sent to the cloud assistant', async () => {
  const device = devicePerception(noticedMind());
  vi.mocked(callCampusAssistant).mockResolvedValue({ content: '雲端回覆' });
  renderConversation(device);
  await send('你注意到什麼');
  const log = screen.getByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(/線性代數作業三/, { selector: 'p' })).toBeTruthy();
  expect(callCampusAssistant).not.toHaveBeenCalled();
  await send('幫我想一個社團迎新的點子');
  await within(log).findByText('雲端回覆');
  expect(callCampusAssistant).toHaveBeenCalledTimes(1);
  const sent = vi.mocked(callCampusAssistant).mock.calls[0][0];
  expect(sent.messages).toEqual([{ role: 'user', content: '幫我想一個社團迎新的點子' }]);
  expect(JSON.stringify(sent)).not.toContain('線性代數');
});

it('answers a follow-up chip right away and leaves the draft alone', async () => {
  const device = devicePerception(noticedMind());
  renderConversation(device);
  await send('你注意到什麼');
  const log = screen.getByRole('log', { name: '對話紀錄' });
  await within(log).findByText(/線性代數作業三/, { selector: 'p' });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '還沒寫完的草稿' } });
  fireEvent.click(within(log).getByRole('button', { name: '你在留意什麼' }));
  expect(await within(log).findByText(/我現在看得到/)).toBeTruthy();
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('還沒寫完的草稿');
  expect(within(log).queryByRole('button', { name: '我現在該做什麼' })).toBeNull();
});

it('shows a receipt for what a cloud question taught the device, and takes it back on request', async () => {
  const device = devicePerception(noticedMind());
  vi.mocked(callCampusAssistant).mockResolvedValue({ content: '雲端回覆' });
  renderConversation(device);
  await send('我比較喜歡早上讀書。幫我想一個社團迎新的點子');
  await screen.findByText('雲端回覆');
  expect(screen.getByText(/已記在這台裝置：.*早上讀書/)).toBeTruthy();
  // The button names what it takes back, since a conversation can hold several of them.
  fireEvent.click(screen.getByRole('button', { name: /^不要記這個：.*早上讀書/ }));
  expect(device.current().memories).toEqual([]);
  expect(await screen.findByText('已取消，這件事不會被記住。')).toBeTruthy();
});

it('keeps reading what the device noticed to the student view', async () => {
  functions.ready = false;
  const device = devicePerception(noticedMind());
  render(
    <AgentPerceptionContext.Provider value={device.value}>
      <AssistantConversation userId="alice" localOwner="school:alice" groupId="" schoolId="pu" initialDraft="" taskProfile="teacher" />
    </AgentPerceptionContext.Provider>,
  );
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '你注意到什麼' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  expect(device.ask).not.toHaveBeenCalled();
  // A reminder is the user's own instruction and works in every role.
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '明天早上八點提醒我開會' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  expect(await screen.findByText(/提醒你「開會」/)).toBeTruthy();
});

it('changes nothing where the attention layer is not mounted', async () => {
  vi.mocked(callCampusAssistant).mockResolvedValue({ content: '雲端回覆' });
  renderConversation();
  await send('明天早上八點提醒我帶報告');
  await screen.findByText('雲端回覆');
  expect(callCampusAssistant).toHaveBeenCalledTimes(1);
});
