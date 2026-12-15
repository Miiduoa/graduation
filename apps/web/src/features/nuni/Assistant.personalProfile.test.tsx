import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Assistant } from './Assistant';
import { clearTronClassSnapshotContinuity, invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';

const accountId = 'pa_synthetic_alice', context = 'a'.repeat(43);
vi.mock('./Session', () => ({ useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
  session: { context: 'a'.repeat(43), platformAccountId: 'pa_synthetic_alice' } }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({ useCampusBrowseContext: () => ({ status: 'ready', schoolId: 'pu' }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
const json = (value: object) => Response.json(value);
const profileReply = { answer: '姓名：合成學生\n系所：資訊管理學系\n班級：四B', dataRead: true,
  steps: [{ name: 'get_my_profile', status: 'ok', summary: '已核對本人校籍資料' }], cards: [], modelCalls: 0 };
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear(); sessionStorage.clear(); clearTronClassSnapshotContinuity();
});
afterEach(() => { vi.unstubAllGlobals(); clearTronClassSnapshotContinuity(); });

it('allows a verified self-profile read with the cloud model unavailable and no cloud consent', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('capability')) return json({ enabled: true, ready: false, version: 2 });
    bodies.push(JSON.parse(String(init?.body)));
    return json(profileReply);
  }));
  render(<Assistant />);
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: '我的姓名和班級' } });
  const send = screen.getByRole('button', { name: '送出' });
  expect((send as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(send);
  await waitFor(() => expect(screen.getByRole('log', { name: '對話紀錄' }).textContent).toContain('合成學生'));
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({ question: '我的姓名和班級', history: [], consent: false, schoolId: 'pu' });
  expect(bodies[0].situation).toBeUndefined();
  act(() => invalidateTronClassSnapshot({ kind: 'platform', accountId, context, schoolId: 'pu' }));
  expect(screen.getByRole('log', { name: '對話紀錄' }).textContent).not.toContain('合成學生');
  expect(screen.getByRole('log', { name: '對話紀錄' }).textContent).toContain('請重新查詢個人資料');
});

it('discards a delayed personal profile after the school connection changes', async () => {
  let complete!: (response: Response) => void;
  let signal: AbortSignal | undefined;
  const ask = vi.fn((_url: string, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Promise<Response>(resolve => { complete = resolve; });
  });
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => url.endsWith('capability')
    ? Promise.resolve(json({ enabled: true, ready: false, version: 2 })) : ask(url, init)));
  render(<Assistant />);
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: '我的個人資料' } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  act(() => invalidateTronClassSnapshot({ kind: 'platform', accountId, context, schoolId: 'pu' }));
  expect(signal?.aborted).toBe(true);
  await act(async () => complete(json(profileReply)));
  expect(screen.queryByText(/合成學生/)).toBeNull();
});

it('can describe the whole site without a server ask or cloud consent', async () => {
  const fetcher = vi.fn<(url: string) => Promise<Response>>(async () => json({ enabled: true, ready: false, version: 2 }));
  vi.stubGlobal('fetch', fetcher);
  render(<Assistant />);
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: 'nuni有哪些功能' } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  await waitFor(() => expect(screen.getByRole('log', { name: '對話紀錄' }).textContent).toContain('可準備操作'));
  expect(fetcher.mock.calls.every(call => String(call[0]).endsWith('capability'))).toBe(true);
});
