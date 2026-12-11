import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import { readAssistantExecutionJournal, saveAssistantExecutionJournal } from '@/lib/assistantExecutionJournal';
import { Conversation } from './Assistant';
import type { V2Card } from './assistant/types';

vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
const scope = { context: 'a'.repeat(43), accountId: 'pa_33333333-3333-4333-8333-333333333333', schoolId: 'pu' };
const journalScope = { owner: 'platform:' + scope.accountId, context: scope.context, schoolId: scope.schoolId };
const card: V2Card = { tool: 'propose_personal_event', token: 'calendar.original.signature',
  mutationId: 'calendar-followup-001', schoolId: 'pu', destination: '個人行事曆', coursework: false,
  args: { title: '資料庫複習', date: '2030-11-04', allDay: false, startTime: '20:00', endTime: '21:00' } };
const nextCard: V2Card = { ...card, mutationId: 'calendar-followup-002', token: 'calendar.next.signature',
  args: { ...card.args, title: '網路複習', startTime: '21:00', endTime: '22:00' } };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const receipt = (target = card) => createAssistantCalendarReceipt({
  schoolId: target.schoolId, mutationId: target.mutationId, event: target.args, storage: 'synced', revision: 1,
  verifiedAt: '2026-12-11T00:00:01.000Z', record: { ...target.args, id: target.mutationId, batchId: target.mutationId,
    kind: 'events', schoolId: 'pu', academicYear: '', semester: '', importedAt: '2026-12-11T00:00:00.000Z',
    source: { type: 'paste', line: 1, rawText: '', name: '助理確認' } },
});
let requests: { action: string; input: Record<string, unknown> }[];
let options: { lost?: boolean; readFailure?: boolean; conflict?: boolean; absent?: boolean; cards?: V2Card[];
  askFailure?: boolean; holdAsk?: boolean };
