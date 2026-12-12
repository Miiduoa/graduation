import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Conversation } from './Assistant';
import { readAssistantSubmissionJournal } from '@/lib/assistantSubmissionJournal';

vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
const accountId = 'pa_33333333-3333-4333-8333-333333333333';
const scope = { context: 'a'.repeat(43), accountId, schoolId: 'pu' };
const journalScope = { context: scope.context, owner: 'platform:' + accountId, schoolId: 'pu' };
const target = { workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
  assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
  courseTitle: '資料庫', assignmentTitle: '正規化作業', dueAt: '2099-12-12T12:00:00.000Z' };
const body = '這是我提供的解答。\n  原文的第二段。';
const task = { workspaceId: target.workspaceId, assignmentId: target.assignmentId, body };
let card: Record<string, unknown>;
let requests: { action: string; input: Record<string, unknown> }[];
let options: { lost?: boolean; reconcileFailure?: boolean; wrongReceipt?: boolean; previewDenied?: boolean; wrongAccount?: boolean; historical?: boolean };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const receipt = () => ({ version: 1, operation: 'assignment.submit', status: 'verified', schoolId: 'pu',
  mutationId: card.mutationId, workspaceId: target.workspaceId, assignmentId: target.assignmentId,
  platformAccountId: options.wrongReceipt ? 'pa_44444444-4444-4444-8444-444444444444' : accountId,
  body: (card.args as typeof task).body, bodyHash: 'a'.repeat(64),
  submittedAt: '2026-12-11T00:00:00.000Z', verifiedAt: '2026-12-11T00:00:01.000Z', replay: false });
