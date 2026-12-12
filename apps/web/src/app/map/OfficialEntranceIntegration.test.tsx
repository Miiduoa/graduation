import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROVIDENCE_CAMPUS_PLACES } from '@campus/shared/src/providenceCampus';
import MapClient from './MapClient';
import CampusSpatialExplorer from './CampusSpatialExplorer';
import { loadMapFavorites, loadMapLocations } from './mapService';

const scene = vi.hoisted(() => ({
  create: vi.fn(), setView: vi.fn(), setActive: vi.fn(), dispose: vi.fn(),
}));
vi.mock('./campusSpatialScene', () => ({ createCampusSpatialScene: scene.create }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('@/lib/firebase', () => ({ isFirebaseConfigured: () => true }));
vi.mock('./mapService', async (original) => ({
  ...(await original<typeof import('./mapService')>()),
  loadMapLocations: vi.fn(), loadMapFavorites: vi.fn(), setMapFavorite: vi.fn(),
}));
vi.mock('./MapCanvas', () => ({ default: () => <div aria-label="測試底圖" /> }));

const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
const options = { school: 'pu', locations: [hall], selected: hall, onSelect: vi.fn() };
const dialogMethods = new Map(['showModal', 'close'].map((name) =>
  [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)],
));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadMapLocations).mockResolvedValue([]);
  vi.mocked(loadMapFavorites).mockResolvedValue([]);
  scene.create.mockImplementation(() => scene);
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/map');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ isIntersecting: true, target }] as IntersectionObserverEntry[],
        this as unknown as IntersectionObserver);
    }
    disconnect() {}
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) { this.setAttribute('open', ''); },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) { this.removeAttribute('open'); },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [name, descriptor] of dialogMethods) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

async function openExplorer() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '空間導覽' })); });
}

function expectBefore(first: Element, second: Element) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

