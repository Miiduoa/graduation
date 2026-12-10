import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { AssistantWorkContextOptions } from '@campus/shared/src/accountWork';
import { Assistant } from './Assistant';
import { browserRequest } from './Session';

// 工作情境選單只列「我的工作」已確認的情境；這裡直接控制證據結果，
// 證據本身怎麼查由 useAssistantWorkContexts 的測試負責。
const state = vi.hoisted(() => ({
  context: 'a'.repeat(43), account: 'alice', school: 'pu', query: '',
  work: { contexts: ['student'], settled: false } as AssistantWorkContextOptions,
  inputs: [] as unknown[],
}));
vi.mock('@/lib/useAssistantWorkContexts', () => ({
  useAssistantWorkContexts: (input: unknown) => {
    state.inputs.push(input);
    return state.work;
  },
}));
vi.mock('./Session', () => ({
  browserRequest: vi.fn(),
  useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
    session: { context: state.context, platformAccountId: state.account, isPlatformOperator: false } }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.query) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: state.school }),
}));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const json = (data: unknown) => new Response(JSON.stringify(data), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});
const selector = () => screen.queryByLabelText('目前要處理') as HTMLSelectElement | null;
const options = () => Array.from(selector()!.options).map(option => option.value);
let bodies: Record<string, unknown>[] = [];

async function mountAssistant() {
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(<Assistant />); });
  await screen.findByLabelText('問題');
  return view;
}
async function setWork(view: ReturnType<typeof render>, work: AssistantWorkContextOptions) {
  state.work = work;
  await act(async () => { view.rerender(<Assistant />); });
}
async function ask(question: string) {
  const count = bodies.length;
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  await screen.findByText(`回答-${count + 1}`);
  return bodies[count];
}

beforeEach(() => {
  vi.mocked(browserRequest).mockReset().mockRejectedValue(new Error('Unexpected private reader'));
  localStorage.clear();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  bodies = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('capability')) return json({ enabled: true, ready: true, version: 2 });
    bodies.push(JSON.parse(String(init?.body)));
    return json({ answer: `回答-${bodies.length}`, steps: [], cards: [] });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  state.query = '';
  state.work = { contexts: ['student'], settled: false };
  state.inputs = [];
});

it('offers no work menu until the account work is confirmed, and applies a teaching entry only after that', async () => {
  state.query = 'taskProfile=teacher';
  const view = await mountAssistant();
  expect(selector()).toBeNull();
  expect(screen.getByText('目前要處理：學生與個人')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(await ask('請解釋風的形成')).toMatchObject({ taskProfile: 'student' });

  await setWork(view, { contexts: ['student', 'teacher'], settled: true });
  expect(options()).toEqual(['student', 'teacher']);
  expect(selector()!.value).toBe('teacher');
  expect(await ask('請解釋雲的形成')).toMatchObject({ taskProfile: 'teacher' });
});

it('lists only the confirmed work and reads it for the current account and school', async () => {
  state.work = { contexts: ['student', 'merchant', 'operator'], settled: true };
  await mountAssistant();
  expect(options()).toEqual(['student', 'merchant', 'platform']);
  expect(screen.getByLabelText('目前處理的工作')).toBeTruthy();
  expect(Array.from((screen.getByLabelText('目前處理的工作') as HTMLSelectElement).options)
    .map(option => option.value)).toEqual(['student', 'merchant', 'operator']);
  expect(state.inputs.at(-1)).toEqual({
    context: state.context, accountId: 'alice', schoolId: 'pu', schoolUid: undefined, platformOperator: false,
  });
});

it('returns to 學生與個人 once the chosen work is confirmed gone, without reapplying it later', async () => {
  state.work = { contexts: ['student', 'merchant'], settled: true };
  const view = await mountAssistant();
  fireEvent.change(selector()!, { target: { value: 'merchant' } });
  expect(selector()!.value).toBe('merchant');

  await setWork(view, { contexts: ['student'], settled: true });
  expect(selector()).toBeNull();
  expect(screen.getByText('目前要處理：學生與個人')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(await ask('請解釋風的形成')).toMatchObject({ taskProfile: 'student' });

  await setWork(view, { contexts: ['student', 'merchant'], settled: true });
  await waitFor(() => expect(selector()!.value).toBe('student'));
  expect((screen.getByLabelText('目前處理的工作') as HTMLSelectElement).value).toBe('student');
});

it('uses 學生與個人 while the work is being rechecked and keeps the choice once it is confirmed again', async () => {
  state.work = { contexts: ['student', 'merchant'], settled: true };
  const view = await mountAssistant();
  fireEvent.change(selector()!, { target: { value: 'merchant' } });

  await setWork(view, { contexts: ['student'], settled: false });
  expect(selector()).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(await ask('請解釋風的形成')).toMatchObject({ taskProfile: 'student' });

  await setWork(view, { contexts: ['student', 'merchant'], settled: true });
  expect(selector()!.value).toBe('merchant');
  expect(await ask('請解釋雲的形成')).toMatchObject({ taskProfile: 'merchant' });
});