const actions = () => requests.map(request => request.action);
async function ask(value = '幫我繳交「正規化作業」，內容：' + body) {
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value } });
  const send = screen.getByRole('button', { name: '送出' });
  expect(send.hasAttribute('disabled')).toBe(false);
  fireEvent.click(send);
}
async function preview() {
  await ask();
  await screen.findByRole('button', { name: '確認繳交這段原文' });
}
beforeEach(() => {
  requests = []; options = {};
  localStorage.clear(); sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  card = { tool: 'propose_assignment_submission', token: 'synthetic.signature', mutationId: 'submission-action-001',
    schoolId: 'pu', destination: '課程作業', args: { ...target, body, bodyHash: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64) } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const action = url.split('/').at(-1)!;
    if (action === 'capability') return json({ version: 2, enabled: true, ready: true });
    const input = JSON.parse(String(init?.body));
    requests.push({ action, input });
    if (action === 'assignment-targets') return json({ version: 1, schoolId: 'pu',
      accountId: options.wrongAccount ? 'pa_44444444-4444-4444-8444-444444444444' : accountId,
      targets: [target], partial: false });
    if (action === 'assignment-preview') {
      if (options.previewDenied) return json({ error: 'ASSISTANT_PERMISSION_DENIED', message: '請先開啟作業繳交權限。' }, 403);
      if (!input.routeToken) return json({ bootstrap: true, conversationId: 'submission-conversation', routeToken: 'route.signature' });
      card = { ...card, args: { ...(card.args as object), body: input.task.body } };
      return json({ version: 2, dataRead: true, answer: '請核對作業與繳交內容。', steps: [], cards: [card] });
    }
    if (action === 'confirm') {
      if (options.lost) throw new Error('Response lost after commit');
      return json(receipt());
    }
    if (action === 'reconcile') {
      if (options.reconcileFailure) throw new Error('Source temporarily offline');
      if (options.historical) return json({ version: 1, operation: 'assignment.submit', status: 'conflict',
        schoolId: 'pu', mutationId: card.mutationId, workspaceId: target.workspaceId, assignmentId: target.assignmentId,
        checkedAt: '2026-12-11T00:02:00.000Z', authorizationValid: false, retryable: false });
      return json({ ...receipt(), replay: true });
    }
    if (action === 'event-preview') return json({ error: 'EVENT_PREVIEW_PROBE', message: '已接到新的活動預覽要求。' }, 409);
    if (action === 'cancel') return json({ version: 1, operation: 'assignment.submit', status: 'revoked',
      schoolId: 'pu', mutationId: card.mutationId, workspaceId: target.workspaceId, assignmentId: target.assignmentId,
      checkedAt: '2026-12-11T00:00:01.000Z', authorizationValid: false, retryable: false });
    throw new Error('Unexpected model or service call: ' + action);
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('submits exact user text only after confirmation, then displays an independently checked receipt', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  expect(actions()).toEqual(['assignment-targets', 'assignment-preview', 'assignment-preview']);
  expect(screen.getByLabelText('待繳交原文').textContent).toBe(body);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(readAssistantSubmissionJournal(journalScope)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByLabelText('作業繳交回執');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(requests.at(-1)?.input).toMatchObject({ conversationId: 'submission-conversation', args: { ...task } });
  expect(screen.getByRole('link', { name: '查看這份作業的繳交紀錄' }).getAttribute('href'))
    .toContain(target.assignmentId);
  expect(screen.queryByRole('button', { name: '確認繳交這段原文' })).toBeNull();
  expect(actions()).not.toContain('ask');
});

it('asks for original text inside the conversation and supports a draft longer than the question input', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await ask('幫我繳交作業');
  const text = await screen.findByLabelText('繳交內容');
  expect(actions()).toEqual(['assignment-targets']);
  const longBody = '使用者的完整文字。'.repeat(300);
  fireEvent.change(text, { target: { value: longBody } });
  fireEvent.click(screen.getByRole('button', { name: '核對繳交內容' }));
  await screen.findByRole('button', { name: '確認繳交這段原文' });
  expect(screen.getByLabelText('待繳交原文').textContent).toBe(longBody);
  expect(requests.at(-1)?.input.task).toEqual({ ...task, body: longBody });
  expect(actions()).not.toContain('confirm');
});

it('reconciles the original operation after a lost response without resending the submission', async () => {
  options.lost = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByLabelText('作業繳交回執');
  expect(actions().slice(-2)).toEqual(['confirm', 'reconcile']);
  expect(requests.at(-1)?.input).toEqual(requests.at(-2)?.input);
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it.each([true, false])('reloads a %s pending operation using only its original readback', async pending => {
  options.lost = pending; options.reconcileFailure = pending;
  const view = render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  if (pending) await screen.findByText('繳交結果尚未核對，請讀回原操作結果；沒有重新送出。');
  else await screen.findByLabelText('作業繳交回執');
  const saved = readAssistantSubmissionJournal(journalScope);
  expect(saved).toHaveLength(1);
  view.unmount(); options.reconcileFailure = false;
  const before = requests.length;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await screen.findByLabelText('作業繳交回執');
  expect(actions().slice(before)).toEqual(['reconcile']);
  expect(requests.at(-1)?.input.conversationId).toBe('submission-conversation');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it('rejects a receipt for another account and keeps uncertainty instead of displaying success', async () => {
  options.wrongReceipt = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByText('繳交結果尚未核對，請讀回原操作結果；沒有重新送出。');
  expect(screen.queryByLabelText('作業繳交回執')).toBeNull();
  expect(actions().slice(-2)).toEqual(['confirm', 'reconcile']);
  expect(readAssistantSubmissionJournal(journalScope)).toHaveLength(1);
});

it('does not let a previously verified, now unreadable assignment block an unrelated new draft', async () => {
  const view = render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByLabelText('作業繳交回執');
  view.unmount(); options.reconcileFailure = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await screen.findByText('先前曾核對成功，這次無法讀取最新紀錄；你仍可處理其他作業。');
  expect(screen.queryByLabelText('作業繳交回執')).toBeNull();
  const next = { ...target, assignmentId: 'cwa_44444444-4444-4444-8444-444444444444', assignmentTitle: '另一份作業' };
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const action = String(url).split('/').at(-1)!;
    const input = JSON.parse(String(init?.body)); requests.push({ action, input });
    if (action === 'assignment-targets') return json({ version: 1, schoolId: 'pu', accountId, targets: [next], partial: false });
    if (action === 'assignment-preview') return json({ version: 2, dataRead: true, answer: '請核對另一份作業。', steps: [],
      cards: [{ ...card, mutationId: 'submission-action-002', args: { ...(card.args as object), ...next } }] });
    throw new Error('No mutation expected');
  });
  await ask('幫我繳交「另一份作業」，內容：' + body);
  await screen.findByRole('button', { name: '確認繳交這段原文' });
  expect(requests.at(-1)?.input.task).toMatchObject({ assignmentId: next.assignmentId });
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it('rejects a target list from another account before preparing any operation', async () => {
  options.wrongAccount = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await ask();
  await screen.findByText('作業來源無法核對。');
  expect(actions()).toEqual(['assignment-targets']);
  expect(screen.queryByRole('button', { name: '確認繳交這段原文' })).toBeNull();
});

it('blocks dispatch when the recovery evidence cannot be saved', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByText(/待核對作業未能保留/);
  expect(actions()).not.toContain('confirm');
});

it('keeps the original draft editable when the writer is not authorized', async () => {
  options.previewDenied = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await ask();
  await waitFor(() => expect((screen.getByLabelText('繳交內容') as HTMLTextAreaElement).value).toBe(body));
  expect(screen.queryByRole('button', { name: '確認繳交這段原文' })).toBeNull();
  expect(actions()).not.toContain('confirm');
});

it('withdraws an unexecuted proposal without turning cancellation into a submission', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '取消這筆提議' }));
  await screen.findByText('已撤銷未執行提議');
  expect(actions().at(-1)).toBe('cancel');
  expect(actions()).not.toContain('confirm');
});

