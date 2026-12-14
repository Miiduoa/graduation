import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryTransit, type TransitArrival, type TransitResult } from '@/lib/transit';
import { AssistantLinkNavigation } from './AssistantReplyLink';
import { PublicCampusAnswer } from './PublicCampusAnswer';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('campus=pu'),
}));
vi.mock('./SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool: { id: 'pu', code: 'pu', name: '靜宜大學' },
    selectedSchoolId: 'pu',
    catalogStatus: 'ready',
    loading: false,
  }),
}));
vi.mock('@/lib/transit', async (original) => ({
  ...(await original<typeof import('@/lib/transit')>()),
  queryTransit: vi.fn(),
}));

const transit = vi.mocked(queryTransit);

function arrivals(): TransitResult {
  const iso = new Date().toISOString();
  const row = (
    patch: Partial<TransitArrival> & Pick<TransitArrival, 'id' | 'route'>,
  ): TransitArrival => ({
    direction: 0,
    destination: '沙鹿',
    status: 0,
    seconds: null,
    updatedAt: iso,
    stopName: '靜宜大學（校門）',
    scheduledAt: null,
    ...patch,
  });
  return {
    status: 'ready',
    kind: 'arrivals',
    fetchedAt: iso,
    arrivals: [
      row({ id: 'a', route: '162', seconds: 200 }),
      row({ id: 'b', route: '301', destination: '臺中車站', seconds: 60 }),
    ],
  };
}

beforeEach(() => {
  transit.mockReset();
});
afterEach(() => {
  cleanup();
});

it('answers a bus question with the next departures and one way to see the rest', async () => {
  transit.mockResolvedValue(arrivals());
  render(<PublicCampusAnswer phrase="公車什麼時候來？" schoolId="pu" />);

  expect(screen.getByRole('status').textContent).toBe('正在查下一班公車…');
  const answer = await screen.findByRole('region', { name: '下一班公車' });
  await waitFor(() => expect(within(answer).getAllByRole('listitem')).toHaveLength(2));
  expect(
    within(answer)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['301往市區進站中', '162往沙鹿4 分']);
  expect(within(answer).getByText('靜宜大學站')).toBeTruthy();
  const all = within(answer).getByRole('link', { name: '看全部班次' });
  expect(all.getAttribute('href')).toBe('/bus?schoolId=pu&campus=pu&school=pu');
  expect(transit).toHaveBeenCalledTimes(1);
  expect(transit.mock.calls[0][0]).toEqual({ action: 'campus-next', schoolId: 'pu' });
});

it('does not ask the bus service again while the question is still being typed', async () => {
  transit.mockResolvedValue(arrivals());
  const view = render(<PublicCampusAnswer phrase="公車" schoolId="pu" />);
  await screen.findByRole('link', { name: '看全部班次' });
  view.rerender(<PublicCampusAnswer phrase="公車什麼時候來" schoolId="pu" />);
  view.rerender(<PublicCampusAnswer phrase="公車什麼時候來？" schoolId="pu" />);
  expect(transit).toHaveBeenCalledTimes(1);
});

it('says so when live arrivals cannot be read, and lets the person try again', async () => {
  transit.mockResolvedValueOnce({ status: 'unavailable', reason: 'not-configured' });
  transit.mockResolvedValueOnce(arrivals());
  render(<PublicCampusAnswer phrase="查公車" schoolId="pu" />);

  expect(await screen.findByText('現在查不到即時到站。')).toBeTruthy();
  expect(screen.getByRole('link', { name: '到公車頁查時刻' }).getAttribute('href')).toBe(
    '/bus?schoolId=pu&campus=pu&school=pu',
  );
  fireEvent.click(screen.getByRole('button', { name: '再查一次' }));
  expect(await screen.findByRole('link', { name: '看全部班次' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '再查一次' })).toBeNull();
});

