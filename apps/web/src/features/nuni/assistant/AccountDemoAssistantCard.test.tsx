import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAccountDemoPermissions, createAccountDemoState, type AccountDemoSnapshot } from '@campus/shared/src/accountDemo';
import type { AccountDemoAssistantProposal } from '@/lib/accountDemoAssistant';
import { AccountDemoAssistantCard } from './AccountDemoAssistantCard';

const scope = { context: 'a'.repeat(43), accountId: 'pa_11111111-1111-4111-8111-111111111111', schoolId: 'pu' };
const fetchMock = vi.fn<typeof fetch>();
let demo: AccountDemoSnapshot;
let proposal: AccountDemoAssistantProposal;
const json = () => new Response(JSON.stringify({ demo }), { headers: { 'Content-Type': 'application/json' } });

function ConfirmOnMount({ children }: { children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    container.current?.querySelector<HTMLButtonElement>('button')?.click();
  }, []);
  return <div ref={container}>{children}</div>;
}

function pendingRead() {
  let resolve!: (response: Response) => void;
  const response = new Promise<Response>(done => { resolve = done; });
  fetchMock.mockReturnValueOnce(response);
  return resolve;
}

beforeEach(() => {
  demo = {
    accountId: scope.accountId, revision: 0,
    profile: { displayName: '展示同學', schoolId: 'pu', schoolName: '靜宜大學', studentId: 'DEMO123456', department: '資訊管理學系' },
    permissions: createAccountDemoPermissions(true), state: createAccountDemoState(),
    expiresAt: '2099-12-01T00:00:00.000Z',
  };
  proposal = { id: 'immediate-confirmation', action: 'createOrder', snapshot: demo };
  fetchMock.mockReset().mockImplementation(async (_url, init) => {
    if (init?.method === 'POST') demo = { ...demo, revision: 1, state: { ...demo.state, createOrder: true } };
    return json();
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it('confirms a newly mounted card before passive effects and verifies one write with a readback', async () => {
  render(<ConfirmOnMount><AccountDemoAssistantCard proposal={proposal} scope={scope} /></ConfirmOnMount>);

  expect(screen.getByText('正在儲存並讀回核對…')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await screen.findByLabelText('展示執行回執');
  expect(fetchMock.mock.calls.map(([url, init]) => ({ url, method: init?.method, body: init?.body }))).toEqual([
    { url: '/api/nuni/account-demo', method: 'GET', body: undefined },
    { url: '/api/nuni/account-demo', method: 'POST', body: JSON.stringify({ expectedRevision: 0, action: 'createOrder' }) },
    { url: '/api/nuni/account-demo', method: 'GET', body: undefined },
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not send a write after unmounting during the fresh pre-confirmation read', async () => {
  const resolve = pendingRead();
  const view = render(<AccountDemoAssistantCard proposal={proposal} scope={scope} />);
  fireEvent.click(screen.getByRole('button', { name: '確認展示操作' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  view.unmount();
  await act(async () => resolve(json()));

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(demo.revision).toBe(0);
});

it('confirms once after StrictMode completes its mount effect replay', async () => {
  await act(async () => {
    render(<StrictMode><AccountDemoAssistantCard proposal={proposal} scope={scope} /></StrictMode>);
  });
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '確認展示操作' }));
  await screen.findByLabelText('展示執行回執');

  expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST', 'GET']);
  expect(demo.revision).toBe(1);
});

it('does not revive a read retired by StrictMode effect cleanup when the lifetime is recreated', async () => {
  const resolve = pendingRead();
  // Start only the read before replay, then settle it after the original lifetime is retired.
  render(<StrictMode><ConfirmOnMount>
    <AccountDemoAssistantCard proposal={proposal} scope={scope} />
  </ConfirmOnMount></StrictMode>);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await act(async () => resolve(json()));

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(demo.revision).toBe(0);
  expect(screen.queryByLabelText('展示執行回執')).toBeNull();
});
