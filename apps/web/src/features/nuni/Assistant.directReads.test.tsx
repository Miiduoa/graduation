import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Assistant } from './Assistant';

vi.mock('./Session', () => ({
  useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
    session: { context: 'a'.repeat(43), platformAccountId: 'transit-reader' } }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: 'pu' }),
}));
vi.mock('@/lib/useAssistantWorkContexts', () => ({
  useAssistantWorkContexts: () => ({ contexts: ['student', 'personal'], settled: true }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
const json = (value: object) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const answer = '301 往臺中車站（靜宜大學）：約 8 分鐘';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

async function send(question: string) {
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: question } });
  const button = () => screen.getByRole('button', { name: '送出' }) as HTMLButtonElement;
  await waitFor(() => expect(button().disabled).toBe(false));
  fireEvent.click(button());
}

it.each(['查公車', '公車多久到', '幫我查公車到台中車站'])(
  'sends %s to the authenticated reader when the model is disabled and consent is unchecked', async question => {
    const requests: { url: string; input: Record<string, unknown>; headers: Headers }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({ url: String(url), input: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
      return json({ version: 2, answer, dataRead: true, modelCalls: 0,
        steps: [{ name: 'get_transit', status: 'ok', summary: '已讀取公車資料' }], cards: [] });
    }));
    render(<Assistant cloudEnabled={false} />);
    expect((await screen.findByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    await send(question);
    await screen.findByText(answer);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toMatch(/\/assistant\/ask$/);
    expect(requests[0].input).toMatchObject({ question, schoolId: 'pu', consent: false, history: [] });
    expect(requests[0].input).not.toHaveProperty('situation');
    expect(requests[0].headers.get('X-Campus-Session')).toBe('a'.repeat(43));
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByText('同意並送出')).toBeNull();
  },
);

it('keeps a transit source reply out of a later consented model history even if the response omits its dataRead marker', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('capability')) return json({ enabled: true, ready: true, version: 2 });
    bodies.push(JSON.parse(String(init?.body)));
    return json(bodies.length === 1
      ? { version: 2, answer, steps: [{ name: 'get_transit', status: 'ok', summary: '已讀取公車資料' }], cards: [] }
      : { version: 2, answer: '請告訴我想找哪一類餐廳。', steps: [], cards: [] });
  }));
  render(<Assistant />);
  await send('幫我查公車到台中車站');
  await screen.findByText(answer);
  fireEvent.click(screen.getByRole('checkbox'));
  await send('附近餐廳有哪些');
  await screen.findByText('請告訴我想找哪一類餐廳。');
  expect(bodies).toHaveLength(2);
  expect(bodies[0].consent).toBe(false);
  expect(bodies[1].consent).toBe(true);
  expect(bodies[1].history).toEqual([]);
  // A random UUID can legitimately contain the route number. Validate its shape
  // separately, then check every other field for leaked transit content.
  expect(bodies[1].conversationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  const modelPayload = JSON.stringify({ ...bodies[1], conversationId: undefined });
  expect(modelPayload).not.toContain('301');
  expect(modelPayload).not.toContain('台中車站');
});

it('keeps a compound transit request out of the no-model direct reader', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ version: 2, answer, steps: [], cards: [] })));
  render(<Assistant cloudEnabled={false} />);
  fireEvent.change(await screen.findByLabelText('問題'), {
    target: { value: '公車到台中車站並查我的學號' },
  });
  const button = screen.getByRole('button', { name: '送出' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});