it('treats a failed request and stale data as unavailable instead of showing old minutes', async () => {
  transit.mockRejectedValueOnce(new Error('offline'));
  const view = render(<PublicCampusAnswer phrase="查公車" schoolId="pu" />);
  expect(await screen.findByText('現在查不到即時到站。')).toBeTruthy();
  view.unmount();

  transit.mockResolvedValueOnce({ ...arrivals(), stale: true } as TransitResult);
  render(<PublicCampusAnswer phrase="查公車" schoolId="pu" />);
  expect(await screen.findByText('現在查不到即時到站。')).toBeTruthy();
  expect(screen.queryByRole('listitem')).toBeNull();
});

it('reports that buses have stopped for the day', async () => {
  const ended = arrivals();
  if (ended.status === 'ready' && ended.kind === 'arrivals') {
    ended.arrivals = ['162', '301', '368', '326'].map((route, index) => ({
      ...ended.arrivals[0]!,
      id: String(index),
      route,
      destination: route === '162' ? '沙鹿' : '臺中車站',
      status: 3,
      seconds: null,
    }));
  }
  transit.mockResolvedValue(ended);
  render(<PublicCampusAnswer phrase="查公車" schoolId="pu" />);
  expect(await screen.findByText('今天的公車已經收班。')).toBeTruthy();
  expect(screen.getByRole('link', { name: '到公車頁查時刻' })).toBeTruthy();
});

it('answers where a building is and opens it on the map', () => {
  const onNavigate = vi.fn();
  render(
    <AssistantLinkNavigation.Provider value={onNavigate}>
      {/* Suppress jsdom browser navigation after the link handles the click. */}
      <div onClick={(event) => event.preventDefault()}>
        <PublicCampusAnswer phrase="主顧樓405在哪" schoolId="pu" />
      </div>
    </AssistantLinkNavigation.Provider>,
  );
  const answer = screen.getByRole('region', { name: '主顧樓' });
  expect(within(answer).getByText('從校門口走路約 8 分鐘（直線估算）')).toBeTruthy();
  const link = within(answer).getByRole('link', { name: '在地圖上看' });
  expect(link.getAttribute('href')).toBe(
    `/map?schoolId=pu&query=${encodeURIComponent('主顧樓405')}`,
  );
  fireEvent.click(link);
  expect(onNavigate).toHaveBeenCalledWith(
    `/map?schoolId=pu&query=${encodeURIComponent('主顧樓405')}`,
  );
  expect(transit).not.toHaveBeenCalled();
});

it('lists each candidate when several places fit', () => {
  render(<PublicCampusAnswer phrase="宿舍在哪" schoolId="pu" />);
  const answer = screen.getByRole('region', { name: '找到 2 個地點' });
  expect(
    within(answer)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(['希嘉學苑住宿 · 走路約 6 分鐘', '思高學苑住宿 · 走路約 8 分鐘']);
});

it('sends an opening-hours question to the official library page in a new tab', () => {
  render(<PublicCampusAnswer phrase="圖書館幾點關？" schoolId="pu" />);
  const answer = screen.getByRole('region', { name: '蓋夏圖書館' });
  expect(within(answer).getByText('我這裡沒有開館時間資料，館方公布的時間在官網。')).toBeTruthy();
  const hours = within(answer).getByRole('link', { name: /看開館時間/ });
  expect(hours.getAttribute('href')).toBe('https://library.pu.edu.tw/p/426-1054-32.php?Lang=zh-tw');
  expect(hours.getAttribute('target')).toBe('_blank');
  expect(hours.getAttribute('rel')).toBe('noopener noreferrer');
  expect(within(answer).getByRole('link', { name: '查館藏' }).getAttribute('href')).toBe(
    '/library?schoolId=pu&campus=pu&school=pu',
  );
});

it('renders nothing for a question public data cannot answer', () => {
  const { container } = render(<PublicCampusAnswer phrase="這週有哪些作業？" schoolId="pu" />);
  expect(container.childElementCount).toBe(0);
  expect(transit).not.toHaveBeenCalled();
});
