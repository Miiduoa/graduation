import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PuEcampusTimetableConnect } from './PuEcampusTimetableConnect';
import { usePuEcampusTimetable } from '@/lib/usePuEcampusTimetable';
import { clearPuTimetableSnapshots } from '@/lib/puTimetableSnapshot';
import { PuTimetableRequestError } from '@/lib/puTimetableClient';
import type { PuTimetableConnection, PuTimetableSnapshot } from '@/lib/puTimetable';

const state = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  api: { status: vi.fn(), read: vi.fn(), connect: vi.fn() },
}));
vi.mock('@/components/AuthGuard', () => ({ useOptionalAuth: () => state.auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => null }));
vi.mock('@/lib/puTimetableClient', async original => ({
  ...(await original<typeof import('@/lib/puTimetableClient')>()),
  createPuTimetableClient: vi.fn(() => state.api),
}));

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const user = {
  uid: 'pu-410000001', metadata: { lastSignInTime: new Date(NOW).toUTCString() },
  getIdToken: async () => 'synthetic-token',
};
const disconnected: PuTimetableConnection = {
  kind: 'pu-timetable-connection', ownerUid: user.uid, schoolId: 'pu', connected: false,
  revision: null, expiresAt: null,
};
function snapshot(): PuTimetableSnapshot {
  return {
    kind: 'pu-timetable', ownerUid: user.uid, schoolId: 'pu', revision: 'b'.repeat(32),
    fetchedAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 86_400_000).toISOString(),
    semester: '1151', partial: false,
    courses: [{ code: 'DB101', name: '資料庫', meetings: [
      { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
    ] }],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function Form({ school = 'pu' }: { school?: string }) {
  const timetable = usePuEcampusTimetable(school);
  return <PuEcampusTimetableConnect timetable={timetable} />;
}
async function openForm() {
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: /^(?:重新)?連線 E 校園課表$/ });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  return screen.getByLabelText<HTMLInputElement>('E 校園密碼');
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  clearPuTimetableSnapshots();
  state.auth = { user, loading: false, error: null };
  state.api.status.mockReset().mockResolvedValue(disconnected);
  state.api.read.mockReset().mockResolvedValue(snapshot());
  state.api.connect.mockReset().mockResolvedValue(snapshot());
});
afterEach(() => {
  cleanup();
  clearPuTimetableSnapshots();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('clears the submitted password immediately, blocks resubmission, and adopts the connect response without another read', async () => {
  const pending = deferred<PuTimetableSnapshot>();
  state.api.connect.mockReturnValueOnce(pending.promise);
  render(<Form />);
  const password = await openForm();
  fireEvent.change(password, { target: { value: 'synthetic-private-password' } });
  fireEvent.click(screen.getByRole('button', { name: '連線並讀取課表' }));

  expect(password.value).toBe('');
  expect(password.disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '正在讀取課表…' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '取消' }).disabled).toBe(true);
  fireEvent.submit(screen.getByRole('form', { name: '連線 E 校園課表' }));
  await waitFor(() => expect(state.api.connect).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), 'synthetic-private-password'));
  expect(state.api.read).not.toHaveBeenCalled();

  await act(async () => { pending.resolve(snapshot()); });
  expect((await screen.findByRole('status')).textContent).toBe('E 校園課表已加入。');
  expect(screen.queryByLabelText('E 校園密碼')).toBeNull();
  expect(state.api.connect).toHaveBeenCalledTimes(1);
  expect(state.api.read).not.toHaveBeenCalled();
  expect(state.api.status).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(localStorage)).not.toContain('synthetic-private-password');
});

it('clears a canceled password before the form is opened again', async () => {
  render(<Form />);
  const password = await openForm();
  fireEvent.change(password, { target: { value: 'discarded-password' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByLabelText('E 校園密碼')).toBeNull();
  expect((await openForm()).value).toBe('');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '連線並讀取課表' }).disabled).toBe(true);
  expect(state.api.connect).not.toHaveBeenCalled();
  expect(state.api.read).not.toHaveBeenCalled();
});

it('keeps a rejected password cleared while letting the user correct it explicitly', async () => {
  state.api.connect.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_CREDENTIALS'));
  render(<Form />);
  const password = await openForm();
  fireEvent.change(password, { target: { value: 'incorrect-password' } });
  fireEvent.click(screen.getByRole('button', { name: '連線並讀取課表' }));
  expect((await screen.findByRole('alert')).textContent).toBe('E 校園密碼無法確認，請重新輸入。');
  expect(password.value).toBe('');
  expect(password.disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '連線並讀取課表' }).disabled).toBe(true);
  expect(state.api.connect).toHaveBeenCalledTimes(1);
  expect(state.api.read).not.toHaveBeenCalled();
});

it.each(['guest', 'unsupported-school'])('does not offer a connection or read a school for %s', async reason => {
  if (reason === 'guest') state.auth = { user: null, loading: false, error: null };
  const { container } = render(<Form school={reason === 'unsupported-school' ? 'nthu' : 'pu'} />);
  await act(async () => {});
  expect(container.innerHTML).toBe('');
  expect(state.api.status).not.toHaveBeenCalled();
  expect(state.api.connect).not.toHaveBeenCalled();
  expect(state.api.read).not.toHaveBeenCalled();
});
