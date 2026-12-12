import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import AccessibilityPage from './page';
import { loadMapLocations, type MapLocation } from '../mapService';
import { withProvidenceCampusPlaces } from '../providenceCampus';
import { campusFacilities } from './facilities';

vi.mock('../mapService', () => ({ loadMapLocations: vi.fn() }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const place: MapLocation = {
  id: 'library',
  name: '圖書館',
  building: '圖資大樓',
  floor: '1F',
  category: 'library',
  description: '',
  lat: 24.2,
  lng: 120.5,
  facilities: ['電梯', '無障礙廁所', '自習區'],
};
function page(params: Record<string, string>) {
  return (
    <Suspense>
      <AccessibilityPage searchParams={Promise.resolve(params)} />
    </Suspense>
  );
}
async function mount(params: Record<string, string>) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(page(params));
  });
  return view;
}
beforeEach(() => vi.resetAllMocks());

it('uses the school catalogue, preserves filters through detail links, and focuses the right map marker', async () => {
  vi.mocked(loadMapLocations).mockResolvedValue([place]);
  const view = await mount({ campus: 'school-a' });
  await screen.findByRole('link', { name: '電梯，圖書館' });
  expect(screen.queryByText('自習區')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: '其他' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '圖資' } });
  expect(screen.queryByRole('link', { name: '電梯，圖書館' })).toBeNull();
  const detail = new URL(
    screen.getByRole('link', { name: '無障礙廁所，圖書館' }).getAttribute('href')!,
    'https://nuni.tw',
  );
  expect(detail.searchParams.get('campus')).toBe('school-a');
  expect(detail.searchParams.get('query')).toBe('圖資');
  expect(detail.searchParams.get('type')).toBe('other');
  await act(async () => view.rerender(page(Object.fromEntries(detail.searchParams))));
  expect(await screen.findByRole('heading', { name: '無障礙設施詳情' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '在地圖查看' }).getAttribute('href')).toBe(
    '/map?schoolId=school-a&campus=school-a&focus=library',
  );
  expect(screen.queryByRole('link', { name: /校方原表/ })).toBeNull();
  expect(screen.getByRole('link', { name: '返回設施清單' }).getAttribute('href')).toContain(
    'type=other',
  );
  expect(vi.mocked(loadMapLocations).mock.calls.every(([school]) => school === 'school-a')).toBe(
    true,
  );
});

it('distinguishes failed reads, confirmed empty data and a filter with no match', async () => {
  vi.mocked(loadMapLocations)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([])
    .mockResolvedValue([place]);
  const view = await mount({ campus: 'school-a' });
  await screen.findByText('無法讀取最新設施資訊');
  expect(screen.queryByText('尚無無障礙設施資料')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByText('尚無無障礙設施資料');
  await act(async () => view.rerender(page({ campus: 'school-b', query: '不符合' })));
  await screen.findByText('找不到符合的設施');
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect(screen.getByRole('link', { name: '電梯，圖書館' })).toBeTruthy();
});

it('drops a late response after changing campus', async () => {
  let finish!: (rows: MapLocation[]) => void;
  vi.mocked(loadMapLocations)
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          finish = done;
        }),
    )
    .mockResolvedValueOnce([]);
  const view = await mount({ campus: 'school-a' });
  await screen.findByText('正在讀取設施資訊…');
  await act(async () => view.rerender(page({ campus: 'school-b' })));
  await screen.findByText('尚無無障礙設施資料');
  await act(async () => finish([place]));
  expect(screen.queryByText('圖書館')).toBeNull();
  expect(screen.getByRole('link', { name: '返回地圖' }).getAttribute('href')).toContain(
    'campus=school-b',
  );
});

it('displays university ramp and lift positions only against matching Providence building markers', () => {
  const locations = withProvidenceCampusPlaces('pu', []);
  const rows = campusFacilities('pu', locations);
  const zhu = rows.filter(({ location }) => location.id === 'pu-zhugu');
  expect(zhu.map(({ category, position }) => [category, position])).toEqual([
    ['ramp', '1 樓西側'],
    ['lift', '1 樓北側、東側'],
  ]);
  expect(zhu.every(({ source }) => source?.endsWith('.pdf#page=4'))).toBe(true);
  expect(rows.filter((row) => row.source)).toHaveLength(11);
  expect(campusFacilities('school-b', locations).some((row) => row.source)).toBe(false);
  const moved = { ...zhu[0]!.location, lat: 22 };
  expect(campusFacilities('pu', [moved]).some((row) => row.source)).toBe(false);
  expect(
    campusFacilities('pu', [zhu[0]!.location, zhu[0]!.location]).some((row) => row.source),
  ).toBe(false);
});

it('shows the correct source page for an official facility even when the live directory is unavailable', async () => {
  vi.mocked(loadMapLocations).mockRejectedValue(new Error());
  await mount({ campus: 'pu', facility: JSON.stringify(['pu-zhugu', 'official', 'ramp']) });
  expect(await screen.findByText('1 樓西側')).toBeTruthy();
  await waitFor(() => {
    const source = screen.getByRole('link', { name: '查看校方原表（PDF）（另開分頁）' });
    expect(source.getAttribute('href')).toContain('.pdf#page=4');
    expect(source.getAttribute('target')).toBe('_blank');
    expect(source.getAttribute('rel')).toBe('noopener noreferrer');
  });
  await screen.findByText('無法讀取最新設施資訊');
});
