import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { analyzeAgentUtterance } from '@campus/shared/src/agentAsk';
import { rememberInAgentMind } from '@campus/shared/src/agentMind';
import { AgentPerceptionContext } from '@/components/agentPerception/AgentPerceptionContext';
import { devicePerception, noticedMind } from '@/components/agentPerception/perception.testSupport';
import { answerAgentAwarenessQuestion } from '@/lib/agentAwarenessConversation';
import { Assistant } from './Assistant';

vi.mock('./Session', () => ({
  useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
    session: { context: 'a'.repeat(43), platformAccountId: 'alice' } }),
}));
const search = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search.value) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: 'pu' }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/agentAwarenessConversation', () => ({ answerAgentAwarenessQuestion: vi.fn() }));

const json = (value: object) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

function renderAssistant(device?: ReturnType<typeof devicePerception>) {
  return render(
    <AgentPerceptionContext.Provider value={device?.value ?? null}>
      <Assistant />
    </AgentPerceptionContext.Provider>,
  );
}

/** Capability says the cloud answer is available; every other call is recorded and answered by `answer`. */
function stubCloud(answer: (body: Record<string, unknown>, index: number) => object = () => ({ answer: '雲端回覆', steps: [], cards: [] })) {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('capability')) return json({ enabled: true, ready: true, version: 2 });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    return json(answer(body, bodies.length));
  }));
  return bodies;
}

async function send(text: string) {
  const question = await screen.findByLabelText('問題');
  fireEvent.change(question, { target: { value: text } });
  await waitFor(() => expect((screen.getByText('送出') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText('送出'));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(answerAgentAwarenessQuestion).mockReset();
  search.value = '';
});
afterEach(() => { vi.unstubAllGlobals(); });

it('carries out a reminder on this device without consent and without calling the cloud', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  await send('明天早上八點提醒我帶報告');
  const log = await screen.findByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(/提醒你「帶報告」/)).toBeTruthy();
  expect(within(log).getByText('提醒存在這台裝置')).toBeTruthy();
  expect(device.current().reminders.map((reminder) => reminder.text)).toEqual(['帶報告']);
  expect(bodies).toEqual([]);
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('');
});

it('lets an instruction win over the data routes that would read it as a coursework question', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('幫我留意獎學金的公告');
  const log = await screen.findByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(/我會留意/)).toBeTruthy();
  expect(device.current().watches).toHaveLength(1);
  expect(bodies).toEqual([]);
});

it('answers what it noticed from the device, with links and follow-ups that keep the draft', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  await send('你注意到什麼');
  const log = await screen.findByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(/線性代數作業三/, { selector: 'p' })).toBeTruthy();
  expect(within(log).getAllByRole('link').some((link) => link.getAttribute('href') === '/courses/la/assignments/3')).toBe(true);
  const question = screen.getByLabelText('問題');
  fireEvent.change(question, { target: { value: '還沒寫完的草稿' } });
  fireEvent.click(within(log).getByRole('button', { name: '你在留意什麼' }));
  expect(await within(log).findByText(/我現在看得到/)).toBeTruthy();
  expect((question as HTMLTextAreaElement).value).toBe('還沒寫完的草稿');
  // Follow-ups are offered on the latest answer only.
  expect(within(log).queryByRole('button', { name: '我現在該做什麼' })).toBeNull();
  expect(bodies).toEqual([]);
});

it('keeps device answers out of model history and shares only the short situation with a consented question', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  await send('你注意到什麼');
  await screen.findByText(/線性代數作業三/, { selector: 'p' });
  fireEvent.click(screen.getByRole('checkbox'));
  await send('附近餐廳有哪些');
  await screen.findByText('雲端回覆');
  expect(bodies).toHaveLength(1);
  expect(bodies[0].history).toEqual([]);
  expect(JSON.stringify(bodies[0].history)).not.toContain('線性代數');
  expect(bodies[0].situation).toEqual(expect.stringContaining('微積分'));
  expect(String(bodies[0].situation).length).toBeLessThanOrEqual(420);
  expect(screen.getByText(/這台裝置整理的目前處境摘要/)).toBeTruthy();
});

it('sends no situation while noticing is switched off', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind({ enabled: false }));
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('附近餐廳有哪些');
  await screen.findByText('雲端回覆');
  expect(bodies[0]).not.toHaveProperty('situation');
  expect(screen.queryByText(/這台裝置整理的目前處境摘要/)).toBeNull();
});