it('shows the same sourced reference in the alias-campus map and 3D while preserving both walking destinations', async () => {
  render(<MapClient school="tw-pu" focus={hall.id} />);
  await waitFor(() => expect(screen.queryByText(/正在同步校方地點資料/)).toBeNull());
  const detail = within(screen.getByRole('region', { name: '地點詳情' }));
  expect(detail.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  expect(loadMapLocations).toHaveBeenCalledWith('tw-pu');
  const googleLink = detail.getByRole('link', { name: /^從目前位置導航（另開分頁）$/ });
  const appleLink = detail.getByRole('link', { name: '使用 Apple 地圖從目前位置導航（另開分頁）' });
  const google = new URL(googleLink.getAttribute('href')!);
  const apple = new URL(appleLink.getAttribute('href')!);
  expectBefore(document.getElementById(googleLink.getAttribute('aria-describedby')!)!, googleLink);
  expectBefore(googleLink, appleLink);
  expectBefore(appleLink, detail.getByRole('region', { name: '校方出入口參考' }));
  expect(google.searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
  expect(apple.searchParams.get('daddr')).toBe(`${hall.lat},${hall.lng}`);

  await openExplorer();
  const dialog = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  const card = within(dialog.getByRole('region', { name: '校方出入口參考' }));
  expect(card.getByRole('heading', { level: 4, name: '校方出入口參考' })).toBeTruthy();
  expect(card.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  fireEvent.click(card.getByText('來源與說明'));
  expect(card.getByRole('link', { name: '查看校方原表（PDF 第 3 頁）（另開分頁）' }).getAttribute('href'))
    .toBe('https://osasse.pu.edu.tw/var/file/155/1155/img/9/766567062.pdf#page=3');
  const spatialGoogleLink = dialog.getByRole('link', { name: /^開啟步行導航（另開分頁）$/ });
  const spatialAppleLink = dialog.getByRole('link', { name: /^開啟 Apple 地圖步行導航（另開分頁）$/ });
  const spatialGoogle = new URL(spatialGoogleLink.getAttribute('href')!);
  const spatialApple = new URL(spatialAppleLink.getAttribute('href')!);
  const returnToMap = dialog.getByRole('button', { name: '在平面地圖查看' });
  expectBefore(document.getElementById(spatialGoogleLink.getAttribute('aria-describedby')!)!, spatialGoogleLink);
  expectBefore(spatialGoogleLink, spatialAppleLink);
  expectBefore(spatialAppleLink, returnToMap);
  expectBefore(returnToMap, dialog.getByRole('region', { name: '校方出入口參考' }));
  expect(spatialGoogle.searchParams.get('destination')).toBe(google.searchParams.get('destination'));
  expect(spatialApple.searchParams.get('daddr')).toBe(apple.searchParams.get('daddr'));
});

it('checks the unfiltered catalogue so a hidden duplicate cannot gain a published entrance reference in 3D', async () => {
  const sourceLocations = [hall, { ...hall, name: '衝突校舍', lat: hall.lat + 0.001 }];
  const view = render(<CampusSpatialExplorer {...options} sourceLocations={sourceLocations} />);
  await openExplorer();
  const dialog = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  expect(dialog.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  view.rerender(<CampusSpatialExplorer {...options} sourceLocations={[hall]} />);
  expect(dialog.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
});

it('withdraws a 3D reference immediately when the source catalogue removes or replaces the selected building', async () => {
  const view = render(<CampusSpatialExplorer {...options} sourceLocations={[hall]} />);
  await openExplorer();
  const dialog = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  expect(dialog.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer {...options} sourceLocations={[]} />);
  expect(dialog.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  view.rerender(<CampusSpatialExplorer {...options} sourceLocations={[hall]} />);
  expect(dialog.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer {...options} sourceLocations={[{ ...hall, lat: hall.lat + 0.00001 }]} />);
  expect(dialog.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('does not carry a Providence building reference into a different school', async () => {
  const view = render(<CampusSpatialExplorer {...options} sourceLocations={[hall]} />);
  await openExplorer();
  expect(screen.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer {...options} school="qa-campus" sourceLocations={[hall]} />);
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('shows the matched classroom entrance reference next to its navigation even when another building is focused', async () => {
  const other = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  render(<MapClient school="tw-pu" query="G217" focus={other.id} />);
  const classroom = within(screen.getByRole('region', { name: '教室定位結果' }));
  const reference = within(await classroom.findByRole('region', { name: '校方出入口參考' }));
  expect(reference.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  const google = classroom.getByRole('link', { name: '使用 Google 地圖前往格倫樓（另開分頁）' });
  const apple = classroom.getByRole('link', { name: '使用 Apple 地圖前往格倫樓（另開分頁）' });
  expectBefore(apple, reference.getByRole('heading'));
  expect(new URL(google.getAttribute('href')!).searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
  expect(new URL(apple.getAttribute('href')!).searchParams.get('daddr')).toBe(`${hall.lat},${hall.lng}`);
  const detail = within(screen.getByRole('region', { name: '地點詳情' }));
  expect(detail.getByRole('heading', { name: '任垣樓' })).toBeTruthy();
  expect(within(detail.getByRole('region', { name: '校方出入口參考' }))
    .getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓中央']);
  fireEvent.click(classroom.getByRole('button', { name: '定位格倫樓' }));
  expect(within(screen.getByRole('region', { name: '地點詳情' }))
    .queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  expect(classroom.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
});

it('does not publish a classroom entrance reference before the source is ready or after switching campuses', async () => {
  let finish!: (places: Awaited<ReturnType<typeof loadMapLocations>>) => void;
  vi.mocked(loadMapLocations).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = render(<MapClient school="pu" query="G217" />);
  const classroom = within(screen.getByRole('region', { name: '教室定位結果' }));
  expect(classroom.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  await act(async () => { finish([]); });
  expect(await classroom.findByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  expect(screen.getAllByRole('region', { name: '校方出入口參考' })).toHaveLength(1);
  view.rerender(<MapClient school="qa-campus" query="G217" />);
  await waitFor(() => expect(loadMapLocations).toHaveBeenCalledWith('qa-campus'));
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('keeps the shared walking destination entrance reference with the route and updates it after swapping endpoints', async () => {
  const origin = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  const route = `${origin.id},${hall.id}`;
  const view = render(<MapClient school="tw-pu" route={route} focus={hall.id} />);
  const walking = within(await screen.findByRole('region', { name: '步行導航' }));
  const reference = within(walking.getByRole('region', { name: '校方出入口參考' }));
  expect(reference.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  expect(within(screen.getByRole('region', { name: '地點詳情' }))
    .queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  const google = walking.getByRole('link', { name: '開啟步行導航（另開分頁）' });
  const apple = walking.getByRole('link', { name: '使用 Apple 地圖規劃路線（另開分頁）' });
  expect(new URL(google.getAttribute('href')!).searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
  expect(new URL(apple.getAttribute('href')!).searchParams.get('daddr')).toBe(`${hall.lat},${hall.lng}`);
  fireEvent.click(walking.getByRole('button', { name: '交換起點與終點' }));
  expect(within(walking.getByRole('region', { name: '校方出入口參考' }))
    .getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓中央']);
  expect(new URL(google.getAttribute('href')!).searchParams.get('destination')).toBe(`${origin.lat},${origin.lng}`);
  expect(new URL(apple.getAttribute('href')!).searchParams.get('daddr')).toBe(`${origin.lat},${origin.lng}`);
  expect(within(screen.getByRole('region', { name: '地點詳情' }))
    .getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  view.rerender(<MapClient school="qa-campus" route={route} focus={hall.id} />);
  await waitFor(() => expect(loadMapLocations).toHaveBeenCalledWith('qa-campus'));
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('does not duplicate the matched classroom reference for a shared route to the same building', async () => {
  render(<MapClient school="pu" route={`pu-renyuan,${hall.id}`} query="G217" focus={hall.id} />);
  const walking = within(await screen.findByRole('region', { name: '步行導航' }));
  const classroom = within(screen.getByRole('region', { name: '教室定位結果' }));
  expect(classroom.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  expect(walking.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  expect(screen.getAllByRole('region', { name: '校方出入口參考' })).toHaveLength(1);
});

it('keeps a confirmed classroom destination reference visible while choosing an origin and after completing the route', async () => {
  const origin = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  render(<MapClient school="tw-pu" query="G217" />);
  const classroom = within(screen.getByRole('region', { name: '教室定位結果' }));
  await classroom.findByRole('region', { name: '校方出入口參考' });
  fireEvent.click(classroom.getByRole('button', { name: '選擇步行起點' }));
  const pending = within(screen.getByRole('region', { name: '已選擇步行終點' }));
  const reference = within(pending.getByRole('region', { name: '校方出入口參考' }));
  expect(reference.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  expect(screen.getAllByRole('region', { name: '校方出入口參考' })).toHaveLength(1);
  expect(new URL(pending.getByRole('link', { name: '在 Google 地圖選擇起點（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
  expect(new URL(pending.getByRole('link', { name: '在 Apple 地圖選擇起點（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('daddr')).toBe(`${hall.lat},${hall.lng}`);
  fireEvent.click(within(screen.getByRole('region', { name: '地點列表' })).getByRole('button', { name: '查看任垣樓' }));
  const detail = within(screen.getByRole('region', { name: '地點詳情' }));
  expect(within(detail.getByRole('region', { name: '校方出入口參考' }))
    .getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓中央']);
  expect(reference.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  fireEvent.click(detail.getByRole('button', { name: '設為起點' }));
  expect(screen.queryByRole('region', { name: '已選擇步行終點' })).toBeNull();
  const walking = within(screen.getByRole('region', { name: '步行導航' }));
  expect(within(walking.getByRole('region', { name: '校方出入口參考' }))
    .getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  const google = new URL(walking.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  expect(google.searchParams.get('origin')).toBe(`${origin.lat},${origin.lng}`);
  expect(google.searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
});

it('removes the pending destination reference on cancellation and does not transfer it to another school', async () => {
  const view = render(<MapClient school="pu" query="G217" />);
  const classroom = within(screen.getByRole('region', { name: '教室定位結果' }));
  await classroom.findByRole('region', { name: '校方出入口參考' });
  fireEvent.click(classroom.getByRole('button', { name: '選擇步行起點' }));
  const pending = within(screen.getByRole('region', { name: '已選擇步行終點' }));
  expect(pending.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  fireEvent.click(pending.getByRole('button', { name: '取消終點' }));
  expect(screen.queryByRole('region', { name: '已選擇步行終點' })).toBeNull();
  const detail = within(screen.getByRole('region', { name: '地點詳情' }));
  expect(detail.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  expect(screen.getAllByRole('region', { name: '校方出入口參考' })).toHaveLength(1);
  view.rerender(<MapClient school="qa-campus" query="G217" />);
  await waitFor(() => expect(loadMapLocations).toHaveBeenCalledWith('qa-campus'));
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});