const actions = () => requests.map(request => request.action);
async function ask(text: string) {
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: text } });
  const button = screen.getByRole('button', { name: '送出' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
}
async function plan() {
  await screen.findByLabelText('問題');
  fireEvent.click(screen.getByRole('checkbox'));
  await ask('幫我安排一小時複習');
  await screen.findAllByRole('button', { name: '確認' });
  fireEvent.click(screen.getByRole('checkbox'));
}
const followup = () => screen.findByText(/最近一組操作的核對結果：/);
beforeEach(() => {
  requests = []; options = {};
  localStorage.clear(); sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  let lock = Promise.resolve();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_key: string, action: () => unknown) => {
      const task = lock.then(action);
      lock = task.then(() => undefined, () => undefined);
      return task;
    },
  } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const action = url.split('/').at(-1)!;
    if (action === 'capability') return json({ version: 2, enabled: true, ready: true });
    const input = JSON.parse(String(init?.body)); requests.push({ action, input });
    if (action === 'ask') {
      if (options.askFailure) throw new Error('下一個任務讀取中斷');
      if (options.holdAsk) return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      });
      return json({ answer: '請核對複習時段', steps: [], cards: options.cards ?? [card] });
    }
    if (action === 'confirm') {
      if (options.lost) throw new Error('Response lost');
      return json(receipt(input.token === nextCard.token ? nextCard : card));
    }
    if (action === 'reconcile') {
      if (options.readFailure) throw new Error('Read unavailable');
      if (options.conflict || options.absent) return json({ version: 1, operation: 'calendar.create', status: options.absent ? 'absent' : 'conflict',
        schoolId: 'pu', mutationId: card.mutationId, storage: 'synced', revision: 2,
        checkedAt: '2026-12-11T00:01:00.000Z', authorizationValid: options.absent === true, retryable: options.absent === true });
      return json(receipt(input.token === nextCard.token ? nextCard : card));
    }
    throw new Error('Unexpected action: ' + action);
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('answers an empty execution follow-up without cloud consent, a provider, or invented completion', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await ask('剛才有完成嗎');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(fetch).not.toHaveBeenCalled();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('keeps the original review card and never interprets continue as confirmation', async () => {
  render(<Conversation {...scope} />);
  await plan();
  await ask('繼續');
  expect((await followup()).textContent).toContain('仍在等待確認');
  expect(screen.getAllByRole('button', { name: '確認' })).toHaveLength(1);
  expect(actions()).toEqual(['ask']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('freshly reads the exact confirmed operation and returns a timestamped calendar receipt without model history', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  const confirmation = requests.find(request => request.action === 'confirm')!;
  await ask('剛才有完成嗎');
  const answer = (await followup()).textContent!;
  expect(answer).toContain('已儲存並讀回確認');
  expect(answer).toContain('最後核對：2026/12/11 上午8:00:01');
  expect(answer).toContain('尚未設定裝置提醒');
  expect(actions()).toEqual(['ask', 'confirm', 'reconcile']);
  expect(requests.at(-1)?.input).toEqual(confirmation.input);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('continues a lost-result check using the saved operation without a second confirm', async () => {
  options.lost = true; options.readFailure = true;
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText(/尚未核對執行結果。請重新核對同一筆操作/);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  options.readFailure = false;
  await ask('只續做未完成的步驟');
  expect((await followup()).textContent).toContain('已儲存並讀回確認');
  expect(actions()).toEqual(['ask', 'confirm', 'reconcile', 'reconcile']);
  expect(requests.at(-1)?.input).toEqual(requests[1].input);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('restores a persisted operation and continues only its original readback', async () => {
  saveAssistantExecutionJournal(journalScope, { conversationId: 'original-conversation', card }, () => true);
  options.readFailure = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await screen.findByText(/尚未核對執行結果。請重新核對同一筆操作/);
  options.readFailure = false;
  await ask('接著處理剩下的步驟');
  expect((await followup()).textContent).toContain('已儲存並讀回確認');
  expect(actions()).toEqual(['reconcile', 'reconcile']);
  expect(requests.at(-1)?.input).toEqual({
    schoolId: 'pu', conversationId: 'original-conversation', token: card.token, args: card.args,
  });
});

it('preserves a historical verified receipt after a failed fresh read and never reopens confirmation', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  options.readFailure = true;
  await ask('剛才有完成嗎');
  expect((await followup()).textContent).toContain('保留的是上述時間的核對結果');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  expect(actions()).toEqual(['ask', 'confirm', 'reconcile']);
});

it('reports a changed current record instead of repeating an earlier success', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  options.conflict = true;
  await ask('剛才有完成嗎');
  expect((await followup()).textContent).toContain('目前紀錄與原確認內容不同');
  expect((await followup()).textContent).not.toContain('已儲存並讀回確認');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it('reads an earlier finished item while leaving a later review step unconfirmed', async () => {
  options.cards = [card, nextCard];
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getAllByRole('button', { name: '確認' })[0]);
  await screen.findByText('已核對並加入個人行事曆');
  await ask('繼續');
  const answer = (await followup()).textContent!;
  expect(answer).toContain('「資料庫複習」已儲存並讀回確認');
  expect(answer).toContain('「網路複習」仍在等待確認');
  expect(actions()).toEqual(['ask', 'confirm', 'reconcile']);
  expect(screen.getAllByRole('button', { name: '確認' })).toHaveLength(1);
});

it.each(['verified', 'unknown'] as const)('does not revive an old %s action after a newer unsupported request, while preserving its explicit check', async status => {
  options.lost = status === 'unknown';
  options.readFailure = status === 'unknown';
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  if (status === 'unknown') await screen.findByText(/尚未核對執行結果。請重新核對同一筆操作/);
  else await screen.findByText('已核對並加入個人行事曆');
  await ask('請不要繳交作業');
  await screen.findByText('這次沒有準備作業繳交。請指定要交的作業與文字內容。');
  await ask('繼續');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(screen.queryByText(/最近一組操作的核對結果：/)).toBeNull();
  const beforeCheck = status === 'unknown' ? ['ask', 'confirm', 'reconcile'] : ['ask', 'confirm'];
  expect(actions()).toEqual(beforeCheck);
  options.readFailure = false;
  fireEvent.click(screen.getByRole('button', { name: '重新核對結果' }));
  await screen.findByText('已核對並加入個人行事曆');
  await waitFor(() => expect(actions()).toEqual([...beforeCheck, 'reconcile']));
  expect(requests.at(-1)?.input.token).toBe(card.token);
});

it('does not fall back to a completed action when a newer model request failed without appending a turn', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  fireEvent.click(screen.getByRole('checkbox'));
  options.askFailure = true;
  await ask('幫我安排另一個新計畫');
  await screen.findByText('下一個任務讀取中斷');
  await ask('剛才有完成嗎');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(screen.queryByText(/最近一組操作的核對結果：/)).toBeNull();
  expect(actions()).toEqual(['ask', 'confirm', 'ask']);
});

it('does not continue an older action after the user stops a newer request', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  fireEvent.click(screen.getByRole('checkbox'));
  options.holdAsk = true;
  await ask('幫我安排另一個新計畫');
  await waitFor(() => expect(actions()).toEqual(['ask', 'confirm', 'ask']));
  fireEvent.click(await screen.findByRole('button', { name: '停止回答' }));
  await screen.findByText('已停止這次回答。原問題已保留，沒有執行任何確認操作。');
  await ask('繼續');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(screen.queryByText(/最近一組操作的核對結果：/)).toBeNull();
  expect(actions()).toEqual(['ask', 'confirm', 'ask']);
});

it('never reopens confirmation when a previously verified calendar is later absent', async () => {
  render(<Conversation {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  options.absent = true;
  await ask('剛才有完成嗎');
  expect((await followup()).textContent).toContain('先前曾核對成功');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  // The regular card check shares the same fence as natural-language follow-up.
  fireEvent.click(screen.getByRole('button', { name: '重新核對結果' }));
  await waitFor(() => expect(actions().filter(action => action === 'reconcile')).toHaveLength(2));
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it('preserves the verified fence in a retained journal after reload even when the record is absent', async () => {
  const view = render(<Conversation {...scope} />);
  await plan();
  const storage: Storage = Object.hasOwn(localStorage, 'setItem') ? localStorage : Object.getPrototypeOf(localStorage);
  const originalSetItem = localStorage.setItem;
  const persist = vi.spyOn(storage, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (this === localStorage) throw new Error('Device mirror unavailable');
    return originalSetItem.call(this, key, value);
  });
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText(/帳號中已儲存，此裝置尚未更新/);
  expect(readAssistantExecutionJournal(journalScope)[0].status).toBe('verified');
  persist.mockRestore();
  view.unmount();
  options.absent = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await screen.findByText(/先前已核對的行程目前查不到相符紀錄/);
  await ask('繼續');
  expect((await followup()).textContent).toContain('先前曾核對成功');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  expect(actions()).toEqual(['ask', 'confirm', 'reconcile', 'reconcile']);
  expect(readAssistantExecutionJournal(journalScope)[0].status).toBe('verified');
});

it.each(['accountId', 'context', 'schoolId'] as const)('does not expose the old %s journal in a new scoped conversation', async field => {
  saveAssistantExecutionJournal(journalScope, { conversationId: 'original-conversation', card }, () => true);
  const changed = { ...scope, [field]: field === 'schoolId' ? 'nthu' : field === 'context' ? 'b'.repeat(43)
    : 'pa_44444444-4444-4444-8444-444444444444' };
  render(<Conversation {...changed} cloudEnabled={false} />);
  await ask('繼續');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText('資料庫複習')).toBeNull();
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
});

it('discards a delayed follow-up receipt after the account scope is replaced', async () => {
  const view = render(<Conversation key="original" {...scope} />);
  await plan();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText('已核對並加入個人行事曆');
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await ask('剛才有完成嗎');
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  view.rerender(<Conversation key="replacement" {...scope} accountId="pa_44444444-4444-4444-8444-444444444444" cloudEnabled={false} />);
  await act(async () => finish(json(receipt())));
  await ask('繼續');
  await screen.findByText('這段對話目前沒有可接續核對的操作紀錄。請先提出要處理的事情。');
  expect(screen.queryByText(/最近一組操作的核對結果：/)).toBeNull();
  expect(screen.queryByText('已核對並加入個人行事曆')).toBeNull();
});
