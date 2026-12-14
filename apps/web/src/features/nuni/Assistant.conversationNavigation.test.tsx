import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Conversation } from './Assistant';
import { AssistantWorkspaceContext } from '@/components/AssistantWorkspaceContext';

vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
const json = (value: object) => new Response(JSON.stringify(value), {
  headers: { 'Content-Type': 'application/json' },
});
let requests: string[];
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url);
    if (url.endsWith('/capability')) return json({ enabled: true, ready: true, version: 2 });
    if (url.endsWith('/ask')) return json({ answer: '這是已完成的閱讀回覆。', steps: [], cards: [] });
    throw new Error('Unexpected request: ' + url);
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Workspace({ accountId = 'alice' }: { accountId?: string }) {
  const [draft, setDraft] = useState('');
  return <AssistantWorkspaceContext.Provider value={{
    open: true, hasStarted: true, paused: false, draft, setDraft,
    openWorkspace: () => {}, requestEntry: () => false, minimize: () => {},
    scopeKey: accountId + ':pu', identityKey: accountId, presentation: 'workspace', guest: false,
  }}>
    <Conversation key={accountId} context={'a'.repeat(43)} schoolId="pu" accountId={accountId}
      inlineDraft={{ text: draft, setText: setDraft }} />
  </AssistantWorkspaceContext.Provider>;
}
const field = () => screen.getByRole('textbox', { name: '問題' }) as HTMLTextAreaElement;
const history = () => within(screen.getByRole('navigation', { name: '助理對話紀錄' }));
const createButton = () => screen.getAllByRole('button', { name: '新對話' }).find((button) => !button.closest('nav')) as HTMLButtonElement;
async function ready() {
  // The first mount also initializes the recovery journal before switching is safe.
  await waitFor(() => expect(createButton().disabled).toBe(false), { timeout: 5000 });
}

it('keeps each unsent draft when creating and returning to a conversation without any ask or write', async () => {
  render(<Workspace />); await ready();
  fireEvent.change(field(), { target: { value: '第一段還沒送出的問題' } });
  fireEvent.click(createButton());
  expect(field().value).toBe('');
  fireEvent.change(field(), { target: { value: '另一段未送出問題' } });
  fireEvent.click(history().getByRole('button', { name: '第一段還沒送出的問題' }));
  expect(field().value).toBe('第一段還沒送出的問題');
  fireEvent.click(history().getByRole('button', { name: '另一段未送出問題' }));
  expect(field().value).toBe('另一段未送出問題');
  expect(requests.filter((url) => !url.endsWith('/capability'))).toEqual([]);
});

it('keeps this visit\'s cloud agreement in a new conversation and restores the answer without replaying it', async () => {
  render(<Workspace />); await ready();
  fireEvent.click(screen.getByRole('checkbox', { name: '同意使用 Groq 雲端回答' }));
  fireEvent.change(field(), { target: { value: '解釋關聯式資料庫正規化' } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  await screen.findByText('這是已完成的閱讀回覆。');
  await ready();
  fireEvent.click(createButton());
  expect(screen.queryByText('這是已完成的閱讀回覆。')).toBeNull();
  // Agreed once for this visit: a new conversation does not ask again.
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(history().getByRole('button', { name: '解釋關聯式資料庫正規化' }));
  expect(screen.getByText('這是已完成的閱讀回覆。')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(requests.filter((url) => url.endsWith('/ask'))).toHaveLength(1);
});

it('discards the conversation book when the account scope is replaced', async () => {
  const view = render(<Workspace key="alice" />); await ready();
  fireEvent.change(field(), { target: { value: 'Alice 的私人草稿' } });
  fireEvent.click(createButton());
  view.rerender(<Workspace key="bob" accountId="bob" />); await ready();
  expect(screen.queryByText('Alice 的私人草稿')).toBeNull();
  expect(field().value).toBe('');
  expect(history().getAllByRole('button')).toHaveLength(1);
});

it('keeps a pending request attached and blocks navigation until the read has settled', async () => {
  let resolveRead: (response: Response) => void = () => {};
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url);
    if (url.endsWith('/capability')) return json({ enabled: true, ready: true, version: 2 });
    if (url.endsWith('/ask')) return new Promise<Response>((resolve) => { resolveRead = resolve; });
    throw new Error('Unexpected request');
  }));
  render(<Workspace />); await ready();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(field(), { target: { value: '請分析正規化的優缺點' } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  await waitFor(() => expect(createButton().disabled).toBe(true));
  fireEvent.click(createButton());
  expect(history().getAllByRole('button')).toHaveLength(1);
  await act(async () => resolveRead(json({ answer: '已完成這次閱讀', steps: [], cards: [] })));
  await ready();
  expect(screen.getByText('已完成這次閱讀')).toBeTruthy();
  expect(requests.filter((url) => url.endsWith('/ask'))).toHaveLength(1);
});