it('shows a receipt for what a cloud question taught the device, and takes it back on request', async () => {
  stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('我比較喜歡早上讀書。附近餐廳有哪些');
  await screen.findByText('雲端回覆');
  expect(screen.getByText(/已記在這台裝置：.*早上讀書/)).toBeTruthy();
  expect(device.current().memories).toHaveLength(1);
  // The button names what it takes back, since a conversation can hold several of them.
  fireEvent.click(screen.getByRole('button', { name: /^不要記這個：.*早上讀書/ }));
  expect(device.forget).toHaveBeenCalledWith([device.learn.mock.results[0].value[0].id]);
  expect(device.current().memories).toEqual([]);
  expect(await screen.findByText('已取消，這件事不會被記住。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /不要記這個/ })).toBeNull();
});

it('learns nothing from a question that never got an answer', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('capability')
    ? json({ enabled: true, ready: true, version: 2 })
    : new Response(JSON.stringify({ error: { code: 'UNAVAILABLE' } }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('我比較喜歡早上讀書。附近餐廳有哪些');
  await screen.findByRole('alert');
  expect(device.learn).not.toHaveBeenCalled();
  expect(device.current().memories).toEqual([]);
});

it('lists the device notes after the account memories and clears both stores together', async () => {
  stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我比較喜歡早上讀書').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('你明確保存的記憶：\n• 偏好：週三不排讀書');
  renderAssistant(device);
  await send('你記得我什麼');
  expect(await screen.findByText(/週三不排讀書[\s\S]*這台裝置另外記下的[\s\S]*喜歡早上讀書/)).toBeTruthy();
  expect(device.ask).not.toHaveBeenCalled();
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('已清除這個帳號與校園的全部助理記憶。');
  await send('清除全部記憶');
  expect(await screen.findByText(/已清除這個帳號與校園的全部助理記憶。[\s\S]*這台裝置上記下的也一併清除了。/)).toBeTruthy();
  expect(device.forget).toHaveBeenCalledWith('all');
  expect(device.current().memories).toEqual([]);
});

it('falls back to the device, and says so, when the account side cannot be reached', async () => {
  stubCloud();
  const device = devicePerception(noticedMind());
  vi.mocked(answerAgentAwarenessQuestion).mockRejectedValueOnce(new Error('UNAVAILABLE'));
  renderAssistant(device);
  await send('記住：我週三不排讀書');
  expect(await screen.findByText(/帳號端目前連不上，帳號記憶沒有變動；以下是這台裝置上的結果。/)).toBeTruthy();
  expect(device.current().memories.map((memory) => memory.text).join()).toContain('週三不排讀書');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('changes nothing for a sentence the device has no part in', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  const question = await screen.findByLabelText('問題');
  fireEvent.change(question, { target: { value: '附近餐廳有哪些' } });
  // Without consent there is still nobody to answer it.
  expect((screen.getByText('送出') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('送出'));
  await screen.findByText('雲端回覆');
  expect(device.ask).not.toHaveBeenCalled();
  expect(bodies).toHaveLength(1);
});

it.each([
  ['幫我在這週找時間：考過多益 800'],
  ['幫我排這幾項作業的先後順序'],
  ['幫我安排時間完成「批改期中考」'],
])('answers 「%s」 on the device for a teacher without cloud consent, instead of a dead end or the role guide', async (text) => {
  search.value = 'taskProfile=teacher';
  const bodies = stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我的目標是考過多益 800').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  renderAssistant(device);
  await send(text);
  await waitFor(() => expect(device.ask).toHaveBeenCalledWith(text));
  const reply = await device.ask.mock.results[0].value;
  expect(reply?.text).toBeTruthy();
  const log = await screen.findByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText(reply!.text.split('\n')[0], { exact: false })).toBeTruthy();
  expect(within(log).queryByText(/授課工作從你有權限的課程開始/)).toBeNull();
  expect(bodies).toEqual([]);
});

it('leaves a plan sentence to the cloud conversation for a teacher who consented', async () => {
  search.value = 'taskProfile=teacher';
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('幫我在這週找時間：寫完報告');
  await screen.findByText('雲端回覆');
  expect(device.ask).not.toHaveBeenCalled();
  expect(bodies).toHaveLength(1);
});

it('also forgets the matching note kept on this device when the account forgets a memory', async () => {
  stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我住在宿舍A棟').candidates[0], 'learned', Date.now()).state;
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我比較喜歡早上讀書').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  const kept = device.current().memories.map((memory) => memory.text);
  expect(kept.some((text) => text.includes('宿舍A棟'))).toBe(true);
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('已從你的帳號記憶中刪除這筆內容。');
  renderAssistant(device);
  await send('忘記：住在宿舍A棟');
  expect(await screen.findByText(/已從你的帳號記憶中刪除這筆內容。\s這台裝置上記下的「[^」]*宿舍A棟[^」]*」已經忘掉了。/)).toBeTruthy();
  expect(device.current().memories.map((memory) => memory.text)).toEqual(kept.filter((text) => !text.includes('宿舍A棟')));
  expect(device.ask).not.toHaveBeenCalled();
});

it('does not say "also" for the device note when the account had nothing to delete', async () => {
  stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我住在宿舍A棟').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('找不到全文相同的記憶。請說「你記得我什麼」，再指定要修改或刪除的完整內容。');
  renderAssistant(device);
  await send('忘記：住在宿舍A棟');
  const reply = await screen.findByText(/找不到全文相同的記憶/);
  expect(reply.textContent).toMatch(/這台裝置上記下的「[^」]*宿舍A棟[^」]*」已經忘掉了。$/);
  expect(reply.textContent).not.toContain('也忘掉');
  expect(device.current().memories.some((memory) => memory.text.includes('宿舍A棟'))).toBe(false);
});

it('says nothing about this device when it kept no matching note', async () => {
  stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我比較喜歡早上讀書').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('找不到全文相同的記憶。請說「你記得我什麼」，再指定要修改或刪除的完整內容。');
  renderAssistant(device);
  await send('忘記：住在宿舍A棟');
  expect(await screen.findByText(/找不到全文相同的記憶/)).toBeTruthy();
  expect(screen.queryByText(/這台裝置上記下的/)).toBeNull();
  expect(device.forget).not.toHaveBeenCalled();
  expect(device.current().memories).toHaveLength(1);
});

it('leaves the device notes alone when an account memory is edited', async () => {
  stubCloud();
  let mind = noticedMind();
  mind = rememberInAgentMind(mind, analyzeAgentUtterance('我住在宿舍A棟').candidates[0], 'learned', Date.now()).state;
  const device = devicePerception(mind);
  vi.mocked(answerAgentAwarenessQuestion).mockResolvedValueOnce('已更新帳號記憶：住在宿舍B棟');
  renderAssistant(device);
  await send('把記憶「住在宿舍A棟」改成「住在宿舍B棟」');
  expect(await screen.findByText('已更新帳號記憶：住在宿舍B棟')).toBeTruthy();
  expect(device.forget).not.toHaveBeenCalled();
  expect(device.current().memories).toHaveLength(1);
});

it('takes a time said by itself as the answer to what the device just asked', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  await send('提醒我交作業');
  const log = await screen.findByRole('log', { name: '對話紀錄' });
  expect(await within(log).findByText('好，「交作業」要什麼時候提醒你？')).toBeTruthy();
  expect(device.current().asked?.text).toBe('交作業');
  expect(device.current().reminders).toEqual([]);
  await send('明天九點');
  expect(await within(log).findByText(/提醒你「交作業」/)).toBeTruthy();
  expect(device.current().reminders.map((reminder) => reminder.text)).toEqual(['交作業']);
  expect(device.current().asked).toBeUndefined();
  expect(bodies).toEqual([]);
});

it('closes the question once something else is said, so a time said later is not taken as its answer', async () => {
  const bodies = stubCloud();
  const device = devicePerception(noticedMind());
  renderAssistant(device);
  fireEvent.click(await screen.findByRole('checkbox'));
  await send('提醒我交作業');
  await screen.findByText('好，「交作業」要什麼時候提醒你？');
  await send('附近餐廳有哪些');
  await screen.findByText('雲端回覆');
  expect(device.heard).toHaveBeenCalledWith('附近餐廳有哪些');
  expect(device.current().asked).toBeUndefined();
  await send('明天九點');
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(JSON.stringify(bodies[1])).toContain('明天九點');
  expect(device.current().reminders).toEqual([]);
});
