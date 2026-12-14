import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TronClassAssistantAccess } from './TronClassAssistantAccess';

const state = vi.hoisted(() => ({
  auth: {
    loading: false,
    error: null as string | null,
    pendingLogout: false,
    session: { platformAccountId: 'pa_settings_reader', context: 'settings-platform-session' } as
      | { platformAccountId: string; context: string }
      | null,
  },
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => state.auth }));

const revision = 'a'.repeat(32);
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
afterEach(() => {
  vi.unstubAllGlobals();
  state.auth.session = { platformAccountId: 'pa_settings_reader', context: 'settings-platform-session' };
});

it('shows the TronClass read switch in settings, off until the person saves it', async () => {
  const calls: { body: Record<string, unknown>; headers: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ body, headers: init?.headers });
    return body.action === 'status'
      ? json({ revision, version: null, updatedAt: null,
        permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } })
      : json({ revision, version: 'c'.repeat(32), updatedAt: '2026-12-14T12:00:00Z', permissions: body.permissions });
  }));
  render(<TronClassAssistantAccess />);
  const read = await screen.findByRole('checkbox', { name: /讀取課程、作業/ }) as HTMLInputElement;
  expect(read.checked).toBe(false);
  expect(calls).toHaveLength(1);
  expect(calls[0].headers).toMatchObject({ 'X-Campus-Session': 'settings-platform-session' });
  fireEvent.click(read);
  fireEvent.click(screen.getByRole('button', { name: '儲存助理權限' }));
  await screen.findByText('已更新助理權限。現在可以在對話中請它處理 TronClass。');
  expect(calls[1].body).toEqual({ action: 'set', revision, expectedVersion: null,
    permissions: { readCourseData: true, downloadMaterials: false, prepareHomework: false } });
});

it('renders nothing without a signed-in session', () => {
  state.auth.session = null;
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { container } = render(<TronClassAssistantAccess />);
  expect(container.textContent).toBe('');
  expect(fetch).not.toHaveBeenCalled();
});