it('discards a late target response after the account conversation unmounts', async () => {
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<Conversation {...scope} cloudEnabled={false} />);
  await ask(); view.unmount();
  await act(async () => finish(json({ version: 1, schoolId: 'pu', accountId, targets: [target], partial: false })));
  expect(screen.queryByRole('button', { name: '確認繳交這段原文' })).toBeNull();
  expect(actions()).not.toContain('assignment-preview');
});

it.each(['submitted', 'historical', 'unknown'] as const)(
  'allows independent event preparation only after the assignment is resolved (%s)', async status => {
    options.lost = status === 'unknown';
    options.reconcileFailure = status === 'unknown';
    render(<Conversation {...scope} cloudEnabled={false} />);
    await preview();
    fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
    if (status === 'unknown') await screen.findByText('繳交結果尚未核對，請讀回原操作結果；沒有重新送出。');
    else await screen.findByLabelText('作業繳交回執');
    if (status === 'historical') {
      options.historical = true;
      fireEvent.click(screen.getByRole('button', { name: '重新核對原操作' }));
      await screen.findByText('先前曾核對成功，目前紀錄已變更或無法對應；請查看作業的最新繳交紀錄。');
    }
    await ask('查近期活動並把第二個加入行程');
    if (status === 'unknown') {
      await screen.findByText(/請先確認或取消原本的待確認項目/);
      expect(actions()).not.toContain('event-preview');
    } else {
      await waitFor(() => expect(actions()).toContain('event-preview'));
    }
    expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  },
);

it('keeps a submission review unexecuted when the user only says continue', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  const before = requests.length;
  await ask('繼續');
  const result = await screen.findByText(/最近一組操作的核對結果：/);
  expect(result.textContent).toContain('仍在等待確認');
  expect(screen.getAllByRole('button', { name: '確認繳交這段原文' })).toHaveLength(1);
  expect(requests).toHaveLength(before);
});

it('answers submission completion from a fresh original receipt without exposing the submitted body', async () => {
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByLabelText('作業繳交回執');
  const before = requests.length;
  await ask('剛才有完成嗎');
  const result = await screen.findByText(/最近一組操作的核對結果：/);
  expect(result.textContent).toContain('正規化作業');
  expect(result.textContent).toContain('已繳交使用者提供的原文並讀回確認');
  expect(result.textContent).toContain('最後核對');
  expect(result.textContent).not.toContain(body);
  expect(actions().slice(before)).toEqual(['reconcile']);
  expect(requests.at(-1)?.input.conversationId).toBe('submission-conversation');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(actions()).not.toContain('ask');
});

it('continues a pending submission with readback only after a lost response', async () => {
  options.lost = true; options.reconcileFailure = true;
  render(<Conversation {...scope} cloudEnabled={false} />);
  await preview();
  fireEvent.click(screen.getByRole('button', { name: '確認繳交這段原文' }));
  await screen.findByText('繳交結果尚未核對，請讀回原操作結果；沒有重新送出。');
  options.reconcileFailure = false;
  const before = requests.length;
  await ask('只續做未完成的步驟');
  expect((await screen.findByText(/最近一組操作的核對結果：/)).textContent)
    .toContain('已繳交使用者提供的原文並讀回確認');
  expect(actions().slice(before)).toEqual(['reconcile']);
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});
