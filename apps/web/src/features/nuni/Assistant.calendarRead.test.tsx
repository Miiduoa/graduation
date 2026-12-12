import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Assistant } from './Assistant';
import { browserRequest } from './Session';
import { personalImportsStorageKey } from '@/lib/personalImports';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';

const state = vi.hoisted(() => ({ accountId: 'alice', context: 'a'.repeat(43), schoolId: 'pu' }));
vi.mock('./Session', () => ({
  useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
    session: { context: state.context, platformAccountId: state.accountId } }),
  browserRequest: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: state.schoolId }),
}));
vi.mock('@/lib/useAssistantWorkContexts', () => ({
  useAssistantWorkContexts: () => ({ contexts: ['student', 'personal'], settled: true }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const event = (title: string, schoolId = 'pu'): PersonalImportRecord => ({
  id: title, kind: 'events', title, schoolId, academicYear: '', semester: '',
  date: '2026-12-11', startTime: '14:00', endTime: '15:00',
  batchId: 'calendar', importedAt: '2026-12-10T00:00:00Z',
  source: { type: 'paste', line: 1, rawText: '來源原文不應送給模型' },
});
const snapshot = (records: PersonalImportRecord[], schoolId = 'pu') => ({
  schoolId, revision: 2, updatedAt: '2026-12-10T00:00:00Z', records,
});
const ask = async (question = '2026-12-11有哪些行程？') => {
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: question } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
};

beforeEach(() => {
  state.accountId = 'alice';
  state.context = 'a'.repeat(43);
  state.schoolId = 'pu';
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(browserRequest).mockReset();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Model transport must not run'))));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('reads the saved account calendar without a model or model disclosure consent', async () => {
  vi.mocked(browserRequest).mockResolvedValue(snapshot([event('另一台裝置建立的討論')]));
  render(<Assistant cloudEnabled={false} />);
  expect((await screen.findByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  await ask();
  await screen.findByText(/另一台裝置建立的討論/);
  expect(browserRequest).toHaveBeenCalledExactlyOnceWith('personal-imports/read', state.context, { schoolId: 'pu' });
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps a device-only request on the device even when an account session exists', async () => {
  const scope = { owner: 'platform:alice', schoolId: 'pu' };
  localStorage.setItem(personalImportsStorageKey(scope), JSON.stringify({ version: 1, records: [event('本機討論')] }));
  render(<Assistant cloudEnabled={false} />);
  await ask('只查本機2026-12-11有哪些行程？');
  await screen.findByText(/本機討論/);
  expect(browserRequest).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('retains uncertainty when the account calendar cannot be read instead of answering no plans', async () => {
  vi.mocked(browserRequest).mockRejectedValueOnce(new Error('offline'));
  render(<Assistant cloudEnabled={false} />);
  await ask();
  await screen.findByText(/尚無法確認是否有安排/);
  expect(screen.queryByText(/雲端與本機個人行程中，沒有這段日期的紀錄/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['account', 'campus'])('discards a late calendar response after the %s changes', async change => {
  let finish!: (value: unknown) => void;
  vi.mocked(browserRequest).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<Assistant cloudEnabled={false} />);
  await ask();
  await waitFor(() => expect(browserRequest).toHaveBeenCalledTimes(1));
  if (change === 'account') {
    state.accountId = 'bob';
    state.context = 'b'.repeat(43);
  } else state.schoolId = 'nthu';
  view.rerender(<Assistant cloudEnabled={false} />);
  await act(async () => { finish(snapshot([event('舊帳號的私人討論')])); });
  expect(screen.queryByText(/舊帳號的私人討論/)).toBeNull();
  vi.mocked(browserRequest).mockResolvedValueOnce(snapshot([event('目前範圍的討論', state.schoolId)], state.schoolId));
  await ask();
  await screen.findByText(/目前範圍的討論/);
  expect(browserRequest).toHaveBeenLastCalledWith('personal-imports/read', state.context, { schoolId: state.schoolId });
  expect(fetch).not.toHaveBeenCalled();
});
