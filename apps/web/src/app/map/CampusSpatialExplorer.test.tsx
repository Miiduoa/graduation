import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CampusSpatialExplorer from './CampusSpatialExplorer';
import type { MapLocation } from './mapService';
import { PROVIDENCE_BUS_STOPS, PROVIDENCE_CAMPUS_PLACES } from './providenceCampus';
import { MAX_VERTICES, parseProvidenceFootprintSnapshot, parseProvidenceOsmFootprints } from './providenceFootprints';
import { hasProvidenceRemainingOutline } from './providenceRemainingReference';
import { DEFAULT_SPATIAL_BEARING, MAX_SPATIAL_ZOOM, MIN_SPATIAL_ZOOM } from './campusSpatialCamera';

const scene = vi.hoisted(() => ({
  create: vi.fn(),
  setView: vi.fn(),
  setActive: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('./campusSpatialScene', () => ({ createCampusSpatialScene: scene.create }));


// A string passed directly to Response defaults to text/plain.
function jsonResponse(body: string, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return new Response(body, { ...init, headers });
}

const places: MapLocation[] = [
  { id: 'library', name: '本校圖書館', category: '圖書館', description: '借書與自習', lat: 24.226, lng: 120.58 },
  { id: 'dorm', name: '本校宿舍', category: '住宿', description: '住宿區', lat: 24.228, lng: 120.582 },
];
const media = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
let intersection: IntersectionObserverCallback | null = null;
const disconnect = vi.fn();

// Browser-shaped observer entries keep synthetic viewport tests type-safe.
function observerEntry(target: Element, isIntersecting: boolean, intersectionRect?: DOMRect, time = 0): IntersectionObserverEntry {
  const bounds = target.getBoundingClientRect();
  return {
    target,
    isIntersecting,
    boundingClientRect: bounds,
    intersectionRect: intersectionRect ?? (isIntersecting ? bounds : new DOMRect(0, 0, 0, 0)),
    intersectionRatio: isIntersecting ? 1 : 0,
    rootBounds: null,
    time,
  };
}

beforeEach(() => {
  window.sessionStorage.removeItem('nuni:pu:osm-footprint-cooldown-until');
  vi.clearAllMocks();
  media.clear();
  intersection = null;
  scene.create.mockImplementation(() => scene);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value() { this.setAttribute('open', ''); },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value() { this.removeAttribute('open'); },
  });
  vi.stubGlobal('matchMedia', (query: string) => {
    if (!media.has(query)) media.set(query, { matches: false, listeners: new Set() });
    const value = media.get(query)!;
    return {
      get matches() { return value.matches; },
      addEventListener: (_: string, callback: () => void) => value.listeners.add(callback),
      removeEventListener: (_: string, callback: () => void) => value.listeners.delete(callback),
    };
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) { intersection = callback; }
    // Most existing tests simulate an on-screen dialog. Real browsers deliver
    // the first observer entry asynchronously; the test fixture reports it
    // immediately to preserve those tests' existing startup assumptions.
    observe(target: Element) {
      this.callback([{ isIntersecting: true, target }] as IntersectionObserverEntry[],
        this as unknown as IntersectionObserver);
    }
    disconnect = disconnect;
  });
});

// Simulate opening the soft keyboard by focusing a text field.
function showKeyboard() {
  const field = document.createElement('input');
  field.type = 'text';
  field.setAttribute('data-test-keyboard-field', '');
  document.body.appendChild(field);
  act(() => field.focus());
  return field;
}
function hideKeyboard(field?: HTMLElement) {
  act(() => (field ?? document.querySelector<HTMLElement>('[data-test-keyboard-field]'))?.blur());
}

afterEach(() => {
  document.querySelectorAll('[data-test-keyboard-field]').forEach((field) => field.remove());
  document.documentElement.removeAttribute('data-reduced-motion');
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
});

async function open() {
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  return screen.getByRole('dialog', { name: '校園空間導覽' });
}

it('keeps keyboard focus on the progress control when a focused step reaches either boundary', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const slider = dialog.getByRole('slider', { name: /導覽進度/ }) as HTMLInputElement;
  const next = dialog.getByRole('button', { name: '下一個地點' }) as HTMLButtonElement;
  const previous = dialog.getByRole('button', { name: '上一個地點' }) as HTMLButtonElement;
  act(() => next.focus());
  fireEvent.click(next);
  expect(next.disabled).toBe(true);
  expect(document.activeElement).toBe(slider);
  expect(slider.getAttribute('aria-valuetext')).toContain('本校宿舍');
  act(() => previous.focus());
  fireEvent.click(previous);
  expect(previous.disabled).toBe(true);
  expect(document.activeElement).toBe(slider);
  expect(slider.getAttribute('aria-valuetext')).toContain('本校圖書館');
});

it('preserves focus for an intermediate step and does not steal unrelated focus at a boundary', async () => {
  const third = { ...places[1], id: 'third', name: '第三個地點', lat: 24.229 };
  render(<CampusSpatialExplorer school="other-school" locations={[...places, third]} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const next = dialog.getByRole('button', { name: '下一個地點' }) as HTMLButtonElement;
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  act(() => next.focus());
  fireEvent.click(next);
  expect(next.disabled).toBe(false);
  expect(document.activeElement).toBe(next);
  act(() => picker.focus());
  fireEvent.click(next);
  expect(next.disabled).toBe(true);
  expect(picker.value).toBe('third');
  expect(document.activeElement).toBe(picker);
});

it('arms dated Providence clocks only in Providence dialogs and disposes them on school change', async () => {
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T00:00:00Z'));
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  const clearSpy = vi.spyOn(window, 'clearTimeout');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const props = { locations: places, selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer school="other-school" {...props} />);
  const clockCalls = () => timeoutSpy.mock.calls.filter(([, delay]) => delay === 30_000);
  try {
    await open();
    expect(clockCalls()).toHaveLength(0);
    fireEvent(window, new Event('focus'));
    fireEvent(window, new Event('pageshow'));
    fireEvent(document, new Event('visibilitychange'));
    expect(clockCalls()).toHaveLength(0);

    // No audited OSM candidates: opening this school starts only the two
    // dated-window subscriptions, not a public outline request.
    view.rerender(<CampusSpatialExplorer school="pu" {...props} />);
    await waitFor(() => expect(clockCalls()).toHaveLength(2));
    const handles = timeoutSpy.mock.calls.flatMap(([, delay], index) =>
      delay === 30_000 ? [timeoutSpy.mock.results[index].value] : []);

    view.rerender(<CampusSpatialExplorer school="other-school" {...props} />);
    for (const handle of handles) expect(clearSpy).toHaveBeenCalledWith(handle);
    const count = clockCalls().length;
    fireEvent(window, new Event('focus'));
    fireEvent(window, new Event('pageshow'));
    fireEvent(document, new Event('visibilitychange'));
    expect(clockCalls()).toHaveLength(count);
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    clearSpy.mockRestore();
    timeoutSpy.mockRestore();
    dateSpy.mockRestore();
  }
});

it('links the dated Providence safety corridor with a spoken limitation only for that school', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const props = { locations: places, selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer school="other-school" {...props} />);
  const name = '校方校園安全走廊（PDF 第 5 頁）（另開分頁）';
  await open();
  expect(screen.queryByRole('link', { name })).toBeNull();

  view.rerender(<CampusSpatialExplorer school="pu" {...props} />);
  const link = await screen.findByRole('link', { name });
  expect(link.getAttribute('href')).toBe('https://osacsc.pu.edu.tw/var/file/63/1063/attach/3/pta_57747_8261255_77335.pdf#page=5');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  const note = document.getElementById(link.getAttribute('aria-describedby')!);
  expect(note?.textContent).toContain('2026 年 9 月校安通報');
  expect(note?.textContent).toContain('非即時道路開放、入口或無障礙導航資料');
  const google = screen.getByRole('link', { name: '開啟步行導航（另開分頁）' });
  expect(new URL(google.getAttribute('href')!).searchParams.get('destination')).toBe(`${places[0].lat},${places[0].lng}`);
  expect(fetchMock).not.toHaveBeenCalled();

  view.rerender(<CampusSpatialExplorer school="other-school" {...props} />);
  expect(screen.queryByRole('link', { name })).toBeNull();
  expect(document.getElementById(note!.id)).toBeNull();
});

it('keeps campus-wide safety references available before choosing a destination and in overview', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const props = { locations: places, selected: null, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer school="pu" {...props} />);
  const tour = within(await open());
  const regionName = '校方校園安全與無障礙參考';
  const guideName = '校方無障礙設施位置資料（PDF）（另開分頁）';
  const corridorName = '校方校園安全走廊（PDF 第 5 頁）（另開分頁）';
  const region = tour.getByRole('region', { name: regionName });
  const guide = within(region).getByRole('link', { name: guideName });
  const corridor = within(region).getByRole('link', { name: corridorName });
  expect(document.getElementById(guide.getAttribute('aria-describedby')!)?.textContent)
    .toContain('不代表目前地點的入口或無障礙路線已核實');
  expect(document.getElementById(corridor.getAttribute('aria-describedby')!)?.textContent)
    .toContain('非即時道路開放、入口或無障礙導航資料');
  expect(tour.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(tour.queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();

  fireEvent.change(tour.getByRole('combobox', { name: '想去哪裡' }), { target: { value: places[0].id } });
  expect(tour.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(tour.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeTruthy();
  expect(tour.getByRole('link', { name: guideName })).toBe(guide);
  expect(tour.getByRole('link', { name: corridorName })).toBe(corridor);

  // Overview resets the camera, not the explicitly chosen destination.
  const googleHref = tour.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href');
  const appleHref = tour.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href');
  const overview = tour.getByRole('button', { name: '看全部地點' });
  fireEvent.click(overview);
  expect(overview.getAttribute('aria-pressed')).toBe('true');
  expect(tour.getByRole('combobox', { name: '想去哪裡' })).toHaveProperty('value', places[0].id);
  expect(tour.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')).toBe(googleHref);
  expect(tour.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')).toBe(appleHref);
  expect(tour.getByRole('link', { name: guideName })).toBe(guide);
  expect(tour.getByRole('link', { name: corridorName })).toBe(corridor);

  view.rerender(<CampusSpatialExplorer school="other-school" {...props} />);
  expect(screen.queryByRole('region', { name: regionName })).toBeNull();
  expect(screen.queryByRole('link', { name: guideName })).toBeNull();
  expect(screen.queryByRole('link', { name: corridorName })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  { reason: 'invalid coordinates', locations: [{ ...places[0], lat: NaN }], message: '目前沒有可用的地點座標。' },
  { reason: 'wide area', locations: [...places, { id: 'far-campus', name: '遠距校區', category: '其他', description: '', lat: 25, lng: 121 }], message: '這組地點的範圍超出單一校區' },
])('retains official safety references when spatial projection fails ($reason)', async ({ locations, message }) => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const props = { locations, selected: null, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer school="pu" {...props} />);
  // Unavailable geometry intentionally never mounts a 3D scene; open() waits for one.
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const tour = within(await screen.findByRole('dialog', { name: '校園空間導覽' }));
  expect(tour.getByText(new RegExp(message))).toBeTruthy();
  expect(scene.create).not.toHaveBeenCalled();
  const region = tour.getByRole('region', { name: '校方校園安全與無障礙參考' });
  const guide = within(region).getByRole('link', { name: '校方無障礙設施位置資料（PDF）（另開分頁）' });
  const corridor = within(region).getByRole('link', { name: '校方校園安全走廊（PDF 第 5 頁）（另開分頁）' });
  expect(document.getElementById(guide.getAttribute('aria-describedby')!)?.textContent)
    .toContain('不代表目前地點的入口或無障礙路線已核實');
  expect(document.getElementById(corridor.getAttribute('aria-describedby')!)?.textContent)
    .toContain('非即時道路開放、入口或無障礙導航資料');
  expect(tour.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(tour.queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
  expect(tour.getByRole('button', { name: '返回平面地圖' })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer school="other-school" {...props} />);
  expect(screen.queryByRole('region', { name: '校方校園安全與無障礙參考' })).toBeNull();
  expect(scene.create).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
});

it('disambiguates same-name campus markers before opening walking or flat-map navigation', async () => {
  const duplicatePlaces: MapLocation[] = [
    { id: 'same-a', name: '教學大樓', category: '教學', description: '', lat: 24.225, lng: 120.58 },
    { id: 'same-b', name: '教學大樓', category: '行政', description: '', lat: 24.227, lng: 120.581 },
    { id: 'same-c', name: '教學大樓', category: '教學', description: '', lat: 24.229, lng: 120.582 },
    { id: 'unique', name: '圖書館', category: '學習', description: '', lat: 24.226, lng: 120.583 },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={duplicatePlaces}
    selected={null} onSelect={onSelect} />);
  const dialog = await open();
  const picker = within(dialog).getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const options = Array.from(picker.options).filter((option) => option.value);
  expect(options.map((option) => option.text)).toEqual([
    '教學大樓（教學 · 地圖座標 24.225, 120.58 · 清單第 1 項）',
    '教學大樓（行政）',
    '教學大樓（教學 · 地圖座標 24.229, 120.582 · 清單第 3 項）',
    '圖書館',
  ]);
  expect(new Set(options.map((option) => option.text)).size).toBe(options.length);

  fireEvent.change(picker, { target: { value: 'same-c' } });
  const duplicateNotice = within(dialog).getByText(/同名地點：目前選擇/);
  expect(duplicateNotice.getAttribute('role')).toBe('status');
  expect(duplicateNotice.getAttribute('aria-live')).toBe('polite');
  expect(duplicateNotice.getAttribute('aria-atomic')).toBe('true');
  expect(duplicateNotice.textContent).toContain('24.229, 120.582，清單第 3 項');
  // A 3D marker click leaves the same visible heading. The live status must
  // change to the newly selected marker so a reader can hear the distinction.
  const sceneSelect = scene.create.mock.calls[0][2].onSelect;
  act(() => sceneSelect('same-a'));
  expect(within(dialog).getByRole('heading', { name: '教學大樓' })).toBeTruthy();
  expect(duplicateNotice.textContent).toContain('24.225, 120.58，清單第 1 項');
  expect(new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe('24.225,120.58');
  act(() => sceneSelect('same-c'));
  expect(duplicateNotice.textContent).toContain('24.229, 120.582，清單第 3 項');
  expect(new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe('24.229,120.582');
  const appleDirections = new URL(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
  expect(appleDirections.origin).toBe('https://maps.apple.com');
  expect(appleDirections.searchParams.get('daddr')).toBe('24.229,120.582');
  expect(appleDirections.searchParams.get('dirflg')).toBe('w');
  expect(appleDirections.searchParams.has('saddr')).toBe(false);
  expect(scene.create).toHaveBeenCalledTimes(1);
  // Before taking a step, assistive technology announces which duplicate POI
  // that button will select. Unambiguous adjacent places keep short labels.
  expect(within(dialog).getByRole('button', { name: '上一個地點：教學大樓（行政）' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '下一個地點' })).toBeTruthy();
  // The range control is a second way to choose destinations. Its spoken
  // value must disambiguate duplicate POIs just like the select menu.
  const progress = within(dialog).getByRole('slider', { name: /導覽進度/ }) as HTMLInputElement;
  expect(progress.getAttribute('aria-valuetext')).toBe(
    '第 3 個地點，共 4 個：教學大樓（教學 · 地圖座標 24.229, 120.582 · 清單第 3 項）',
  );
  fireEvent.change(progress, { target: { value: '0' } });
  expect(picker.value).toBe('same-a');
  expect(within(dialog).getByRole('button', { name: '下一個地點：教學大樓（行政）' })).toBeTruthy();
  expect(progress.getAttribute('aria-valuetext')).toBe(
    '第 1 個地點，共 4 個：教學大樓（教學 · 地圖座標 24.225, 120.58 · 清單第 1 項）',
  );
  fireEvent.change(progress, { target: { value: '3' } });
  expect(picker.value).toBe('unique');
  expect(progress.getAttribute('aria-valuetext')).toBe('第 4 個地點，共 4 個：圖書館');
  const previous = within(dialog).getByRole('button', {
    name: '上一個地點：教學大樓（教學 · 地圖座標 24.229, 120.582 · 清單第 3 項）',
  });
  fireEvent.click(previous);
  expect(picker.value).toBe('same-c');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '在平面地圖查看' }));
  expect(onSelect).toHaveBeenCalledWith(duplicatePlaces[2]);
});

it('filters visible destinations without silently replacing the selected navigation marker', async () => {
  const classrooms: MapLocation[] = [
    { ...places[0], id: 'a', name: '討論室', building: '甲棟', floor: '2F' },
    { ...places[1], id: 'b', name: '討論室', building: '乙棟', floor: '3F' },
    { ...places[0], id: 'c', name: '圖書館', lat: 24.229 },
  ];
  const props = { school: 'other-school', selected: classrooms[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={classrooms} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' }) as HTMLInputElement;
  const clearSearch = dialog.getByRole('button', { name: '清除地點搜尋' }) as HTMLButtonElement;
  expect(clearSearch.disabled).toBe(true);
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const values = () => Array.from(picker.options).map((option) => option.value);
  const destination = () => new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination');

  fireEvent.change(search, { target: { value: '乙棟　３ｆ' } });
  expect(values()).toEqual(['a', 'b']);
  expect(picker.value).toBe('a');
  expect(destination()).toBe('24.226,120.58');
  expect(dialog.getByText(/找到 1 個地點/).textContent).toContain('搜尋不會變更導航目的地');
  fireEvent.change(picker, { target: { value: 'b' } });
  expect(picker.value).toBe('b');
  expect(destination()).toBe('24.228,120.582');
  expect(values()).toEqual(['b']);
  fireEvent.change(search, { target: { value: '不存在的教室' } });
  expect(values()).toEqual(['b']);
  expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
  expect(destination()).toBe('24.228,120.582');
  expect(clearSearch.disabled).toBe(false);
  clearSearch.focus();
  fireEvent.click(clearSearch);
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(clearSearch.disabled).toBe(true);
  expect(values()).toEqual(['a', 'b', 'c']);
  expect(picker.value).toBe('b');
  expect(destination()).toBe('24.228,120.582');
  expect(scene.create).toHaveBeenCalledTimes(1);

  fireEvent.change(search, { target: { value: '不存在的教室' } });
  act(() => search.focus());
  view.rerender(<CampusSpatialExplorer {...props} locations={[classrooms[2]]} />);
  expect(dialog.queryByRole('searchbox', { name: '搜尋導覽地點' })).toBeNull();
  expect(document.activeElement).toBe(picker);
  expect(values()).toEqual(['', 'c']);
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();

  // Expanding the filtered map must not resurrect the hidden search or a revoked destination.
  view.rerender(<CampusSpatialExplorer {...props} locations={classrooms} />);
  const restoredSearch = dialog.getByRole('searchbox', { name: '搜尋導覽地點' }) as HTMLInputElement;
  expect(restoredSearch.value).toBe('');
  expect((dialog.getByRole('button', { name: '清除地點搜尋' }) as HTMLButtonElement).disabled).toBe(true);
  expect(values()).toEqual(['', 'a', 'b', 'c']);
  expect(picker.value).toBe('');
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  fireEvent.change(picker, { target: { value: 'c' } });
  expect(destination()).toBe('24.229,120.58');
});

it.each(['clear', 'confirm'] as const)('hands focus from the removed %s search control to the unselected picker', async (control) => {
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = within(await open());
  fireEvent.change(dialog.getByRole('searchbox', { name: '搜尋導覽地點' }), { target: { value: '宿舍' } });
  const button = control === 'clear'
    ? dialog.getByRole('button', { name: '清除地點搜尋' })
    : dialog.getByRole('button', { name: '選擇：本校宿舍' });
  act(() => button.focus());
  expect(document.activeElement).toBe(button);

  view.rerender(<CampusSpatialExplorer {...props} locations={[places[1]]} />);
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).toBe(picker);
  expect(picker.value).toBe('');
  expect(Array.from(picker.options).map((option) => option.value)).toEqual(['', places[1].id]);
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(dialog.queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
  expect(props.onSelect).not.toHaveBeenCalled();
});

it('hands focus to the picker when a refreshed search becomes ambiguous and removes its confirmation', async () => {
  const props = { school: 'other-school', selected: null, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' }) as HTMLInputElement;
  fireEvent.change(search, { target: { value: '宿舍' } });
  const confirm = dialog.getByRole('button', { name: '選擇：本校宿舍' });
  act(() => confirm.focus());

  const otherDorm = { ...places[1], id: 'other-dorm', name: '另一間宿舍', lat: 24.229 };
  view.rerender(<CampusSpatialExplorer {...props} locations={[...places, otherDorm]} />);
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  expect(confirm.isConnected).toBe(false);
  expect(search.value).toBe('宿舍');
  expect(document.activeElement).toBe(picker);
  expect(picker.value).toBe('');
  expect(dialog.getByText(/找到 2 個地點/)).toBeTruthy();
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(props.onSelect).not.toHaveBeenCalled();
});

it.each(['navigation', 'picker', 'blur'] as const)('does not recover search focus after a deliberate move to %s', async (focusTarget) => {
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const navigation = dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const destination = navigation.getAttribute('href');
  const focused = focusTarget === 'navigation' ? navigation : focusTarget === 'picker' ? picker : document.body;
  act(() => {
    search.focus();
    if (focusTarget === 'blur') search.blur();
    else focused.focus();
  });
  expect(document.activeElement).toBe(focused);

  view.rerender(<CampusSpatialExplorer {...props} locations={[places[0]]} />);
  expect(search.isConnected).toBe(false);
  expect(document.activeElement).toBe(focused);
  expect(picker.value).toBe(places[0].id);
  expect(navigation.getAttribute('href')).toBe(destination);
  view.rerender(<CampusSpatialExplorer {...props} locations={places} />);
  expect(document.activeElement).toBe(focused);
});

it('hands removed search focus to the existing return action when no valid coordinates remain', async () => {
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = within(await open());
  act(() => dialog.getByRole('searchbox', { name: '搜尋導覽地點' }).focus());

  view.rerender(<CampusSpatialExplorer {...props} locations={[{ ...places[0], lat: NaN }]} />);
  const back = dialog.getByRole('button', { name: '返回平面地圖' });
  expect(document.activeElement).toBe(back);
  expect(dialog.getByText('目前沒有可用的地點座標。')).toBeTruthy();
  expect(dialog.queryByRole('combobox', { name: '想去哪裡' })).toBeNull();
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(props.onSelect).not.toHaveBeenCalled();
  fireEvent.click(back);
  expect(screen.queryByRole('dialog', { name: '校園空間導覽' })).toBeNull();
});

it.each(['retained', 'other-control', 'leave-and-return', 'unmount'] as const)(
  'rechecks recovered search visibility after late controls become ready (%s)', async (focusMove) => {
    const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
    const view = render(<CampusSpatialExplorer {...props} locations={places} />);
    const dialog = within(await open());
    const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
    const picker = dialog.getByRole('combobox', { name: '想去哪裡' });
    const toolbarAtReveal: boolean[] = [];
    const reveal = vi.fn(() => {
      toolbarAtReveal.push(Boolean(dialog.queryByRole('group', { name: '調整空間視角' })));
    });
    Object.defineProperty(picker, 'scrollIntoView', { configurable: true, value: reveal });
    // Hold the replacement scene in its real deferred state. Its toolbar
    // returns in a later ready commit, after the parent's initial handoff.
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { intersection = callback; }
      observe(target: Element) {
        intersection?.([observerEntry(target, false)], this as unknown as IntersectionObserver);
      }
      disconnect = disconnect;
    });
    act(() => search.focus());
    view.rerender(<CampusSpatialExplorer {...props} locations={[places[1]]} />);
    expect(document.activeElement).toBe(picker);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(dialog.queryByRole('group', { name: '調整空間視角' })).toBeNull();
    const host = dialog.getByRole('group', { name: '校園地點空間圖' });
    const resume = intersection!;
    const focus = vi.spyOn(picker, 'focus');
    const other = dialog.getByRole('button', { name: '俯視' });
    if (focusMove === 'unmount') {
      view.unmount();
    } else if (focusMove !== 'retained') {
      act(() => other.focus());
      if (focusMove === 'leave-and-return') act(() => picker.focus());
    }
    focus.mockClear();
    await act(async () => {
      resume([observerEntry(host, true, new DOMRect(0, 0, 400, 300))], {} as IntersectionObserver);
    });
    if (focusMove !== 'unmount') {
      await waitFor(() => expect(dialog.getByRole('group', { name: '調整空間視角' })).toBeTruthy());
      expect(document.activeElement).toBe(focusMove === 'other-control' ? other : picker);
    }
    expect(focus).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledTimes(focusMove === 'retained' ? 2 : 1);
    if (focusMove === 'retained') expect(toolbarAtReveal.at(-1)).toBe(true);
    focus.mockRestore();
  },
);

it('finds destinations by recorded facilities without changing or starting navigation', async () => {
  // Synthetic facility records; not a claim of physical accessibility.
  const facilityPlaces: MapLocation[] = [
    { ...places[0], facilities: ['飲水機', '電梯'], floor: '2F' },
    { ...places[1], facilities: ['飲水機', '洗衣機'], floor: '3F' },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={facilityPlaces} selected={facilityPlaces[0]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const destination = () => new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination');

  fireEvent.change(search, { target: { value: '飲水機' } });
  expect(dialog.getByText(/找到 2 個地點/)).toBeTruthy();
  expect(dialog.queryByRole('button', { name: /^選擇：/ })).toBeNull();
  fireEvent.change(search, { target: { value: '洗衣機　３ｆ' } });
  expect(dialog.getByText(/找到 1 個地點/)).toBeTruthy();
  expect(picker.value).toBe('library');
  expect(destination()).toBe('24.226,120.58');
  fireEvent.click(dialog.getByRole('button', { name: '選擇：本校宿舍' }));
  expect(picker.value).toBe('dorm');
  expect(destination()).toBe('24.228,120.582');
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.change(search, { target: { value: '不存在的設施' } });
  expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
  expect(destination()).toBe('24.228,120.582');
});

it.each([
  { school: 'pu', variant: 'verified', matches: true },
  { school: 'pu', variant: 'displaced', matches: false },
  { school: 'pu', variant: 'reclassified', matches: false },
  { school: 'other-school', variant: 'verified', matches: false },
])('limits published department aliases to the verified Hall ($school / $variant)', async ({ school, variant, matches }) => {
  const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const destination: MapLocation = variant === 'displaced'
    ? { ...hall, lat: hall.lat + 0.001 }
    : variant === 'reclassified' ? { ...hall, category: '行政' } : { ...hall };
  // A free-text description is not an independently verified department alias.
  const library = { ...places[0], description: '資訊管理學系' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school={school} locations={[library, destination]} selected={library} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  for (const value of ['資訊管理學系', '人工智慧應用學系', '資訊工程學系', '資訊學院', '資管系', '資工系', '台灣文學系', '管理碩士在職專班', 'EMBA', '會計室', '校友聯絡暨就業輔導室', '國際暨兩岸事務處', '校長室', '副校長室', '秘書室', '研發處', '人事室']) {
    fireEvent.change(search, { target: { value } });
    expect(dialog.getByText(matches ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(picker.value).toBe('library');
    expect(Boolean(dialog.queryByRole('button', { name: '選擇：主顧樓' }))).toBe(matches);
  }
  for (const value of ['資訊管理學系 4樓', '資管系４Ｆ', '5F 資工系', 'EMBA 6F', '會計室7樓', '研發處8F', '主顧樓 資管系4F', '5F 主顧樓 資工系', 'EMBA 主顧樓 6F', '資管系 4 F', '資管系4 F', '主顧樓 資管系 ４　樓', '4 F 資管系']) {
    fireEvent.change(search, { target: { value } });
    expect(dialog.getByText(matches ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(Boolean(dialog.queryByText(/校方公開單位樓層僅供找校舍參考/))).toBe(matches);
    expect(picker.value).toBe('library');
  }
  for (const value of ['資訊管理學系 5樓', '資工系4F', 'EMBA 7F', '主顧樓4F', '4F', '資管系 B1F', '資管系 4F 5F', '文興樓 資管系4F', '主顧 資管系4F', '主顧樓 資管系5F', '主顧樓 資管系 資工系4F', '主顧樓 主顧樓 4F', '主顧樓 4F 5F', '資管系 4 F 5 F', '資管系 1 4 F', '資管系 5 F', '資管系 B 4 F', '入口', '教室']) {
    fireEvent.change(search, { target: { value } });
    expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
  }
  if (matches) {
    fireEvent.change(search, { target: { value: '資管系4F' } });
    fireEvent.click(dialog.getByRole('button', { name: '選擇：主顧樓' }));
    expect(picker.value).toBe(hall.id);
    expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
      .searchParams.get('destination')).toBe(`${hall.lat},${hall.lng}`);
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([
  { school: 'pu', moved: false, matches: true },
  { school: 'pu', moved: true, matches: false },
  { school: 'other-school', moved: false, matches: false },
])('finds only published service office floors ($school / moved=$moved)', async ({ school, moved, matches }) => {
  const wenxing = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-wenxing')!;
  const siyuan = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-siyuan')!;
  const destinations = [wenxing, siyuan].map((place) => moved
    ? { ...place, lat: place.lat + 0.001 } : { ...place });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school={school} locations={[places[0], ...destinations]} selected={places[0]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  for (const [query, place] of [
    ['學務處3F', wenxing], ['學生事務處３樓', wenxing],
    ['2F 綜合業務組', wenxing], ['教務處綜合業務組2樓', wenxing],
    ['管理學院3F', siyuan], ['管理學院辦公室３樓', siyuan],
    ['文興樓 學務處3F', wenxing], ['3F 管理學院 思源樓', siyuan],
    ['文興樓 學務處 3 F', wenxing], ['管理學院 ３　樓 思源樓', siyuan],
  ] as const) {
    fireEvent.change(search, { target: { value: query } });
    expect(dialog.getByText(matches ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(Boolean(dialog.queryByText(/校方公開單位樓層僅供找校舍參考/))).toBe(matches);
    expect(picker.value).toBe(places[0].id);
    expect(Boolean(dialog.queryByRole('button', { name: '選擇：' + place.name }))).toBe(matches);
  }
  for (const query of ['學務處2F', '教務處2F', '綜合業務組3F', '文興樓3F',
    '管理學院2F', '思源樓3F', '管理學院303', '管理學院B3F', '3F', '綜合業務組2F 3F',
    '思源樓 學務處3F', '文興樓 管理學院3F', '文興 學務處3F', '思源樓 管理學院2F']) {
    fireEvent.change(search, { target: { value: query } });
    expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
  }
  if (matches) {
    fireEvent.change(search, { target: { value: '管理學院3F' } });
    fireEvent.click(dialog.getByRole('button', { name: '選擇：思源樓' }));
    expect(picker.value).toBe(siyuan.id);
    expect(dialog.getByText('思源樓 · 校方公開樓層資訊')).toBeTruthy();
    expect(dialog.getByText('管理學院辦公室：303 室。')).toBeTruthy();
    expect(dialog.getByRole('link', { name: '查看管理學院辦公室位置（另開分頁）' }).getAttribute('href'))
      .toBe('https://mgt.pu.edu.tw/p/406-1010-66734%2Cr740.php?Lang=zh-tw');
    expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
      .searchParams.get('destination')).toBe(`${siyuan.lat},${siyuan.lng}`);
  }
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.change(picker, { target: { value: wenxing.id } });
  expect(Boolean(dialog.queryByText('文興樓 · 校方公開樓層資訊'))).toBe(matches);
  expect(Boolean(dialog.queryByRole('link', { name: '查看學務處辦公室位置（另開分頁）' }))).toBe(matches);
  expect(Boolean(dialog.queryByRole('link', { name: '查看綜合業務組辦公室位置（另開分頁）' }))).toBe(matches);
  expect(dialog.queryByText('思源樓 · 校方公開樓層資訊')).toBeNull();
  fireEvent.change(picker, { target: { value: siyuan.id } });
  expect(Boolean(dialog.queryByText('思源樓 · 校方公開樓層資訊'))).toBe(matches);
  expect(Boolean(dialog.queryByRole('link', { name: '查看管理學院辦公室位置（另開分頁）' }))).toBe(matches);
  expect(dialog.queryByText('文興樓 · 校方公開樓層資訊')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([
  { school: 'pu', variant: 'verified', matches: true },
  { school: 'pu', variant: 'displaced', matches: false },
  { school: 'pu', variant: 'renamed', matches: false },
  { school: 'other-school', variant: 'verified', matches: false },
])('finds published library facility floors without inventing room destinations ($school / $variant)', async ({ school, variant, matches }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const destination: MapLocation = variant === 'displaced'
    ? { ...library, lat: library.lat + 0.004 }
    : variant === 'renamed' ? { ...library, name: '圖書館（待核對）' } : library;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school={school} locations={[places[1], destination]} selected={places[1]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  // Look the link up by its accessible name only when the previous one has left the document:
  // dozens of searches each recomputing every accessible name made this test outlast its timeout.
  let walkingLink: HTMLElement | null = null;
  const directions = () => {
    if (!walkingLink?.isConnected) walkingLink = dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' });
    return new URL(walkingLink.getAttribute('href')!).searchParams.get('destination');
  };
  for (const value of ['討論室', '數位學習中心', '蓋夏廳', '自習室 B2F', '自習室地下2樓', '自習室 B2', '自習室 Ｂ２',
    '期刊室 B1', '期刊室 B2', '蓋夏圖書館 自習室 B2',
    '自習室B2', '自習室Ｂ２', '期刊室B1', '期刊室B2', '蓋夏圖書館 自習室B2',
    '流通櫃檯1F', '借還書服務 1樓', '數位學習中心２Ｆ', '討論室3F', '討論室4F',
    '討論室6F', '討論室8F', '蓋夏廳10F', '蓋夏圖書館 討論室 8 F',
    '期刊室', '期刊室B1F', '期刊室地下2樓', '自助借書機1F', '音樂欣賞室2樓']) {
    fireEvent.change(search, { target: { value } });
    expect(dialog.getByText(matches ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(picker.value).toBe(places[1].id);
    expect(directions()).toBe(`${places[1].lat},${places[1].lng}`);
  }
  for (const value of ['討論室5F', '討論室7F', '自習室1F', '數位學習中心3F',
    '蓋夏廳9F', '討論室3F 4F', '8F', '蓋夏圖書館8F', '主顧樓 討論室8F',
    '期刊室1F', '自助借書機2F', '音樂欣賞室3F', '期刊室B3F',
    '自習室 B1', '自習室 B201', '期刊室 B3', 'B2', '自習室 B1 B2',
    '自習室B1', '自習室B201', '期刊室B3', '自習室B2 B1', '蓋夏圖書館B2', '主顧樓 自習室B2',
    '蓋夏圖書館 B1', '蓋夏圖書館Ｂ２', '蓋夏圖書館 B 2', 'Gaesia Library B2', 'Luking Library B1']) {
    fireEvent.change(search, { target: { value } });
    expect(dialog.queryByText(/沒有符合的地點/), value).toBeTruthy();
    expect(dialog.queryByText(/依校方樓別資料尋找校舍/), value).toBeNull();
    expect(picker.value).toBe(places[1].id);
    expect(directions()).toBe(`${places[1].lat},${places[1].lng}`);
  }
  if (matches) {
    fireEvent.change(search, { target: { value: '討論室8F' } });
    fireEvent.click(dialog.getByRole('button', { name: '選擇：蓋夏圖書館' }));
    expect(picker.value).toBe(library.id);
    expect(directions()).toBe(`${library.lat},${library.lng}`);
    expect(dialog.getByText(/依圖書館公開樓層總覽整理/).textContent).toContain('未查證室內座標、入口或通行路線');
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it.each(['pu', 'other-school'])('offers the official classroom reference only on an unmatched Providence search (%s)', async (school) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school={school} locations={places} selected={places[0]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const classroomLink = () => dialog.queryByRole('link', { name: '查看校方教室設備及借用清單（另開分頁）' });
  expect(classroomLink()).toBeNull();
  fireEvent.change(search, { target: { value: 'ZZ999' } });
  expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
  expect(picker.value).toBe(places[0].id);
  expect(Boolean(classroomLink())).toBe(school === 'pu');
  if (school === 'pu') {
    expect(classroomLink()?.getAttribute('href'))
      .toBe('https://dorac.pu.edu.tw/p/405-1059-35479%2Cc3643.php?Lang=zh-tw');
    expect(classroomLink()?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dialog.getByText(/清單不代表目前教室位置或通行路線已核實/)).toBeTruthy();
  }
  expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe(`${places[0].lat},${places[0].lng}`);
  fireEvent.change(search, { target: { value: '圖書館' } });
  expect(classroomLink()).toBeNull();
  fireEvent.change(search, { target: { value: 'ZZ999' } });
  fireEvent.click(dialog.getByRole('button', { name: '清除地點搜尋' }));
  expect(classroomLink()).toBeNull();
  expect(picker.value).toBe(places[0].id);
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([
  { school: 'pu', moved: false, matches: true },
  { school: 'pu', moved: true, matches: false },
  { school: 'other-school', moved: false, matches: false },
])('uses sourced classroom codes in the spatial picker ($school / moved=$moved)', async ({ school, moved, matches }) => {
  const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const renyuan = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  const destinations = [hall, renyuan].map((place) => moved
    ? { ...place, lat: place.lat + 0.001 } : { ...place });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school={school} locations={[places[0], ...destinations]} selected={places[0]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  for (const [query, name] of [['ＰＨ３０３', hall.name], ['AK-303', renyuan.name]] as const) {
    fireEvent.change(search, { target: { value: query } });
    expect(dialog.getByText(matches ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(Boolean(dialog.queryByText(/依校方樓別資料尋找校舍/))).toBe(matches);
    const codeSource = dialog.queryByRole('link', { name: '查看校方樓別簡稱表（另開分頁）' });
    const classroomSource = dialog.queryByRole('link', { name: '查看校方教室設備及借用清單（另開分頁）' });
    expect(Boolean(codeSource)).toBe(matches);
    expect(Boolean(classroomSource)).toBe(school === 'pu');
    if (matches) {
      expect(codeSource?.getAttribute('href')).toBe('https://dorac.pu.edu.tw/p/16-1059-71708.php?Lang=zh-tw');
      expect(classroomSource?.getAttribute('href')).toBe('https://dorac.pu.edu.tw/p/405-1059-35479%2Cc3643.php?Lang=zh-tw');
      for (const link of [codeSource, classroomSource]) {
        expect(link?.getAttribute('target')).toBe('_blank');
        expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
      }
      expect(dialog.getByText(/僅供核對，非已驗證的教室位置/)).toBeTruthy();
    }
    expect(Boolean(dialog.queryByRole('button', { name: '選擇：' + name }))).toBe(matches);
    expect(picker.value).toBe(places[0].id);
  }
  for (const query of ['PHxyz303', 'PH3F', 'AK303 / PH303', 'ZZ999']) {
    fireEvent.change(search, { target: { value: query } });
    expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
    expect(dialog.queryByText(/依校方樓別資料尋找校舍/)).toBeNull();
    expect(dialog.queryByRole('link', { name: '查看校方樓別簡稱表（另開分頁）' })).toBeNull();
  }
  if (matches) {
    fireEvent.change(search, { target: { value: 'AK303' } });
    fireEvent.click(dialog.getByRole('button', { name: '選擇：' + renyuan.name }));
    expect(picker.value).toBe(renyuan.id);
    expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
      .searchParams.get('destination')).toBe(`${renyuan.lat},${renyuan.lng}`);
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it.each(['complete', 'hidden-name', 'duplicate-id', 'relocated', 'removed', 'foreign-name'] as const)(
  'checks classroom suggestions against the unfiltered catalogue (%s)', async (scenario) => {
    const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
    const visible = [places[0], { ...hall }];
    // Synthetic conflicting POI, not a claim that a real stop has this name.
    const hidden = { ...places[1], id: 'fixture-hidden', name: 'PH303', category: '公車站', schoolId: 'pu' };
    const foreign = { ...hidden, schoolId: 'other-school' };
    const catalogue: MapLocation[] = scenario === 'hidden-name' ? [...visible, hidden]
      : scenario === 'duplicate-id' ? [...visible, { ...hall }]
      : scenario === 'relocated' ? [places[0], { ...hall, lat: hall.lat + 0.0001 }]
      : scenario === 'removed' ? [places[0]]
      : scenario === 'foreign-name' ? [...visible, foreign]
      : visible;
    const expected = scenario === 'complete' || scenario === 'foreign-name';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 503, headers: { get: () => null }, body: null,
    }));
    const onSelect = vi.fn();
    render(<CampusSpatialExplorer school="pu" locations={visible} sourceLocations={catalogue}
      selected={places[0]} onSelect={onSelect} />);
    const dialog = within(await open());
    fireEvent.change(dialog.getByRole('searchbox', { name: '搜尋導覽地點' }), {
      target: { value: 'PH303' },
    });
    expect(dialog.getByText(expected ? /找到 1 個地點/ : /沒有符合的地點/)).toBeTruthy();
    expect(Boolean(dialog.queryByRole('button', { name: '選擇：' + hall.name }))).toBe(expected);
    expect((dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement).value).toBe(places[0].id);
    expect(onSelect).not.toHaveBeenCalled();
  },
);

it('confirms a unique search destination with Enter but not during IME or ambiguous searches', async () => {
  const rows: MapLocation[] = [
    { ...places[0], id: 'a', name: '討論室', building: '甲棟', floor: '2F' },
    { ...places[1], id: 'b', name: '討論室', building: '乙棟', floor: '3F' },
    { ...places[0], id: 'c', name: '圖書館', lat: 24.229 },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={rows} selected={rows[0]} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  for (const query of ['', '不存在', '討論室']) {
    fireEvent.change(search, { target: { value: query } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(picker.value).toBe('a');
  }
  act(() => search.focus());
  fireEvent.change(search, { target: { value: '乙棟' } });
  expect(dialog.getByText(/按 Enter 或選擇按鈕確認地點/)).toBeTruthy();
  expect(picker.value).toBe('a');
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(search, { key: 'Enter', repeat: true });
  for (const modifiers of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    fireEvent.keyDown(search, { key: 'Enter', ...modifiers });
    expect(picker.value).toBe('a');
    expect(document.activeElement).toBe(search);
  }
  expect(picker.value).toBe('a');
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(picker.value).toBe('b');
  expect(document.activeElement).toBe(dialog.getByRole('button', { name: /^選擇：/ }));
  expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe('24.228,120.582');
  expect(onSelect).not.toHaveBeenCalled();
});

it('matches recorded floor aliases exactly without guessing floors from other fields', async () => {
  // Synthetic labels, not verified campus floor information.
  const rows: MapLocation[] = [
    { ...places[0], id: 'third', name: '甲棟', floor: '3F' },
    { ...places[1], id: 'thirteenth', name: '乙棟', floor: '13 F' },
    { ...places[0], id: 'chinese', name: '丙棟', lat: 24.229, floor: '3樓' },
    { ...places[1], id: 'unknown', name: '3F 標籤', lat: 24.230, floor: undefined },
  ];
  render(<CampusSpatialExplorer school="other-school" locations={rows} selected={null} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const values = () => Array.from(picker.options).map((option) => option.value);
  for (const query of ['3F', '３樓', '3 F', '３　樓']) {
    fireEvent.change(search, { target: { value: query } });
    expect(values()).toEqual(['', 'third', 'chinese']);
    expect(dialog.getByText(/找到 2 個地點/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /^選擇：/ })).toBeNull();
  }
  fireEvent.change(search, { target: { value: '乙棟 13樓' } });
  expect(values()).toEqual(['', 'thirteenth']);
  expect(dialog.getByRole('button', { name: '選擇：乙棟' })).toBeTruthy();
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  fireEvent.change(search, { target: { value: '99樓' } });
  expect(values()).toEqual(['']);
  expect(dialog.getByText(/沒有符合的地點/)).toBeTruthy();
});

it('matches explicit basement floor aliases without mixing above-ground floors or room codes', async () => {
  // Synthetic floor labels only; no real campus floor or facility claim.
  const rows: MapLocation[] = [
    { ...places[0], id: 'basement', name: '甲棟', floor: 'B1F', facilities: ['飲水機'] },
    { ...places[1], id: 'deep', name: '乙棟', floor: 'B 11 F' },
    { ...places[0], id: 'chinese', name: '丙棟', lat: 24.229, floor: '地下1樓' },
    { ...places[1], id: 'ground', name: '丁棟', lat: 24.230, floor: '1F' },
    { ...places[0], id: 'room', name: 'B1F 標籤', lat: 24.231, floor: undefined },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={rows} selected={null} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const values = () => Array.from(picker.options).map((option) => option.value);
  for (const query of ['B1F', 'Ｂ１Ｆ', '地下1樓', 'B1樓', 'B 1 F', '地下 1 樓']) {
    fireEvent.change(search, { target: { value: query } });
    expect(values()).toEqual(['', 'basement', 'chinese']);
    expect(dialog.queryByRole('button', { name: /^選擇：/ })).toBeNull();
  }
  for (const [query, id] of [['地下11樓', 'deep'], ['1樓', 'ground'], ['飲水機 地下1樓', 'basement']]) {
    fireEvent.change(search, { target: { value: query } });
    expect(values()).toEqual(['', id]);
    expect(picker.value).toBe('');
    expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  }
  fireEvent.change(search, { target: { value: '地下99樓' } });
  expect(values()).toEqual(['']);
  expect(onSelect).not.toHaveBeenCalled();
});

it('finds compact Chinese building and floor queries without inferring classroom locations', async () => {
  // Synthetic recorded floors only; no claim about actual campus rooms.
  const rows: MapLocation[] = [
    { ...places[0], id: 'third', name: '甲棟', floor: '3F' },
    { ...places[1], id: 'thirteenth', name: '甲棟', floor: '13F' },
    { ...places[0], id: 'basement', name: '乙棟', lat: 24.229, floor: 'B1F' },
    { ...places[1], id: 'unknown', name: '丙棟3F', lat: 24.230, floor: undefined },
    { ...places[0], id: 'room', name: 'A304F', lat: 24.231, floor: undefined },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={rows} selected={null} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  for (const [query, expected] of [
    ['甲棟3F', 'third'], ['甲棟１３樓', 'thirteenth'], ['乙棟地下1樓', 'basement'],
    ['乙棟Ｂ１Ｆ', 'basement'], ['A304F', 'room'],
    ['甲棟3 F', 'third'], ['乙棟地下 1 樓', 'basement'], ['乙棟 B 1 F', 'basement'],
    ['甲棟，3F', 'third'], ['甲棟、１３ 樓', 'thirteenth'],
    ['乙棟，地下 1 樓', 'basement'], ['乙棟、B 1 F', 'basement'],
    ['甲棟（3F）', 'third'], ['甲棟 (１３ 樓)', 'thirteenth'],
    ['乙棟（地下 1 樓）', 'basement'], ['乙棟 (B 1 F)', 'basement'],
  ]) {
    fireEvent.change(search, { target: { value: query } });
    expect(Array.from(picker.options).map((option) => option.value)).toEqual(['', expected]);
    expect(picker.value).toBe('');
    expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  }
  for (const query of ['丙棟3F', '丙棟3 F', '甲棟 1 3 F', '甲棟 3 F 13 F',
    '丙棟，3F', '甲棟，3F101', '丙棟（3F）', '甲棟（3F101）', '甲棟（1 3 F）', '甲棟（3F）101', '甲棟，1 3 F', '甲棟，3F 13F', 'A,304F']) {
    fireEvent.change(search, { target: { value: query } });
    expect(Array.from(picker.options).map((option) => option.value)).toEqual(['']);
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it('requires an explicit selection even when destination search finds a single result', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={null} onSelect={vi.fn()} />);
  const dialog = within(await open());
  fireEvent.change(dialog.getByRole('searchbox', { name: '搜尋導覽地點' }), { target: { value: '圖書館' } });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  expect(Array.from(picker.options).map((option) => option.value)).toEqual(['', 'library']);
  expect(picker.value).toBe('');
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  fireEvent.change(picker, { target: { value: 'library' } });
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('offers an explicit direct choice only for a unique search result and never launches navigation', async () => {
  const classrooms: MapLocation[] = [
    { ...places[0], id: 'a', name: '討論室', building: '甲棟', floor: '2F' },
    { ...places[1], id: 'b', name: '討論室', building: '乙棟', floor: '3F' },
  ];
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={classrooms} selected={null} onSelect={onSelect} />);
  const dialog = within(await open());
  const search = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const directChoice = () => dialog.queryByRole('button', { name: /^選擇：/ });
  expect(directChoice()).toBeNull();
  fireEvent.change(search, { target: { value: '討論室' } });
  expect(directChoice()).toBeNull();
  fireEvent.change(search, { target: { value: '乙棟　３ｆ' } });
  const button = dialog.getByRole('button', { name: /^選擇：討論室.*乙棟.*3F/ });
  expect(picker.value).toBe('');
  expect(dialog.queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  // A touch browser can dispatch click without focusing the button first.
  act(() => search.focus());
  expect(document.activeElement).toBe(search);
  fireEvent.click(button);
  expect(picker.value).toBe('b');
  expect(document.activeElement).toBe(button);
  expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe('24.228,120.582');
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.change(search, { target: { value: '未知地點' } });
  expect(directChoice()).toBeNull();
  expect(picker.value).toBe('b');
});

it('includes existing building and floor context in duplicate destination controls without claiming an entrance', async () => {
  // Synthetic records only: neither building nor room names are campus evidence.
  const classrooms: MapLocation[] = [
    { id: 'room-a', name: '討論室', category: '教學', description: '', building: '甲棟', floor: '2F', lat: 24.225, lng: 120.58 },
    { id: 'room-b', name: '討論室', category: '教學', description: '', building: '乙棟', floor: '3F', lat: 24.227, lng: 120.581 },
    { id: 'room-c', name: '討論室', category: '教學', description: '', lat: 24.229, lng: 120.582 },
  ];
  render(<CampusSpatialExplorer school="other-school" locations={classrooms}
    selected={classrooms[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
  const options = Array.from(picker.options).map((option) => option.text);
  expect(options).toEqual([
    '討論室（教學 · 地點資料：甲棟 · 樓層：2F · 地圖座標 24.225, 120.58 · 清單第 1 項）',
    '討論室（教學 · 地點資料：乙棟 · 樓層：3F · 地圖座標 24.227, 120.581 · 清單第 2 項）',
    '討論室（教學 · 地圖座標 24.229, 120.582 · 清單第 3 項）',
  ]);
  fireEvent.click(dialog.getByRole('button', { name: `下一個地點：${options[1]}` }));
  expect(picker.value).toBe('room-b');
  expect(dialog.getByRole('slider', { name: /導覽進度/ }).getAttribute('aria-valuetext')).toContain(options[1]);
  expect(dialog.getByText(/同名地點：目前選擇/).textContent).toContain('地點資料：乙棟 · 樓層：3F');
  expect(dialog.getByText(/導航僅以目前地點標記為目的地/).textContent).toContain('並非已核實的校舍入口');
  expect(new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('destination')).toBe('24.227,120.581');
  expect(new URL(dialog.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!)
    .searchParams.get('daddr')).toBe('24.227,120.581');
  fireEvent.change(picker, { target: { value: 'room-c' } });
  expect(dialog.getByText(/同名地點：目前選擇/).textContent).not.toContain('地點資料：');
});

it('shows the original marker coordinate and updates both navigation destinations on selection', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const picker = within(dialog).getByRole('combobox', { name: '想去哪裡' });
  expect(within(dialog).getByText('地圖標記座標：24.226, 120.58（非建築入口）')).toBeTruthy();

  fireEvent.change(picker, { target: { value: 'dorm' } });
  expect(within(dialog).getByText('地圖標記座標：24.228, 120.582（非建築入口）')).toBeTruthy();
  const google = new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  const apple = new URL(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
  expect(google.searchParams.get('destination')).toBe('24.228,120.582');
  expect(apple.searchParams.get('daddr')).toBe('24.228,120.582');
});

it('preserves the flat-map route origin only for the matching spatial destination and current endpoints', async () => {
  const mapRoute: [MapLocation, MapLocation] = [places[0], places[1]];
  const props = { school: 'other-school', locations: places, selected: places[1], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} mapRoute={mapRoute} />);
  const dialog = within(await open());
  const origin = () => [
    new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('origin'),
    new URL(dialog.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('saddr'),
  ];
  expect(origin()).toEqual(['24.226,120.58', '24.226,120.58']);
  expect(dialog.getByText(/沿用平面地圖設定的起點/).textContent).toContain(places[0].name);
  expect(dialog.queryByText(/請在外部地圖確認起點後再出發/)).toBeNull();

  const picker = dialog.getByRole('combobox', { name: '想去哪裡' });
  fireEvent.change(picker, { target: { value: places[0].id } });
  expect(origin()).toEqual([null, null]);
  expect(dialog.getByText(/目前目的地與平面地圖路線不同，未沿用原起點/).textContent).toContain('請在外部地圖確認起點後再出發');
  fireEvent.change(picker, { target: { value: places[1].id } });
  expect(origin()).toEqual(['24.226,120.58', '24.226,120.58']);
  expect(dialog.queryByText(/未沿用原起點/)).toBeNull();

  view.rerender(<CampusSpatialExplorer {...props} mapRoute={mapRoute}
    locations={[{ ...places[0], lat: 24.227 }, places[1]]} />);
  expect(origin()).toEqual([null, null]);
  expect(dialog.queryByText(/沿用平面地圖設定的起點/)).toBeNull();
  const note = dialog.getByText(/原平面地圖路線的起訖地點已無法確認，未沿用原起點/);
  expect(note.textContent).toContain('請在外部地圖確認起點後再出發');
  for (const name of ['開啟步行導航（另開分頁）', '開啟 Apple 地圖步行導航（另開分頁）']) {
    expect(dialog.getByRole('link', { name }).getAttribute('aria-describedby')).toBe(note.id);
  }


  view.rerender(<CampusSpatialExplorer {...props} mapRoute={[
    { ...places[0], lat: 0, lng: 0 },
    places[1],
  ]} />);
  expect(origin()).toEqual([null, null]);
  expect(dialog.queryByText(/沿用平面地圖設定的起點/)).toBeNull();


  view.rerender(<CampusSpatialExplorer {...props} mapRoute={null} />);
  expect(origin()).toEqual([null, null]);
  expect(dialog.getByText(/目前未指定起點/).textContent).toContain('請在外部地圖確認起點後再出發');
  expect(dialog.queryByText(/未沿用原起點/)).toBeNull();
});

it('does not hand off zero-distance walking routes between distinct co-located POIs', async () => {
  const nearby: MapLocation = {
    ...places[0], id: 'shared-marker', name: '同座標的另一個地點',
    lat: places[1].lat, lng: places[1].lng,
  };
  // Keep another distinct coordinate so the spatial model is projectable.
  const locations = [...places, nearby];
  const props = { school: 'other-school', locations, selected: places[1], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} mapRoute={[nearby, places[1]]} />);
  const dialog = within(await open());
  const links = () => [
    new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!),
    new URL(dialog.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!),
  ];
  const [google, apple] = links();
  expect(google.searchParams.get('origin')).toBeNull();
  expect(apple.searchParams.get('saddr')).toBeNull();
  expect(google.searchParams.get('destination')).toBe('24.228,120.582');
  expect(apple.searchParams.get('daddr')).toBe('24.228,120.582');
  const note = dialog.getByText(/原平面地圖起訖標記座標相同，未沿用原起點/);
  expect(note.textContent).toContain('請在外部地圖確認起點後再出發');
  expect(dialog.queryByText(/沿用平面地圖設定的起點/)).toBeNull();
  for (const name of ['開啟步行導航（另開分頁）', '開啟 Apple 地圖步行導航（另開分頁）']) {
    expect(dialog.getByRole('link', { name }).getAttribute('aria-describedby')).toBe(note.id);
  }
  view.rerender(<CampusSpatialExplorer {...props} mapRoute={[places[0], places[1]]} />);
  const [googleAfter, appleAfter] = links();
  expect(googleAfter.searchParams.get('origin')).toBe('24.226,120.58');
  expect(appleAfter.searchParams.get('saddr')).toBe('24.226,120.58');
  expect(dialog.queryByText(/起訖標記座標相同/)).toBeNull();
});

it('revalidates flat-map route endpoints against the full catalogue even when conflicts are hidden by filtering', async () => {
  const mapRoute: [MapLocation, MapLocation] = [places[0], places[1]];
  const props = { school: 'other-school', locations: places, selected: places[1], onSelect: vi.fn(), mapRoute };
  const view = render(<CampusSpatialExplorer {...props} sourceLocations={[...places]} />);
  const dialog = within(await open());
  const origin = () => [
    new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('origin'),
    new URL(dialog.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('saddr'),
  ];
  const expectedOrigin = ['24.226,120.58', '24.226,120.58'];
  expect(origin()).toEqual(expectedOrigin);

  const catalogues: MapLocation[][] = [
    [...places, { ...places[0], lat: 24.229 }],
    [...places, { id: places[1].id } as MapLocation],
    [...places, { id: ' ' + places[0].id + '\t' } as MapLocation],
    [...places, { id: '\u3000' + places[1].id } as MapLocation],
    [{ ...places[0], lat: 24.229 }, ...places.slice(1)],
    [places[0], { ...places[1], name: '已更新地點' }, ...places.slice(2)],
    places.slice(1),
    [places[0], ...places.slice(2)],
  ];
  for (const catalogue of catalogues) {
    view.rerender(<CampusSpatialExplorer {...props} sourceLocations={catalogue} />);
    expect(origin()).toEqual([null, null]);
    expect(dialog.getByText(/原平面地圖路線的起訖地點已無法確認，未沿用原起點/)).toBeTruthy();
    expect(dialog.getByRole('heading', { name: places[1].name })).toBeTruthy();
  }
  // Recover on valid source data, without changing the selected destination.
  view.rerender(<CampusSpatialExplorer {...props} sourceLocations={[...places]} />);
  expect(origin()).toEqual(expectedOrigin);
});

it('keeps the selected destination and valid route usable beside null cached rows', async () => {
  const mapRoute: [MapLocation, MapLocation] = [places[0], places[1]];
  const props = { school: 'other-school', selected: places[1], onSelect: vi.fn(), mapRoute };
  const rows = [null, undefined, ...places] as unknown as MapLocation[];
  const view = render(<CampusSpatialExplorer {...props} locations={rows} />);
  const dialog = within(await open());
  const origin = () => [
    new URL(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('origin'),
    new URL(dialog.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!).searchParams.get('saddr'),
  ];
  expect(dialog.getByRole('heading', { name: places[1].name })).toBeTruthy();
  expect(origin()).toEqual(['24.226,120.58', '24.226,120.58']);
  expect(dialog.getByText('部分地點資料無法用於空間圖。')).toBeTruthy();

  // A malformed row with the origin's ID is still an ambiguous identity.
  const duplicate = { id: places[0].id };
  view.rerender(<CampusSpatialExplorer {...props}
    locations={[duplicate, ...rows] as unknown as MapLocation[]} />);
  expect(origin()).toEqual([null, null]);
  expect(dialog.getByText(/原平面地圖路線的起訖地點已無法確認，未沿用原起點/)).toBeTruthy();
  expect(dialog.getByRole('heading', { name: places[1].name })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer {...props} locations={rows} />);
  expect(origin()).toEqual(['24.226,120.58', '24.226,120.58']);
});

it('retains the building preview beside null rows but revokes an ambiguous building ID', async () => {
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = await open();
  fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
  await screen.findByRole('dialog', { name: '平面圖建模預覽' });
  const rows = [null, undefined, ...places] as unknown as MapLocation[];
  view.rerender(<CampusSpatialExplorer {...props} locations={rows} />);
  expect(screen.getByRole('dialog', { name: '平面圖建模預覽' })).toBeTruthy();
  view.rerender(<CampusSpatialExplorer {...props}
    locations={[{ id: places[0].id }, ...rows] as unknown as MapLocation[]} />);
  expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
  expect(screen.getByText(/原圖面地點已變更或無法唯一確認/)).toBeTruthy();
});

it('uses the observer during startup and restore when host coordinates are non-finite', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  let currentRect: DOMRect = { ...validRect, left: Number.NaN };
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? currentRect : originalRect.call(this);
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    act(() => intersection?.([{
      isIntersecting: true, target: graphics, time: 1,
      intersectionRect: { width: 280, height: 160 } as DOMRect,
      boundingClientRect: validRect, rootBounds: validRect, intersectionRatio: 1,
    } satisfies IntersectionObserverEntry], {} as IntersectionObserver));
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    currentRect = validRect;
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    currentRect = { ...validRect, bottom: Number.POSITIVE_INFINITY };
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    currentRect = validRect;
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});

it('uses the legacy default when no observer or finite host dimensions are available', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  let currentRect: DOMRect = { ...validRect, width: Number.POSITIVE_INFINITY };
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? currentRect : originalRect.call(this);
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    currentRect = validRect;
    fireEvent(window, new Event('scroll'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    currentRect = { ...validRect, right: Number.NEGATIVE_INFINITY };
    fireEvent(window, new Event('scroll'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    currentRect = validRect;
    fireEvent(window, new Event('scroll'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});


it('keeps the legacy scene active when layout viewport dimensions are unavailable', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  const original = HTMLElement.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '校園地點空間圖' ? validRect : original.call(this);
    });
  try {
    vi.stubGlobal('innerWidth', Number.NaN);
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    vi.stubGlobal('innerWidth', width);
    fireEvent(window, new Event('scroll'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    vi.stubGlobal('innerHeight', Number.POSITIVE_INFINITY);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    vi.stubGlobal('innerHeight', height);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});

it('starts with a positive observer when layout viewport dimensions are unavailable', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const width = window.innerWidth;
  const height = window.innerHeight;
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  vi.stubGlobal('innerWidth', Number.POSITIVE_INFINITY);
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(validRect);
  try {
    act(() => intersection?.([{
      isIntersecting: true, target: graphics, time: 100,
      intersectionRect: validRect, boundingClientRect: validRect,
      rootBounds: validRect, intersectionRatio: 1,
    } satisfies IntersectionObserverEntry], {} as IntersectionObserver));
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    vi.stubGlobal('innerWidth', width);
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    vi.stubGlobal('innerHeight', Number.NaN);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    vi.stubGlobal('innerHeight', height);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});

it('uses observer visibility when host edges contradict its dimensions', async () => {
  // A mobile WebView can expose positive dimensions with collapsed edges
  // while keyboard, zoom or bfcache layout is being restored.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  const rect = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue({
    ...validRect, right: validRect.left,
  });
  try {
    // The legacy viewport shim omits DOMRect coordinates, but the observer
    // entry itself must satisfy the complete browser type contract.
    act(() => intersection?.([{
      isIntersecting: true, target: graphics, time: 1,
      intersectionRect: { ...validRect, width: 280, right: 292 },
      boundingClientRect: validRect, intersectionRatio: 280 / 300, rootBounds: null,
    } satisfies IntersectionObserverEntry], {} as IntersectionObserver));
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    rect.mockReturnValue(validRect);
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    rect.mockReturnValue({ ...validRect, bottom: validRect.top });
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    rect.mockReturnValue(validRect);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    rect.mockRestore();
  }
});

it('uses the legacy default without an observer when host edges contradict its dimensions', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const validRect = {
    x: 12, y: 16, left: 12, top: 16, right: 312, bottom: 176,
    width: 300, height: 160, toJSON: () => ({}),
  } as DOMRect;
  let currentRect: DOMRect = { ...validRect, right: validRect.left };
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label') === '校園地點空間圖'
      ? currentRect : originalRect.call(this);
  });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

    currentRect = validRect;
    fireEvent(window, new Event('scroll'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    rect.mockRestore();
  }
});

it('uses the latest matching observation in one rapid-scroll batch', async () => {
  // Several crossings may be delivered together; an older visible entry
  // must not wake an offscreen GPU, even if a foreign entry comes last.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  let top = window.innerHeight + 30;
  const originalBounds = Element.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? new DOMRect(0, top, 320, 180)
        : originalBounds.call(this);
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    const other = document.createElement('div');
    expect(scene.create).not.toHaveBeenCalled();

    act(() => intersection?.([
      observerEntry(host, true, undefined, 1),
      observerEntry(host, false, undefined, 2),
      observerEntry(other, true, undefined, 3),
    ], {} as IntersectionObserver));
    expect(scene.create).not.toHaveBeenCalled();
    expect(host.parentElement?.dataset.spatialState).toBe('deferred');
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    top = 40;
    act(() => intersection?.([
      observerEntry(host, false, undefined, 4),
      observerEntry(host, true, undefined, 5),
    ], {} as IntersectionObserver));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    act(() => intersection?.([
      observerEntry(host, true, undefined, 6),
      observerEntry(host, false, undefined, 7),
      observerEntry(other, true, undefined, 8),
    ], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByText(/立體畫面已暫停/)).toBeTruthy();

    act(() => intersection?.([
      observerEntry(host, false, undefined, 9),
      observerEntry(host, true, undefined, 10),
    ], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    fireEvent.scroll(dialog);
    fireEvent.resize(window);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    bounds.mockRestore();
  }
});

it('does not allocate offscreen WebGL or start its deadline until the canvas enters view', async () => {
  // Override the normal on-screen observer fixture: a scrollable narrow
  // viewport can open the modal with the graphics below the fold.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
    }
    disconnect = disconnect;
  });
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(within(dialog).getByText(/滑動至空間圖後才載入/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create).not.toHaveBeenCalled();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(false);

    act(() => intersection?.([{ isIntersecting: false }] as IntersectionObserverEntry[],
      {} as IntersectionObserver));
    expect(scene.create).not.toHaveBeenCalled();

    vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));

  act(() => intersection?.([{ isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    timerSpy.mockRestore();
  }
});

it('does not start or resume WebGL when the canvas only touches the viewport edge', async () => {
  // IntersectionObserver may report isIntersecting=true on an edge-adjacent
  // target even when its intersection rectangle has zero visible area.
  // This synthetic case checks GPU activation boundaries, not phone FPS.
  let observedHost: Element | null = null;
  let options: IntersectionObserverInit | undefined;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback, init?: IntersectionObserverInit) {
      intersection = callback;
      options = init;
    }
    observe(target: Element) {
      observedHost = target;
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight, 320, 180));
    }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  expect(observedHost).toBe(graphics);
  expect(scene.create).not.toHaveBeenCalled();

  const notify = (time: number, width: number, height: number, coordinates: Record<string, number | undefined> = {}) => {
    const entries = [{
      isIntersecting: true, target: graphics, time,
      intersectionRect: { width, height, ...coordinates },
    }] as unknown as IntersectionObserverEntry[];
    act(() => intersection?.(entries, {} as IntersectionObserver));
  };
  const notifyThrowingRect = (time: number) => {
    const entries = [{
      isIntersecting: true, target: graphics, time,
      intersectionRect: {
        width: 280, height: 160,
        get left() { throw new Error('WebView DOMRect coordinate unavailable'); },
      },
    }] as unknown as IntersectionObserverEntry[];
    act(() => intersection?.(entries, {} as IntersectionObserver));
  };
  notify(100, 0, 160);
  expect(scene.create).not.toHaveBeenCalled();
  expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
  // W3C IO §3.2.8: an edge touch and a positive-area intersection can both
  // have isIntersecting=true, so a positive threshold must trigger recovery.
  expect(options?.threshold).toEqual([0, 1e-9, 0.01]);

  // A broken rectangle getter leaves the legacy positive flag usable.
  vi.mocked(graphics.getBoundingClientRect).mockReturnValue(new DOMRect(0, 40, 320, 180));
  notifyThrowingRect(101);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);

  notify(120, 280, 0);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  for (const [index, width] of [Number.NaN, Number.POSITIVE_INFINITY, -2].entries()) {
    notify(121 + index, width, 160);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  }
  for (const [index, coordinate] of [
    { x: Number.NaN }, { y: Number.POSITIVE_INFINITY },
    { left: Number.NaN }, { top: Number.POSITIVE_INFINITY },
    { right: Number.NEGATIVE_INFINITY }, { bottom: Number.NaN },
  ].entries()) {
    notify(124 + index, 280, 160, coordinate);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  }
  notify(129.1, 280, 160, { left: 20, right: 20 });
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  notify(129.2, 280, 160, { top: 30, bottom: 10 });
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  notify(130, 280, 160);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  // An empty callback is not an offscreen entry. A WebView that delivers []
  // must not pause a still-visible map or open its focus-stealing recovery UI.
  const activeCallsBeforeEmpty = scene.setActive.mock.calls.length;
  act(() => intersection?.([], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenCalledTimes(activeCallsBeforeEmpty);
  expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

  const offscreenEntry = observerEntry(graphics, false);
  const sliver = observerEntry(graphics, true, new DOMRect(0, 40, 280, 160));
  act(() => intersection?.([offscreenEntry, sliver], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  // Scrolling or resizing without a newer observer event must not override
  // the last verified host visibility state.
  fireEvent.scroll(dialog);
  fireEvent.resize(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  act(() => intersection?.([sliver, offscreenEntry], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  act(() => intersection?.([], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
});

it('requests a callback between an edge touch and any visible sliver of the canvas', async () => {
  // IntersectionObserver only notifies when isIntersecting or the threshold
  // index changes. Edge touch (ratio 0) and a 0.5% sliver are both
  // intersecting, so the thresholds must place them at different indexes in
  // both directions. Mirrors the spec's threshold-index rule (W3C IO §3.2.8).
  let options: IntersectionObserverInit | undefined;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(_callback: IntersectionObserverCallback, init?: IntersectionObserverInit) { options = init; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const thresholds = options?.threshold as number[];
  const index = (ratio: number) => {
    const found = thresholds.findIndex((value) => value > ratio);
    return found === -1 ? thresholds.length : found;
  };
  // One CSS pixel row of a 2000×2000 canvas is still a visible sliver.
  for (const sliver of [0.005, 1 / (2000 * 2000), 0.009]) {
    expect(index(sliver)).not.toBe(index(0));
  }
  // float32 storage in browser engines must not round the tiny step to 0.
  expect(Math.fround(thresholds[1])).toBeGreaterThan(0);
});

it('uses the latest viewport state when a fast mobile scroll batches observer entries', async () => {
  // A queued offscreen state followed by onscreen in one callback must start
  // WebGL once. The inverse order must suspend it, not keep rendering offscreen.
  // These are synthetic browser callbacks, not measurements from a phone.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
    }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
  expect(scene.create).not.toHaveBeenCalled();

  vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));

  act(() => intersection?.([
    observerEntry(graphics, true, new DOMRect(0, 40, 320, 180), 100),
  ], {} as IntersectionObserver));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
  expect(scene.setActive).toHaveBeenLastCalledWith(true);

  // W3C IO §3.2.5–3.2.6 append transitions to a queue before delivery.
  // A later hidden host entry must suspend an already-running renderer.
  const visibleEntry = observerEntry(graphics, true, new DOMRect(0, 40, 320, 180), 110);
  vi.mocked(graphics.getBoundingClientRect).mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
  const hiddenEntry = observerEntry(graphics, false, undefined, 120);
  act(() => intersection?.([visibleEntry, hiddenEntry], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  // An empty callback is not evidence that the canvas became visible.
  const callsBeforeEmpty = scene.setActive.mock.calls.length;
  act(() => intersection?.([] as IntersectionObserverEntry[], {} as IntersectionObserver));
  expect(scene.setActive.mock.calls.length).toBe(callsBeforeEmpty);

  vi.mocked(graphics.getBoundingClientRect).mockReturnValue(new DOMRect(0, 40, 320, 180));
  act(() => intersection?.([
    { ...hiddenEntry, time: 130 }, observerEntry(graphics, true, new DOMRect(0, 40, 320, 180), 140),
  ], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);

  // A WebView may round two transitions within one callback to the same
  // timestamp. Prefer the final queued transition, not the first one.
  const tiedOffscreen = [
    { isIntersecting: true, time: 300 },
    { isIntersecting: false, time: 300 },
  ] as unknown as IntersectionObserverEntry[];
  act(() => intersection?.(tiedOffscreen, {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);

  const tiedOnscreen = [
    { isIntersecting: false, time: 310 },
    { isIntersecting: true, time: 310 },
  ] as unknown as IntersectionObserverEntry[];
  act(() => intersection?.(tiedOnscreen, {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);

  // Separate callbacks can share a rounded timestamp in either direction.
  const notify = (isIntersecting: boolean) => act(() =>
    intersection?.([observerEntry(graphics, isIntersecting, new DOMRect(0, 40, 320, 180), 310)], {} as IntersectionObserver));
  notify(false);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  notify(true);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  notify(false);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  notify(true);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('honors the latest host entry across layout changes and ignores foreign targets', async () => {
  let observedHost: Element | null = null;
  let top = window.innerHeight + 10;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      observedHost = target;
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  expect(observedHost).toBe(graphics);
  expect(scene.create).not.toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  const foreign = document.createElement('div');
  act(() => intersection?.(([{ isIntersecting: true, time: 900, target: foreign }] as unknown as IntersectionObserverEntry[]), {} as IntersectionObserver));
  expect(scene.create).not.toHaveBeenCalled();
  expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');

  // A malformed WebView entry whose target getter throws is not a legacy
  // entry with no target. It must not be trusted to start offscreen WebGL.
  const unreadableTarget = {
    isIntersecting: true,
    time: 901,
    get target(): Element { throw new Error('IntersectionObserver target inaccessible'); },
  } as unknown as IntersectionObserverEntry;
  act(() => intersection?.([unreadableTarget], {} as IntersectionObserver));
  expect(scene.create).not.toHaveBeenCalled();
  expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');

  top = 40;
  act(() => intersection?.(([{ isIntersecting: true, time: 100, target: graphics }] as unknown as IntersectionObserverEntry[]), {} as IntersectionObserver));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);

  act(() => intersection?.(([{ isIntersecting: false, time: 200, target: graphics }] as unknown as IntersectionObserverEntry[]), {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
  const notify = () => act(() =>
    intersection?.([observerEntry(graphics, true, undefined, 150)], {} as IntersectionObserver));
  notify();
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  fireEvent.resize(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  bounds.mockReturnValue(new DOMRect(0, window.innerHeight + 20, 320, 180));
  fireEvent.resize(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  bounds.mockReturnValue(new DOMRect(0, 40, 320, 180));
  notify();
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);

  act(() => intersection?.(([
    { isIntersecting: false, time: 225, target: foreign },
    { isIntersecting: true, time: 250, target: graphics },
  ] as unknown as IntersectionObserverEntry[]), {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('offers an accessible way to recover a suspended scene when mobile visibility stops updating', async () => {
  // Synthetic observer: after a real scene has started, a mobile WebView can
  // stop delivering visibility records. The canvas must not stay black with
  // no keyboard-accessible recovery, and normal recovery must reuse the scene.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const notify = (isIntersecting: boolean, time: number) => {
    const entries = [{
      target: host, isIntersecting, time,
      intersectionRect: { width: isIntersecting ? 280 : 0, height: isIntersecting ? 160 : 0 },
    }] as unknown as IntersectionObserverEntry[];
    act(() => intersection?.(entries, {} as IntersectionObserver));
  };


  // Wait for React to commit the focusable host and ready state, not just the scene factory.

  // A slow worker may observe create() before React commits the ready UI.
  await waitFor(() => expect(host.tabIndex).toBe(0));
  // Keyboard focus was on the active 3D host when it suspended.
  // Only then should the recovery control receive focus.
  act(() => host.focus());
  expect(document.activeElement).toBe(host);
  notify(false, 200);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  expect(within(dialog).getByText(/立體畫面已暫停/)).toBeTruthy();
  const recovery = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
  expect(recovery).toBeTruthy();
  expect(document.activeElement).toBe(recovery);
  expect(host.tabIndex).toBe(-1);
  expect(host.getAttribute('aria-hidden')).toBe('true');
  expect(host.hasAttribute('inert')).toBe(true);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  notify(true, 300);
  expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(host.tabIndex).toBe(0);
  expect(host.hasAttribute('aria-hidden')).toBe(false);
  expect(host.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(host);

  // No later callback arrives after the second pause. The explicit recovery
  // restarts one context, while preserving map keyboard focus and walking link.
  notify(false, 400);
  const retry = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
  retry.focus();
  fireEvent.click(retry);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(host);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('suspends stale observer-positive WebGL while nested dialog scroll clips the canvas', async () => {
  // Some embedded WebViews keep their last positive IntersectionObserver entry
  // when only a nested modal scrollport moves. The canvas is still inside the
  // window, but not inside the modal's visible content: do not render offscreen.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const hostBounds = vi.spyOn(host, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(8, 40, 300, 160));
  const dialogBounds = vi.spyOn(dialog, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 600, 250));
  Object.defineProperties(dialog, {
    clientWidth: { configurable: true, value: 600 },
    clientHeight: { configurable: true, value: 250 },
  });
  try {
    act(() => intersection?.([observerEntry(host, true)] as IntersectionObserverEntry[],
      {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    // Still inside the browser viewport, but below the modal's clipped edge.
    hostBounds.mockReturnValue(new DOMRect(8, 310, 300, 160));
    fireEvent.scroll(dialog);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByText(/立體畫面已暫停/)).toBeTruthy();

    // Even another stale positive entry must not restart GPU drawing.
    act(() => intersection?.([observerEntry(host, true)] as IntersectionObserverEntry[],
      {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    hostBounds.mockReturnValue(new DOMRect(8, 40, 300, 160));
    fireEvent.scroll(dialog);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    hostBounds.mockRestore();
    dialogBounds.mockRestore();
  }
});

it('keeps keyboard focus on directions instead of stealing it during offscreen 3D suspension', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const directions = within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' });
  const notify = (visible: boolean) => act(() => intersection?.([{
    target: host, isIntersecting: visible,
    intersectionRect: { width: visible ? 280 : 0, height: visible ? 160 : 0 },
  }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver));

  // Scrolling away from an unfocused 3D canvas must not pull focus off a
  // walking route; the same is true when the canvas later resumes.
  directions.focus();
  notify(false);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  expect(document.activeElement).toBe(directions);
  expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  notify(true);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(document.activeElement).toBe(directions);

  // When 3D itself held focus, move to the recovery button. But respect a
  // subsequent deliberate focus change before resuming.
  host.focus();
  notify(false);
  const recovery = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
  expect(document.activeElement).toBe(recovery);
  directions.focus();
  notify(true);
  expect(document.activeElement).toBe(directions);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('recovers focus blurred by scene deactivation without overriding a deliberate focus move', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const directions = within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' });
  await waitFor(() => expect(host.tabIndex).toBe(0));

  // JSDOM has no layout: give observerEntry an actual visible rectangle so
  // its positive entry does not describe a zero-area, still-hidden canvas.
  const hostBounds = vi.spyOn(host, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(8, 40, 280, 160));

  const notify = (visible: boolean) => act(() => intersection?.([
    observerEntry(host, visible),
  ], {} as IntersectionObserver));


  try {
    act(() => host.focus());
    expect(document.activeElement).toBe(host);
    // Some browsers synchronously blur a marker when WebGL deactivates it.
    scene.setActive.mockImplementationOnce(() => host.blur());
    notify(false);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(host.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '重新啟動立體畫面' }));
    notify(true);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(host.tabIndex).toBe(0);
    expect(document.activeElement).toBe(host);

    // A focus move during deactivation must take precedence over stale intent.
    scene.setActive.mockImplementationOnce(() => directions.focus());
    notify(false);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
    expect(document.activeElement).toBe(directions);
    notify(true);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(document.activeElement).toBe(directions);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    hostBounds.mockRestore();
  }

});

it('moves focus from the restart button into the scene when auto-resume removes it', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const directions = within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' });
  const notify = (visible: boolean) => act(() => intersection?.([{
    target: host, isIntersecting: visible,
    intersectionRect: { width: visible ? 280 : 0, height: visible ? 160 : 0 },
  }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver));

  // Pause left focus on walking directions. The visitor then tabs to the
  // restart control; auto-resume must not drop that focus onto document.body.
  directions.focus();
  notify(false);
  const recovery = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
  expect(document.activeElement).toBe(directions);
  recovery.focus();
  expect(document.activeElement).toBe(recovery);
  notify(true);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  expect(document.activeElement).toBe(host);
  expect(host.tabIndex).toBe(0);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('uses the last matching entry even when it has no timestamp', async () => {
  let observedHost: Element | null = null;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) { observedHost = target; }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  expect(observedHost).toBe(graphics);
  expect(scene.create).not.toHaveBeenCalled();

  const notify = (records: Array<{ isIntersecting: boolean; time?: number }>) => {
    const entries = records.map((record) => ({ ...record, target: graphics })) as unknown as IntersectionObserverEntry[];
    act(() => intersection?.(entries, {} as IntersectionObserver));
  };
  notify([{ isIntersecting: false, time: 100 }, { isIntersecting: true }]);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);

  notify([{ isIntersecting: true, time: 300 }, { isIntersecting: false }]);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  notify([{ isIntersecting: false }]);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  notify([{ isIntersecting: true }]);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('ignores a queued visibility callback after the spatial dialog releases WebGL', async () => {
  // Some embedded WebViews still deliver a queued IntersectionObserver callback
  // after disconnect(). It must not call setActive on the disposed renderer.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      intersection?.([{ isIntersecting: true, target }] as IntersectionObserverEntry[],
        this as unknown as IntersectionObserver);
    }
    disconnect = disconnect;
  });
  const { unmount } = render(<CampusSpatialExplorer school="other-school"
    locations={places} selected={places[0]} onSelect={vi.fn()} />);
  await open();
  expect(scene.setActive).toHaveBeenCalledWith(true);

  unmount();
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledTimes(1);
  scene.setActive.mockClear();
  act(() => intersection?.([{ isIntersecting: true }] as IntersectionObserverEntry[],
    {} as IntersectionObserver));
  expect(scene.setActive).not.toHaveBeenCalled();
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it('keeps Save-Data browsers marker-only until explicit 3D consent, including after reopening', async () => {
  const previousConnection = Object.getOwnPropertyDescriptor(navigator, 'connection');
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: { saveData: true },
  });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    let dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const manual = await within(dialog).findByRole('button', { name: '仍要開啟立體畫面' });
    expect(within(dialog).getByText(/瀏覽器已開啟省流量模式/)).toBeTruthy();
    expect(scene.create).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeTruthy();

    manual.focus();
    fireEvent.click(manual);
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(within(dialog).queryByRole('button', { name: '仍要開啟立體畫面' })).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole('group', { name: '校園地點空間圖' }));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
    expect(screen.queryByRole('dialog', { name: '校園空間導覽' })).toBeNull();
    expect(scene.dispose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    await within(dialog).findByRole('button', { name: '仍要開啟立體畫面' });
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    if (previousConnection) Object.defineProperty(navigator, 'connection', previousConnection);
    else Reflect.deleteProperty(navigator, 'connection');
  }
});

it('does not transfer optional Providence OSM geometry in Save-Data before explicit 3D consent', async () => {
  const previousConnection = Object.getOwnPropertyDescriptor(navigator, 'connection');
  Object.defineProperty(navigator, 'connection', {
    configurable: true, value: { saveData: true },
  });
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const fetchMock = vi.fn().mockResolvedValue(new Response(body, {
    headers: { 'Content-Type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    let dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(await within(dialog).findByText(/省流量模式已暫停下載靜宜建築輪廓/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(scene.create).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeTruthy();
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: '仍要開啟立體畫面' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith('/api/public/campus-footprints',
      expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(await within(dialog).findByText('1 棟公開建築輪廓')).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings));

    fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(await within(dialog).findByText(/省流量模式已暫停下載靜宜建築輪廓/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '仍要開啟立體畫面' })).toBeTruthy();
  } finally {
    if (previousConnection) Object.defineProperty(navigator, 'connection', previousConnection);
    else Reflect.deleteProperty(navigator, 'connection');
  }
});

it('scrolls an offscreen 3D host into the modal before manual recovery', async () => {
  // A mobile WebView may not scroll to a programmatically focused element.
  // Merely incrementing manualStart would leave this host outside the viewport
  // forever, even though the recovery button is visible below the scene.
  let top = window.innerHeight + 40;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const scrollToCanvas = vi.fn(() => { top = 40; });
  Object.defineProperty(graphics, 'scrollIntoView', { configurable: true, value: scrollToCanvas });

  expect(graphics.parentElement?.dataset.spatialState).toBe('deferred');
  expect(scene.create).not.toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
  expect(scrollToCanvas).toHaveBeenCalledExactlyOnceWith({
    block: 'nearest', inline: 'nearest', behavior: 'auto',
  });
  expect(document.activeElement).toBe(graphics);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(graphics.parentElement?.dataset.spatialState).toBe('ready');
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
});

it.each(['outside the viewport', 'clipped by the dialog'])('scrolls before restarting 3D when %s', async (clipping) => {
  // The API exists and observe() succeeds, but the WebView never invokes its
  // callback. Avoid an infinite offscreen wait without eagerly allocating GPU.
  let top = window.innerHeight + 10;
  const observerDisconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect = observerDisconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  expect(scene.create).not.toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  const manual = within(dialog).getByRole('button', { name: '手動開啟立體畫面' });
  manual.focus();
  expect(document.activeElement).toBe(manual);

  top = 40;
  fireEvent.click(manual);
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  // The manually launched button disappears; focus must stay in the tour.
  expect(document.activeElement).toBe(graphics);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(graphics.getAttribute('tabindex')).toBe('0');
  expect(observerDisconnect).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('ready');
  fireEvent(window, new Event('pageshow'));
  expect(scene.create).toHaveBeenCalledTimes(1);
  act(() => intersection?.([observerEntry(graphics, false)],
    {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  expect(scene.create).toHaveBeenCalledTimes(1);

  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  if (clipping === 'clipped by the dialog') {
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 250));
    Object.defineProperties(dialog, {
      clientWidth: { value: 600 },
      clientHeight: { value: 250 },
    });
  }
  top = clipping === 'clipped by the dialog' ? 300 : window.innerHeight + 10;
  fireEvent.resize(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  const scrollToCanvas = vi.fn(() => {
    expect(scene.create).toHaveBeenCalledTimes(2);
    top = 40;
  });
  Object.defineProperty(graphics, 'scrollIntoView', { configurable: true, value: scrollToCanvas });
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })));
  expect(scrollToCanvas).toHaveBeenCalledOnce();
  expect(scene.create).toHaveBeenCalledTimes(3);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('remeasures layout on manual restart after an offscreen observer result', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: 800, height: 200, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 180));
  // Manual restart scrolls the canvas back into the smaller visual viewport.
  // Model that browser movement instead of leaving the host behind the keyboard.
  const scrollToCanvas = vi.fn(() => bounds.mockReturnValue(new DOMRect(0, 20, 320, 180)));
  Object.defineProperty(graphics, 'scrollIntoView', { configurable: true, value: scrollToCanvas });
  act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);

  bounds.mockClear();
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })));
  expect(scrollToCanvas).toHaveBeenCalledOnce();
  expect(bounds).toHaveBeenCalled();
  expect(scene.create).toHaveBeenCalledTimes(2);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
});

it('keeps automatic WebGL deferred when the canvas is clipped and the observer is silent', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect = disconnect;
  });
  let top = 59;
  const originalRect = Element.prototype.getBoundingClientRect;
  const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      if (this.matches('dialog')) {
        Object.defineProperties(this, {
          clientLeft: { configurable: true, value: 4 },
          clientTop: { configurable: true, value: 10 },
          clientWidth: { configurable: true, value: 380 },
          clientHeight: { configurable: true, value: 280 },
        });
        return new DOMRect(0, 100, 400, 300);
      }
      if (this.getAttribute('aria-label') === '校園地點空間圖') return new DOMRect(0, top, 320, 50);
      return originalRect.call(this);
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    // The host overlaps the dialog border but ends above the scrollport.
    expect(scene.create).not.toHaveBeenCalled();
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    // Scrolling the host into the actual dialog bounds plus a fresh positive
    // observation is sufficient; do not require manual start or a second GPU.
    top = 120;
    act(() => intersection?.([observerEntry(graphics, true, undefined, 2)],
      {} as IntersectionObserver));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  } finally {
    layout.mockRestore();
  }
});

it.each(['silent', 'missing', 'constructor', 'observe', 'negative', 'zero-area', 'positive'] as const)(
  'checks dialog clipping after manual startup with a %s observer',
  async (mode) => {
    const blocksVisibility = mode === 'negative' || mode === 'zero-area';
    const viewport = Object.assign(new EventTarget(), {
      width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
    });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('IntersectionObserver', mode === 'missing' ? undefined : class {
      constructor(callback: IntersectionObserverCallback) {
        if (mode === 'constructor') throw new Error('observer unavailable');
        intersection = callback;
      }
      observe() {
        if (mode === 'observe') throw new Error('registration failed');
      }
      disconnect = disconnect;
    });
    const props = { school: 'other-school', locations: places, selected: places[0], onSelect: vi.fn() };
    const view = render(<CampusSpatialExplorer {...props} />);
    // Force an initially offscreen host so the manual entry is available
    // even in WebViews whose automatic startup uses layout geometry.
    let top = window.innerHeight + 20;
    const originalRect = Element.prototype.getBoundingClientRect;
    const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.matches('dialog')) {
          Object.defineProperties(this, {
            clientLeft: { configurable: true, value: 4 },
            clientTop: { configurable: true, value: 10 },
            clientWidth: { configurable: true, value: 380 },
            clientHeight: { configurable: true, value: 280 },
          });
          return new DOMRect(0, 100, 400, 300);
        }
        if (this.getAttribute('aria-label') === '校園地點空間圖') return new DOMRect(0, top, 320, 50);
        return originalRect.call(this);
      });
    try {
      fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
      const dialog = screen.getByRole('dialog');
      const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
      top = 59; // y=59..109 overlaps only the dialog border, ending before the scrollport.
      fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
      await act(async () => fireEvent.scroll(dialog));
      expect(scene.create).not.toHaveBeenCalled();
      top = 120;
      fireEvent.resize(window);
      await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
      fireEvent.scroll(dialog);
      expect(scene.setActive).toHaveBeenLastCalledWith(true);

      const notify = (visible: boolean) => act(() =>
        intersection?.([observerEntry(host, visible || mode === 'zero-area',
          !visible && mode === 'zero-area' ? new DOMRect(0, 110, 320, 0) : undefined)], {} as IntersectionObserver));
      if (mode === 'positive' || blocksVisibility) notify(true);

      top = 59;
      fireEvent.scroll(dialog);
      if (blocksVisibility) notify(false);
      // A measured dialog scrollport clips even a stale positive observer.
      // Viewport recovery must still prove a visible dialog intersection.
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      for (const event of ['resize', 'scroll']) {
        act(() => viewport.dispatchEvent(new Event(event)));
        expect(scene.setActive).toHaveBeenLastCalledWith(false);
      }
      top = 120;
      // Ordinary window events do not clear a hidden/zero-area observation.
      // Only visualViewport's verified recovery path may reset stale hidden state.
      for (const event of ['resize', 'focus', 'scroll']) {
        fireEvent(window, new Event(event));
        expect(scene.setActive).toHaveBeenLastCalledWith(!blocksVisibility);
      }
      // The viewport signature still matches manual startup. Ignoring its
      // stale occlusion must not discard a verified dialog-visible recovery.
      act(() => viewport.dispatchEvent(new Event('resize')));
      expect(scene.setActive).toHaveBeenLastCalledWith(true);
      expect(scene.create).toHaveBeenCalledTimes(1);
      top = 59;
      await act(async () => view.rerender(<CampusSpatialExplorer {...props} locations={places.slice(0, -1)} />));
      expect(scene.dispose).toHaveBeenCalledTimes(1);
      expect(scene.create).toHaveBeenCalledTimes(1);
      top = 120;
      await act(async () => fireEvent.scroll(dialog));
      await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
      expect(scene.setActive).toHaveBeenLastCalledWith(true);

      top = 59;
      fireEvent.resize(window);
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
      const updates = scene.setActive.mock.calls.length;
      top = 120;
      fireEvent.scroll(window);
      if (mode === 'positive' || blocksVisibility) notify(true);
      expect(scene.setActive).toHaveBeenCalledTimes(updates);
      expect(scene.create).toHaveBeenCalledTimes(2);
      expect(scene.dispose).toHaveBeenCalledTimes(2);
    } finally {
      layout.mockRestore();
    }
  },
);

it.each(['location update', 'public outlines'] as const)(
  'rebuilds paused 3D after manual startup, offscreen notification and %s',
  async (update) => {
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { intersection = callback; }
      observe(target: Element) {
        observe();
        if (observe.mock.calls.length === 1) {
          vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
        }
      }
      disconnect() {}
    });
    const { library, body, buildings } = sourcedLibraryFootprintFixture();
    let resolveFootprints!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((resolve) => {
      resolveFootprints = resolve;
    })));
    const school = update === 'public outlines' ? 'pu' : 'other-school';
    const locations = [library];
    const onSelect = vi.fn();
    const { rerender } = render(<CampusSpatialExplorer school={school} locations={locations}
      selected={library} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));
    fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    const previousObserver = intersection;
    const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
    act(() => previousObserver?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    if (update === 'public outlines') {
      await act(async () => resolveFootprints(new Response(body, {
        headers: { 'Content-Type': 'application/json' },
      })));
      expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    } else {
      await act(async () => rerender(<CampusSpatialExplorer school={school}
        locations={[library, places[1]]} selected={library} onSelect={onSelect} />));
    }
    expect(scene.dispose).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledTimes(3);
    expect(intersection).not.toBe(previousObserver);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    bounds.mockReturnValue(new DOMRect(0, 0, 320, 180));
    await act(async () => previousObserver?.([observerEntry(graphics, true, undefined, 1)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    await act(async () => fireEvent.resize(window));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(update === 'public outlines' ? buildings : []);
  },
);

// 52403426 starts on foreground mount/rebuild and resumes on pageshow,
// defaulting to visible until an observer says otherwise.
it.each(['valid', 'invalid', 'throws'].flatMap((viewportMode) =>
  ['immediate', 'silent', 'missing'].flatMap((observerMode) =>
    ['startup', 'location rebuild', 'outline rebuild', 'restore'].map((action) => ({ viewportMode, observerMode, action })),
  ),
))('matches merge-base 3D for $viewportMode viewport / $observerMode observer / $action', async ({
  viewportMode, observerMode, action,
}) => {
  let transitioning = action === 'startup';
  const rebuilding = action.endsWith('rebuild');
  const { library, body, buildings } = sourcedLibraryFootprintFixture();
  let publishFootprints!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { publishFootprints = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(response));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, offsetLeft: 0, offsetTop: 0,
  });
  Object.defineProperty(viewport, 'height', { get() {
    if (transitioning && viewportMode === 'throws') throw new Error('viewport unavailable');
    return transitioning && viewportMode === 'invalid' ? 0 : window.innerHeight;
  } });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', observerMode === 'missing' ? undefined : class {
    constructor(private callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      if (observerMode === 'immediate') {
        this.callback([observerEntry(target, true, new DOMRect(0, 40, 320, 180))], {} as IntersectionObserver);
      }
    }
    disconnect() {}
  });
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const layoutUnavailable = transitioning && action !== 'startup' && viewportMode !== 'valid';
    return !layoutUnavailable && this.getAttribute('aria-label') === '校園地點空間圖'
      ? new DOMRect(0, 40, 320, 180) : new DOMRect();
  });
  const onSelect = vi.fn();
  const explorer = (locations: MapLocation[]) =>
    <CampusSpatialExplorer school={action === 'outline rebuild' ? 'pu' : 'other-school'}
      locations={locations} selected={library} onSelect={onSelect} />;
  const { rerender, unmount } = render(explorer([library, places[1]]));
  try {
    const dialog = await open();
    const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    if (rebuilding) {
      transitioning = true;
      if (action === 'location rebuild') rerender(explorer([library]));
      else await act(async () => publishFootprints(jsonResponse(body)));
    }
    if (action === 'restore') {
      fireEvent(window, new Event('pagehide'));
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      transitioning = true;
      fireEvent(window, new Event('pageshow'));
    }
    await waitFor(() => {
      expect(scene.create).toHaveBeenCalledTimes(rebuilding ? 2 : 1);
      expect(host.parentElement?.dataset.spatialState).toBe('ready');
      expect(scene.setActive).toHaveBeenLastCalledWith(true);
    });
    if (action === 'outline rebuild') expect(scene.create.mock.lastCall?.[2].footprints).toEqual(buildings);
    if (observerMode !== 'missing') {
      act(() => intersection?.([observerEntry(host, false)], {} as IntersectionObserver));
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
    }
  } finally {
    unmount();
    bounds.mockRestore();
  }
});

// Oracle: merge-base 52403426 starts the replacement scene in the foreground
// without waiting for an observer entry. Manual startup is a PR-only path
// into that same running state. Background suspension still gates allocation.
it.each(
  (['automatic', 'manual'] as const).flatMap((startup) =>
    (['locations', 'outlines', 'both'] as const).flatMap((update) =>
      [true, false].flatMap((initialEntry) =>
        [true, false].map((hidden) => ({ startup, update, initialEntry, hidden })),
      ),
    ),
  ),
)(
  'rebuilds $startup 3D for $update (initial observer entry: $initialEntry, hidden: $hidden)',
  async ({ startup, update, initialEntry, hidden }) => {
    let reportOnObserve = startup === 'automatic';
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        if (!reportOnObserve && !target.getBoundingClientRect().width) {
          vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
        }
        if (reportOnObserve) this.callback([observerEntry(target, true, new DOMRect(0, 0, 320, 180))],
          this as unknown as IntersectionObserver);
      }
      disconnect() {}
    });
    const viewport = Object.assign(new EventTarget(), {
      width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
    });
    vi.stubGlobal('visualViewport', viewport);
    const { library, body, buildings } = sourcedLibraryFootprintFixture();
    let publishFootprints!: (json: string) => void;
    const footprintPayload = new Promise<string>((resolve) => { publishFootprints = resolve; });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(await footprintPayload, {
      headers: { 'Content-Type': 'application/json' },
    })));
    const school = update === 'locations' ? 'other-school' : 'pu';
    const onSelect = vi.fn();
    const originalLocations = [library];
    const updatedLocations = [library, places[1]];
    const explorer = (locations: MapLocation[]) => <CampusSpatialExplorer school={school}
      locations={locations} selected={library} onSelect={onSelect} />;
    const { rerender } = render(explorer(originalLocations));
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    if (startup === 'manual') {
      vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 320, 180));
      fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
    }
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 320, 180));
    reportOnObserve = initialEntry;
    if (hidden) {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      fireEvent(document, new Event('visibilitychange'));
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
    }
    if (update !== 'outlines') await act(async () => rerender(explorer(updatedLocations)));
    else await act(async () => publishFootprints(body));
    if (hidden) {
      expect(scene.create).toHaveBeenCalledTimes(1);
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      fireEvent(document, new Event('visibilitychange'));
    }
    if (update !== 'outlines') {
      await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    }
    if (update === 'both') await act(async () => publishFootprints(body));
    const sceneCount = update === 'both' ? 3 : 2;
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(sceneCount));
    expect(scene.dispose).toHaveBeenCalledTimes(sceneCount - 1);
    const [, model, options] = scene.create.mock.calls[sceneCount - 1];
    expect(model).toEqual(expect.objectContaining({
      points: expect.arrayContaining([expect.objectContaining({ id: library.id })]),
    }));
    expect(model.points).toHaveLength(update === 'outlines' ? 1 : 2);
    expect(options.footprints).toEqual(update === 'locations' ? [] : buildings);
    expect(host.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 320, 180));
    // A keyboard that covers the canvas pauses it without a new allocation,
    // and the scene resumes as soon as the visual viewport returns.
    showKeyboard();
    viewport.height = 50;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    viewport.height = window.innerHeight;
    hideKeyboard();
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    fireEvent.scroll(dialog);
    fireEvent.resize(window);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(sceneCount);
  },
);

it('keeps manual 3D across school changes, view updates and context retry until the tour closes', async () => {
  let top = window.innerHeight + 10;
  vi.stubGlobal('IntersectionObserver', class {
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect() {}
  });
  const props = { locations: places, selected: places[0], onSelect: vi.fn() };
  const { rerender } = render(<CampusSpatialExplorer school="school-a" {...props} />);
  const tour = () => within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  top = 40;
  fireEvent.click(tour().getByRole('button', { name: '手動開啟立體畫面' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));

  rerender(<CampusSpatialExplorer school="school-b" {...props} />);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  fireEvent.click(tour().getByRole('button', { name: '下一個地點' }));
  fireEvent(window, new Event('resize'));
  await act(async () => { document.documentElement.dataset.reducedMotion = 'true'; });
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm', motion: false }));
  expect(scene.create).toHaveBeenCalledTimes(2);

  act(() => scene.create.mock.calls.at(-1)?.[2].onError());
  fireEvent.click(tour().getByRole('button', { name: '重試立體畫面' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(3));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm', motion: false }));

  fireEvent.click(tour().getByRole('button', { name: '關閉視窗' }));
  top = window.innerHeight + 10;
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  expect(tour().getByRole('button', { name: '手動開啟立體畫面' })).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(3);
});

it('restores manual 3D startup after a background open with no WebView visibility reports', async () => {
  let top = window.innerHeight + 10;
  vi.stubGlobal('IntersectionObserver', class {
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect = disconnect;
  });
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    const walkingLink = within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' });
    const walkingHref = walkingLink.getAttribute('href');
    expect(walkingHref).toBeTruthy();
    expect(new URL(walkingHref!).searchParams.get('travelmode')).toBe('walking');
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(within(dialog).getByText(/目前位於背景分頁/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: '手動開啟立體畫面' })).toBeNull();
    expect(scene.create).not.toHaveBeenCalled();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(false);

    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pageshow'));
    await act(async () => { await Promise.resolve(); });
    expect(scene.create).not.toHaveBeenCalled();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(false);
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(within(dialog).queryByText(/目前位於背景分頁/)).toBeNull();
    expect(within(dialog).getByText(/滑動至空間圖後才載入.*可手動開啟/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')).toBe(walkingHref);

    top = 40;
    fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')).toBe(walkingHref);
  } finally {
    timerSpy.mockRestore();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  }
});

it('still defers manual 3D startup if the tab backgrounds before the WebView import settles', async () => {
  let top = window.innerHeight + 10;
  vi.stubGlobal('IntersectionObserver', class {
    observe(target: Element) {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 180));
    }
    disconnect = disconnect;
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  const manual = within(dialog).getByRole('button', { name: '手動開啟立體畫面' });
  try {
    await act(async () => {
      top = 40;
      fireEvent.click(manual);
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      fireEvent(document, new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(scene.create).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/目前位於背景分頁，返回導覽後才會啟動立體畫面/)).toBeTruthy();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  }
});

it('fully tears down WebGL and page listeners if WebView observer disconnect throws', async () => {
  const brokenDisconnect = vi.fn(() => { throw new Error('WebView disconnect failed'); });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ isIntersecting: true, target }] as IntersectionObserverEntry[],
        this as unknown as IntersectionObserver);
    }
    disconnect = brokenDisconnect;
  });
  const windowRemove = vi.spyOn(window, 'removeEventListener');
  const documentRemove = vi.spyOn(document, 'removeEventListener');
  try {
    const { unmount } = render(<CampusSpatialExplorer school="other-school"
      locations={places} selected={places[0]} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    // The WebView's broken disconnect must not interrupt the rest of cleanup.
    expect(() => unmount()).not.toThrow();
    expect(brokenDisconnect).toHaveBeenCalledTimes(1);
    expect(scene.dispose).toHaveBeenCalledTimes(1);
    expect(windowRemove).toHaveBeenCalledWith('pagehide', expect.any(Function));
    expect(windowRemove).toHaveBeenCalledWith('pageshow', expect.any(Function));
    expect(documentRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  } finally {
    windowRemove.mockRestore();
    documentRemove.mockRestore();
  }
});

it.each(['missing', 'constructor', 'observe'] as const)(
  'defers offscreen WebGL when the WebView observer is %s and resumes on container scroll',
  async (failurePoint) => {
    let onscreen = false;
    const originalRect = Element.prototype.getBoundingClientRect;
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.getAttribute('aria-label') !== '校園地點空間圖') return originalRect.call(this);
        const top = onscreen ? 24 : window.innerHeight + 40;
        return {
          x: 0, y: top, left: 0, top, right: 300, bottom: top + 180,
          width: 300, height: 180, toJSON: () => ({}),
        } as DOMRect;
      });
    if (failurePoint === 'missing') {
      vi.stubGlobal('IntersectionObserver', undefined);
    } else {
      vi.stubGlobal('IntersectionObserver', class {
        constructor(callback: IntersectionObserverCallback) {
          intersection = callback;
          if (failurePoint === 'constructor') throw new Error('unavailable observer');
        }
        observe() {
          if (failurePoint === 'observe') throw new Error('cannot observe host');
        }
        disconnect = disconnect;
      });
    }
    const timerSpy = vi.spyOn(window, 'setTimeout');
    try {
      const { unmount } = render(<CampusSpatialExplorer school="other-school"
        locations={places} selected={places[0]} onSelect={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
      const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
      const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
      expect(host.parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
      expect(scene.create).not.toHaveBeenCalled();
      expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(false);
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

      // Scroll inside the dialog: no resize event and no working observer.
      onscreen = true;
      fireEvent.scroll(host.parentElement!);
      await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
      expect(scene.setActive).toHaveBeenLastCalledWith(true);

      onscreen = false;
      fireEvent.scroll(host.parentElement!);
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      onscreen = true;
      fireEvent.scroll(host.parentElement!);
      expect(scene.setActive).toHaveBeenLastCalledWith(true);
      expect(scene.create).toHaveBeenCalledTimes(1);
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

      unmount();
      const calls = scene.setActive.mock.calls.length;
      fireEvent.scroll(window);
      expect(scene.setActive).toHaveBeenCalledTimes(calls);
      expect(scene.dispose).toHaveBeenCalledTimes(1);
    } finally {
      timerSpy.mockRestore();
      rectSpy.mockRestore();
    }
  },
);

it('uses the legacy visibility default when both observer and viewport bounds are unavailable', async () => {
  // Some legacy WebViews omit IntersectionObserver while exposing a transient
  // zero-height VisualViewport during soft-keyboard and return transitions.
  vi.stubGlobal('IntersectionObserver', undefined);
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 0, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  const originalRect = Element.prototype.getBoundingClientRect;
  const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      if (this.getAttribute('aria-label') !== '校園地點空間圖') return originalRect.call(this);
      return {
        x: 0, y: 24, left: 0, top: 24, right: 300, bottom: 204,
        width: 300, height: 180, toJSON: () => ({}),
      } as DOMRect;
    });
  try {
    const { unmount } = render(<CampusSpatialExplorer school="other-school"
      locations={places} selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    await waitFor(() => expect(host.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    viewport.height = window.innerHeight;
    act(() => viewport.dispatchEvent(new Event('resize')));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    viewport.height = 0;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    viewport.height = window.innerHeight;
    act(() => viewport.dispatchEvent(new Event('scroll')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);

    unmount();
    const calls = scene.setActive.mock.calls.length;
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
    expect(scene.setActive).toHaveBeenCalledTimes(calls);
    expect(scene.dispose).toHaveBeenCalledTimes(1);
  } finally {
    rectSpy.mockRestore();
  }
});

it.each(['constructor', 'observe'] as const)(
  'falls back to working 3D and walking navigation when a WebView observer fails at %s',
  async (failurePoint) => {
    const brokenDisconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) {
        intersection = callback;
        if (failurePoint === 'constructor') throw new Error('unsupported observer');
      }
      observe() {
        if (failurePoint === 'observe') throw new Error('observer registration failed');
      }
      disconnect = brokenDisconnect;
    });
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    const dialog = await open();
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(brokenDisconnect).toHaveBeenCalledTimes(failurePoint === 'observe' ? 1 : 0);
    // Even a failed constructor can leave a queued callback in a WebView.
    // Neither failure path may let it deactivate the eager fallback scene.
    const activeCalls = scene.setActive.mock.calls.length;
    act(() => intersection?.(([{ isIntersecting: false, target: graphics, time: 10 }] as unknown as IntersectionObserverEntry[]), {} as IntersectionObserver));
    expect(scene.setActive.mock.calls.length).toBe(activeCalls);
    expect(scene.setActive).not.toHaveBeenCalledWith(false);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
  },
);

it('delays hidden-tab WebGL startup and its 12-second deadline until the tour is visible', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(within(dialog).getByText(/目前位於背景分頁，返回導覽後才會啟動立體畫面/)).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toContain('仍可查看地點與步行導航');
    expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    expect(scene.create).not.toHaveBeenCalled();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(false);

    // Mobile restoration can fire pageshow while the document is still hidden.
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).not.toHaveBeenCalled();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(true);
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    expect(graphics.getAttribute('tabindex')).toBe('0');
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    timerSpy.mockRestore();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  }
});

it('pauses in-flight 3D module startup when the tab backgrounds before import settles', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  // Open while visible, then suspend in the same React act before the lazy
  // Three.js module can resolve. The browser must not allocate WebGL in back.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    fireEvent(document, new Event('visibilitychange'));
    await Promise.resolve();
  });
  try {
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(scene.create).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('status').textContent).toContain('返回導覽後才會啟動立體畫面');
    expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('deferred');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  }
});


it('defers WebGL after Safari pagehide before visibilitychange and resumes once on pageshow', async () => {
  // During bfcache navigation Safari may leave document.hidden === false.
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    // Let React commit the dialog and register its pagehide listener first.
    // Putting both events in one async act batches the mount until *after*
    // pagehide, testing an impossible listener ordering rather than Safari.
    // Do not yield between the committed click and pagehide: the scene's
    // dynamic import still has to be in flight when the page is suspended.
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    fireEvent(window, new Event('pagehide'));
    await act(async () => { await Promise.resolve(); });
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(document.hidden).toBe(false);
    expect(scene.create).not.toHaveBeenCalled();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 12_000)).toBe(true);
    expect(within(dialog).getByRole('status').textContent).toContain('返回導覽後才會啟動立體畫面');
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).parentElement?.getAttribute('data-spatial-state')).toBe('ready');
    fireEvent(window, new Event('pageshow'));
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    timerSpy.mockRestore();
  }
});

it('suspends a ready WebGL scene on pagehide even without a hidden document', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  fireEvent(window, new Event('pagehide'));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  expect(scene.dispose).not.toHaveBeenCalled();
  fireEvent(window, new Event('pageshow'));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  scene.setActive.mockClear();
  fireEvent(window, new Event('pageshow'));
  expect(scene.setActive).not.toHaveBeenCalled();
});

const layoutRecoveryEvents = [
  { source: 'visualViewport', event: 'resize' },
  { source: 'visualViewport', event: 'scroll' },
  { source: 'window', event: 'resize' },
  { source: 'window', event: 'scroll' },
  { source: 'window', event: 'focus' },
  { source: 'window', event: 'pageshow' },
] as const;

it.each((['missing', 'silent', 'hidden'] as const).flatMap((observer) =>
  layoutRecoveryEvents.map(({ source, event }) => ({ observer, source, event })),
))('rechecks initial offscreen layout on $source $event with a $observer observer', async ({
  observer, source, event,
}) => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 200, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', observer === 'missing' ? undefined : class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  let top = window.innerHeight + 40;
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? new DOMRect(0, top, 320, 180)
        : new DOMRect();
    });
  try {
    const { unmount } = render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const graphics = screen.getByRole('group', { name: '校園地點空間圖' });
    const manual = screen.getByRole('button', { name: '手動開啟立體畫面' });
    expect(scene.create).not.toHaveBeenCalled();
    if (observer === 'hidden') {
      act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    }

    top = 40;
    viewport.height = window.innerHeight;
    await act(async () => {
      (source === 'visualViewport' ? viewport : window).dispatchEvent(new Event(event));
    });
    if (observer === 'hidden' && source !== 'visualViewport') {
      expect(scene.create).not.toHaveBeenCalled();
      fireEvent.click(manual);
    }
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(graphics.parentElement?.dataset.spatialState).toBe('ready');

    unmount();
    bounds.mockClear();
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
    expect(bounds).not.toHaveBeenCalled();
  } finally {
    bounds.mockRestore();
  }
});

it('moves keyboard focus to the canvas when automatic startup removes the manual-open button', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  let top = window.innerHeight + 40;
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? new DOMRect(0, top, 320, 180)
        : new DOMRect();
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const graphics = screen.getByRole('group', { name: '校園地點空間圖' });
    const manual = screen.getByRole('button', { name: '手動開啟立體畫面' });
    manual.focus();
    expect(document.activeElement).toBe(manual);
    expect(scene.create).not.toHaveBeenCalled();

    // Tabbing to the button scrolled the canvas into view: startup is automatic
    // and the focused button disappears. Focus must not fall to document.body.
    top = 40;
    await act(async () => { fireEvent.scroll(window); });
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(graphics.parentElement?.dataset.spatialState).toBe('ready'));
    expect(screen.queryByRole('button', { name: '手動開啟立體畫面' })).toBeNull();
    expect(document.activeElement).toBe(graphics);
  } finally {
    bounds.mockRestore();
  }
});

it('leaves focus alone when automatic startup removes the manual-open button but focus moved elsewhere', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  let top = window.innerHeight + 40;
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return this.getAttribute('aria-label') === '校園地點空間圖'
        ? new DOMRect(0, top, 320, 180)
        : new DOMRect();
    });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const graphics = screen.getByRole('group', { name: '校園地點空間圖' });
    const directions = screen.getByRole('link', { name: '開啟步行導航（另開分頁）' });
    directions.focus();
    top = 40;
    await act(async () => { fireEvent.scroll(window); });
    await waitFor(() => expect(graphics.parentElement?.dataset.spatialState).toBe('ready'));
    expect(document.activeElement).toBe(directions);
  } finally {
    bounds.mockRestore();
  }
});

it.each([
  { position: 'visible', top: 20, height: 120, shouldRender: true },
  { position: 'keyboard-obscured', top: 400, height: 180, shouldRender: false },
])('respects visual viewport visibility for a $position canvas through window events', async ({
  top, height, shouldRender,
}) => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const rect = new DOMRect(0, top, 320, height);
  vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(rect);
  act(() => intersection?.([observerEntry(graphics, true, rect)], {} as IntersectionObserver));

  showKeyboard();
  viewport.height = 200;
  act(() => viewport.dispatchEvent(new Event('resize')));
  expect(scene.setActive).toHaveBeenLastCalledWith(shouldRender);
  if (shouldRender) {
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } else {
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  }
  // Viewport changes keep visible pixels active and covered pixels paused,
  // regardless of whether a window or visual viewport event follows.
  fireEvent.resize(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(shouldRender);
  fireEvent.focus(window);
  expect(scene.setActive).toHaveBeenLastCalledWith(shouldRender);
  act(() => viewport.dispatchEvent(new Event('scroll')));
  expect(scene.setActive).toHaveBeenLastCalledWith(shouldRender);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(scene.dispose).not.toHaveBeenCalled();

  viewport.height = window.innerHeight;
  hideKeyboard();
  act(() => viewport.dispatchEvent(new Event('resize')));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(scene.dispose).not.toHaveBeenCalled();
  expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
});

it.each(['pageshow', 'visibilitychange'] as const)(
  'starts Safari 3D with a positive observer and an invalid viewport on %s',
  async (foregroundEvent) => {
    const viewport = Object.assign(new EventTarget(), {
      width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
    });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { intersection = callback; }
      observe() {}
      disconnect() {}
    });
    render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));
    const target = foregroundEvent === 'pageshow' ? window : document;
    const backgroundEvent = foregroundEvent === 'pageshow' ? 'pagehide' : 'visibilitychange';
    try {
      if (target === document) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      fireEvent(target, new Event(backgroundEvent));
      act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
      expect(scene.create).not.toHaveBeenCalled();

      viewport.height = 0;
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      await act(async () => fireEvent(target, new Event(foregroundEvent)));
      await waitFor(() => expect(graphics.parentElement?.getAttribute('data-spatial-state')).toBe('ready'));

      viewport.height = window.innerHeight;
      act(() => viewport.dispatchEvent(new Event('resize')));
      await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
      expect(scene.setActive).toHaveBeenLastCalledWith(true);
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    }
  },
);

it.each(['startup', 'running'] as const)('preserves an offscreen observer result on foreground return during %s', async (phase) => {
  const running = phase === 'running';
  const observe = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      observe(target);
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));
      intersection?.([observerEntry(target, running)], {} as IntersectionObserver);
    }
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const graphics = screen.getByRole('group', { name: '校園地點空間圖' });
  if (running) await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
  scene.setActive.mockClear();

  fireEvent(window, new Event('pagehide'));
  await act(async () => fireEvent(window, new Event('pageshow')));
  fireEvent(document, new Event('visibilitychange'));
  fireEvent.focus(window);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(scene.create).toHaveBeenCalledTimes(running ? 1 : 0);
  expect(scene.setActive).not.toHaveBeenCalledWith(true);

  await act(async () => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
});

const visibilityStates = ['unknown', 'visible', 'hidden'] as const;
const visibilityTransitions = [
  { event: 'observer visible', startup: ['start', 'start', 'start'], running: ['unchanged', 'unchanged', 'start'] },
  { event: 'observer hidden', startup: ['unchanged', 'unchanged', 'unchanged'], running: ['pause', 'pause', 'unchanged'] },
  { event: 'observer empty', startup: ['unchanged', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'observer silent', startup: ['unchanged', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'layout visible', startup: ['start', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'layout offscreen', startup: ['unchanged', 'start', 'unchanged'], running: ['pause', 'unchanged', 'unchanged'] },
  { event: 'layout invalid', startup: ['start', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'layout throws', startup: ['start', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'remount', startup: ['start', 'start', 'start'], running: ['start', 'start', 'start'] },
  { event: 'manual open', startup: ['start', 'start', 'start'], running: ['unchanged', 'unchanged', 'unchanged'] },
  { event: 'manual restart', startup: ['unchanged', 'start', 'unchanged'], running: ['unchanged', 'unchanged', 'start'] },
  { event: 'data update', startup: ['start', 'start', 'start'], running: ['start', 'start', 'start'] },
  { event: 'leave page', startup: ['unchanged', 'unchanged', 'unchanged'], running: ['pause', 'pause', 'unchanged'] },
  { event: 'return to page', startup: ['start', 'start', 'unchanged'], running: ['start', 'start', 'unchanged'] },
] as const;

it.each(visibilityTransitions.flatMap(({ event, startup, running }) =>
  visibilityStates.flatMap((initial, index) => [
    { event, initial, phase: 'startup', expected: startup[index] },
    { event, initial, phase: 'running', expected: running[index] },
  ]),
))('transitions $initial on $event during $phase → $expected', async ({ event, initial, phase, expected }) => {
  const running = phase === 'running';
  let height = running ? 800 : 200;
  let failRead = false;
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (failRead) throw new Error('layout unavailable');
    return this.getAttribute('aria-label') === '校園地點空間圖'
      ? new DOMRect(0, height === 200 ? 900 : 400, 320, height === 0 ? 0 : 180)
      : new DOMRect();
  });
  const connection = Object.getOwnPropertyDescriptor(navigator, 'connection');
  // Hold the old startup before a synchronous rebuild, even with a positive
  // entry. The replacement samples its own data-saver setting.
  const connectionState = { saveData: true };
  if (!running && (event === 'manual open' || event === 'remount' || event === 'data update')) {
    Object.defineProperty(navigator, 'connection', { configurable: true, value: connectionState });
  }
  const onSelect = vi.fn();
  const explorer = (locations: MapLocation[]) =>
    <CampusSpatialExplorer school="other-school" locations={locations} selected={null} onSelect={onSelect} />;
  const { rerender, unmount } = render(explorer(places));
  const openTour = () => fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const host = () => {
    const node = document.querySelector<HTMLElement>('[aria-label="校園地點空間圖"]');
    if (!node) throw new Error('missing spatial host');
    return node;
  };
  const notify = (visible: boolean, callback = intersection) =>
    callback?.([observerEntry(host(), visible)], {} as IntersectionObserver);
  try {
    if (running) await open();
    else openTour();
    const previous = intersection;
    const replacesScene = event === 'data update' || event === 'remount' ||
      (event === 'manual restart' && initial === 'hidden' && running);
    if (initial !== 'unknown') act(() => notify(initial === 'visible'));
    if (event === 'remount' || event === 'data update') connectionState.saveData = false;
    if (event === 'remount') {
      height = 800;
      fireEvent.click(screen.getByRole('button', { name: '關閉視窗' }));
      openTour();
    } else if (event === 'data update') {
      height = 800;
      rerender(explorer([places[0]]));
    }
    await act(async () => {
      switch (event) {
        case 'observer visible': notify(true); break;
        case 'observer hidden': notify(false); break;
        case 'observer empty':
        case 'observer silent': intersection?.([], {} as IntersectionObserver); break;
        case 'layout visible':
        case 'layout offscreen':
        case 'layout invalid':
        case 'layout throws':
          height = event === 'layout visible' ? 800 : event === 'layout offscreen' ? 200 : 0;
          failRead = event === 'layout throws';
          fireEvent.resize(window);
          break;
        case 'manual open':
        case 'manual restart': {
          height = 800;
          const control = screen.queryByRole('button', {
            name: event === 'manual open' ? '仍要開啟立體畫面' : '重新啟動立體畫面',
          });
          expect(Boolean(control)).toBe(event === 'manual open' ? !running : running && initial === 'hidden');
          if (control) fireEvent.click(control);
          break;
        }
        case 'leave page': fireEvent(window, new Event('pagehide')); break;
        case 'return to page':
          fireEvent(window, new Event('pagehide'));
          height = 800;
          fireEvent(window, new Event('pageshow'));
          break;
      }
    });
    const allocated = running ? 1 + Number(replacesScene) : Number(expected === 'start');
    const rendering = expected === 'start' || (running && expected === 'unchanged' && initial !== 'hidden');
    if (allocated) await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(allocated));
    else expect(scene.create).not.toHaveBeenCalled();
    expect(scene.dispose).toHaveBeenCalledTimes(Number(running && replacesScene));
    if (allocated) expect(scene.setActive).toHaveBeenLastCalledWith(rendering);
    else expect(scene.setActive).not.toHaveBeenCalled();

    if (replacesScene || (event === 'manual open' && !running)) {
      expect(intersection).not.toBe(previous);
      const calls = scene.setActive.mock.calls.length;
      act(() => notify(false, previous));
      expect(scene.setActive).toHaveBeenCalledTimes(calls);
    }
  } finally {
    unmount();
    bounds.mockRestore();
    if (connection) Object.defineProperty(navigator, 'connection', connection);
    else Reflect.deleteProperty(navigator, 'connection');
  }
});

it('pauses on layout resize and resumes on visual viewport resize when the observer is silent', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const height = window.innerHeight;
  const top = height - 50;
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: top, left: 0, top,
    right: 320, bottom: top + 150, width: 320, height: 150,
    toJSON: () => ({}),
  } as DOMRect);
  try {
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    vi.stubGlobal('innerHeight', height - 100);
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    vi.stubGlobal('innerHeight', height);
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);

    bounds.mockReturnValue(new DOMRect(0, height + 10, 320, 150));
    act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => viewport.dispatchEvent(new Event('scroll')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // A later keyboard/viewport change can bring the host onscreen without a
    // fresh observer entry. Remeasure and resume instead of staying paused.
    bounds.mockReturnValue(new DOMRect(0, 40, 320, 150));
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);

    act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([{
      isIntersecting: true, target: graphics, time: 100,
      intersectionRect: { width: 320, height: 50 },
    }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
    scene.setActive.mockClear();
    fireEvent(window, new Event('resize'));
    expect(scene.setActive).not.toHaveBeenCalled();
  } finally {
    bounds.mockRestore();
  }
});

it('stays paused after a hidden observer when the canvas misses the visual viewport', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // Keyboard still open: the host intersects the layout viewport but sits
    // below the visual viewport. Do not treat that as visible or resume.
    showKeyboard();
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => viewport.dispatchEvent(new Event('scroll')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();

    // Dismissing the keyboard expands the visual viewport over the host.
    viewport.height = window.innerHeight;
    hideKeyboard();
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});

it('resumes after the keyboard closes even if the observer last reported hidden and the viewport stays shrunken', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    const field = showKeyboard();
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // Keyboard closed, WebView keeps the shrunken height, and the observer
    // stays silent on its last hidden report. Layout still includes the canvas.
    hideKeyboard(field);
    expect(viewport.height).toBe(200);
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});


it('pauses a layout-visible 3D canvas behind the mobile keyboard until the visual viewport returns', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    // The canvas is still inside the layout viewport, but the on-screen
    // keyboard now covers it in the shorter visual viewport.
    showKeyboard();
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();

    // IntersectionObserver can continue reporting layout visibility: that
    // must not resume GPU rendering behind the keyboard.
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // Dismiss the keyboard; the existing WebGL scene resumes without a
    // second allocation even when the observer stays silent.
    viewport.height = window.innerHeight;
    hideKeyboard();
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});

async function openKeyboardCoveredScene() {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  const field = showKeyboard();
  viewport.height = 200;
  act(() => viewport.dispatchEvent(new Event('resize')));
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  return { viewport, dialog, graphics, bounds, field };
}

it('resumes 3D after the keyboard closes even when the WebView keeps the shrunken visual viewport', async () => {
  const { viewport, dialog, bounds, field } = await openKeyboardCoveredScene();
  try {
    // The keyboard is dismissed but this WebView neither updates the visual
    // viewport height nor sends a resize/scroll event, and the observer stays
    // silent. Losing text focus must re-measure and stop trusting the stale
    // geometry instead of staying paused forever.
    hideKeyboard(field);
    expect(viewport.height).toBe(200);
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    // Opening the keyboard again over the canvas still pauses 3D.
    showKeyboard();
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(false));
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});

it.each(['startup', 'resume'])('keeps WebGL blocked during %s while the keyboard covers the canvas', async (phase) => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      if (phase === 'startup') intersection?.([observerEntry(target, false)], {} as IntersectionObserver);
    }
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  if (phase === 'resume') await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  const dialog = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  const graphics = dialog.getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 150));
  const field = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  vi.useFakeTimers();
  try {
    act(() => field.focus());
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(field);
    scene.setActive.mockClear();

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(scene.create).toHaveBeenCalledTimes(phase === 'startup' ? 0 : 1);
    expect(scene.setActive).not.toHaveBeenCalledWith(true);

    viewport.height = window.innerHeight;
    await act(async () => { viewport.dispatchEvent(new Event('resize')); });
    expect(document.activeElement).toBe(field);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  } finally {
    vi.useRealTimers();
    bounds.mockRestore();
  }
});

it.each([
  ['startup', 'click'], ['resume', 'click'], ['startup', 'Enter'], ['resume', 'Enter'],
])('resumes 3D during %s via %s after choosing a unique search result even if the viewport stays shrunken', async (phase, method) => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      if (phase === 'startup') intersection?.([observerEntry(target, false)], {} as IntersectionObserver);
    }
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[1]} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  if (phase === 'resume') await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  const dialog = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  const graphics = dialog.getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 150));
  const field = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  vi.useFakeTimers();
  try {
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '圖書館' } });
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(field);
    if (phase === 'resume') expect(scene.setActive).toHaveBeenLastCalledWith(false);
    if (phase === 'startup') expect(scene.create).not.toHaveBeenCalled();
    scene.setActive.mockClear();

    const choice = dialog.getByRole('button', { name: /^選擇：本校圖書館/ });
    const picker = dialog.getByRole<HTMLSelectElement>('combobox', { name: '想去哪裡' });
    expect(picker.value).toBe('dorm');
    if (method === 'Enter') {
      fireEvent.keyDown(field, { key: 'Enter' });
    } else {
      act(() => choice.focus());
      fireEvent.click(choice);
    }
    expect(document.activeElement).toBe(choice);
    expect(picker.value).toBe('library');
    expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    // Focus left the search field for a non-editable button and there is no
    // virtualKeyboard overlap, so a leftover shrunken viewport must not block 3D.
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(viewport.height).toBe(200);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(dialog.queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    act(() => viewport.dispatchEvent(new Event('resize')));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(document.activeElement).toBe(choice);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  } finally {
    vi.useRealTimers();
    bounds.mockRestore();
  }
});

it('pauses for an overlay keyboard that intersects the canvas without resizing the viewport', async () => {
  const keyboard = Object.assign(new EventTarget(), {
    overlaysContent: true, boundingRect: new DOMRect(),
  });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 800, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const graphics = dialog.getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 150));
  const field = dialog.getByRole('searchbox', { name: '搜尋導覽地點' });
  try {
    act(() => field.focus());
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    keyboard.boundingRect = new DOMRect(0, 390, 320, 410);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    keyboard.boundingRect = new DOMRect(320, 390, 320, 410);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(viewport.height).toBe(800);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    bounds.mockRestore();
  }
});

it('resumes 3D after the keyboard closes even when a later stale viewport resize keeps the shrunken height', async () => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const { viewport, dialog, graphics, bounds, field } = await openKeyboardCoveredScene();
  try {
    hideKeyboard(field);
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    // A lagging WebView may still emit the old keyboard-sized geometry once.
    // That stale resize must not re-arm occlusion after the field has blurred.
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement === field).toBe(false);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});

it('does not pause for an overlay keyboard that only intersects the dialog-clipped canvas', async () => {
  const keyboard = Object.assign(new EventTarget(), {
    overlaysContent: true, boundingRect: new DOMRect(),
  });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 800, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const hostBounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 150, 320, 200));
  const dialogBounds = vi.spyOn(dialog, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 320, 250));
  Object.defineProperties(dialog, {
    clientLeft: { configurable: true, value: 0 },
    clientTop: { configurable: true, value: 0 },
    clientWidth: { configurable: true, value: 320 },
    clientHeight: { configurable: true, value: 250 },
  });
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    // Keyboard covers only the canvas overflow hidden by the dialog (y=250–350).
    keyboard.boundingRect = new DOMRect(0, 260, 320, 200);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    // The same keyboard overlapping the visible, dialog-clipped canvas pauses 3D.
    keyboard.boundingRect = new DOMRect(0, 200, 320, 200);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    hostBounds.mockRestore();
    dialogBounds.mockRestore();
  }
});

it('keeps WebGL paused while the search field stays focused after a zero keyboard rectangle', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const { viewport, dialog, graphics, bounds, field } = await openKeyboardCoveredScene();
  try {
    expect(document.activeElement).toBe(field);
    keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    keyboard.boundingRect = new DOMRect();
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(field);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});

it('resumes 3D after focus moves from the search field to the destination picker with a stale viewport', async () => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const { viewport, dialog, graphics, bounds } = await openKeyboardCoveredScene();
  try {
    const picker = within(dialog).getByRole<HTMLSelectElement>('combobox', { name: '想去哪裡' });
    act(() => picker.focus());
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(picker);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});

it('resumes 3D after touch confirmation of a unique search result without native button focus', async () => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const { viewport, dialog, graphics, bounds } = await openKeyboardCoveredScene();
  try {
    const ui = within(dialog);
    const search = ui.getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => search.focus());
    fireEvent.change(search, { target: { value: '宿舍' } });
    expect(document.activeElement).toBe(search);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    const button = ui.getByRole('button', { name: '選擇：本校宿舍' });
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(ui.getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
    expect(ui.queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});

it('pauses when a keyboard rectangle intersects the visible canvas without overlaysContent', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 800, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const graphics = dialog.getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    act(() => dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' }).focus());
    expect(document.activeElement?.tagName).not.toMatch(/^(INPUT|TEXTAREA)$/);

    // Some WebViews report an intersecting rectangle and omit overlaysContent.
    keyboard.boundingRect = new DOMRect(0, 390, 320, 410);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(dialog.getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();

    keyboard.boundingRect = new DOMRect(320, 390, 320, 410);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(viewport.height).toBe(800);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    bounds.mockRestore();
  }
});

it('keeps confirmed keyboard occlusion paused and resumes when keyboard geometry clears', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const { viewport, dialog, graphics, bounds, field } = await openKeyboardCoveredScene();
  vi.useFakeTimers();
  try {
    keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    act(() => vi.advanceTimersByTime(10_000));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    const overlay = within(dialog).getByText(/立體畫面已暫停/);
    fireEvent.pointerDown(overlay);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    keyboard.boundingRect = new DOMRect();
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    // The field is still focused and the shrunken viewport still excludes the
    // canvas, so clearing the rectangle must not auto-resume 3D.
    expect(document.activeElement).toBe(field);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    hideKeyboard(field);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    bounds.mockRestore();
  }
});

it('keeps 3D paused after a manual restart once the search field is focused again and the keyboard rectangle clears', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const { viewport, dialog, bounds } = await openKeyboardCoveredScene();
  try {
    const restart = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
    fireEvent.pointerDown(restart);
    fireEvent.click(restart);
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    const rebuilt = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    const rebuiltBounds = vi.spyOn(rebuilt, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 400, 320, 150));
    try {
      const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
      act(() => search.focus());
      keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
      act(() => keyboard.dispatchEvent(new Event('geometrychange')));
      expect(scene.setActive).toHaveBeenLastCalledWith(false);

      keyboard.boundingRect = new DOMRect();
      act(() => keyboard.dispatchEvent(new Event('geometrychange')));
      act(() => intersection?.([observerEntry(rebuilt, true)], {} as IntersectionObserver));
      expect(document.activeElement).toBe(search);
      expect(viewport.height).toBe(200);
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
    } finally {
      rebuiltBounds.mockRestore();
    }
  } finally {
    bounds.mockRestore();
  }
});


it('keeps 3D paused after delayed outlines remount a manually restarted scene with a focused search field', async () => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const nearby = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id !== library.id);
  if (!nearby) throw new Error('Missing a second Providence place for destination search');
  let resolveFootprints!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((resolve) => {
    resolveFootprints = resolve;
  })));
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="pu" locations={[library, nearby]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    showKeyboard();
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    const restart = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
    fireEvent.pointerDown(restart);
    fireEvent.click(restart);
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    const rebuilt = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    const rebuiltBounds = vi.spyOn(rebuilt, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 400, 320, 150));
    try {
      const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
      act(() => search.focus());
      keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
      act(() => keyboard.dispatchEvent(new Event('geometrychange')));
      expect(scene.setActive).toHaveBeenLastCalledWith(false);
      keyboard.boundingRect = new DOMRect();
      act(() => keyboard.dispatchEvent(new Event('geometrychange')));
      act(() => intersection?.([observerEntry(rebuilt, true)], {} as IntersectionObserver));
      expect(document.activeElement).toBe(search);
      expect(scene.setActive).toHaveBeenLastCalledWith(false);

      // Outlines arriving remount the WebGL effect. A previous manual restart
      // must not re-arm the ignored viewport while the search field is focused
      // and the shrunken visual viewport still excludes the canvas.
      await act(async () => resolveFootprints(jsonResponse(body)));
      await waitFor(() => expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy());
      const afterOutlines = within(dialog).getByRole('group', { name: '校園地點空間圖' });
      const afterBounds = vi.spyOn(afterOutlines, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 400, 320, 150));
      try {
        // Give the remounted effect a visible observer and a resize, the same
        // path that would auto-resume if ignoredViewport were re-armed.
        await act(async () => intersection?.([observerEntry(afterOutlines, true)], {} as IntersectionObserver));
        await act(async () => fireEvent.resize(window));
        expect(document.activeElement).toBe(search);
        expect(viewport.height).toBe(200);
        expect(scene.setActive).toHaveBeenLastCalledWith(false);
        expect(
          within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })
          ?? within(dialog).getByRole('button', { name: '手動開啟立體畫面' }),
        ).toBeTruthy();
      } finally {
        afterBounds.mockRestore();
      }
    } finally {
      rebuiltBounds.mockRestore();
    }
  } finally {
    bounds.mockRestore();
  }
});

it('pauses when a focused field shrinks the visual viewport over only the dialog-clipped canvas', async () => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const hostBounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 100, 320, 400));
  const dialogBounds = vi.spyOn(dialog, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 300, 320, 400));
  Object.defineProperties(dialog, {
    clientLeft: { configurable: true, value: 0 },
    clientTop: { configurable: true, value: 0 },
    clientWidth: { configurable: true, value: 320 },
    clientHeight: { configurable: true, value: 400 },
  });
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    const field = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => field.focus());
    // Unclipped canvas (y=100–500) still overlaps this 250px viewport;
    // the dialog-visible canvas (y=300–500) does not.
    viewport.height = 250;
    act(() => viewport.dispatchEvent(new Event('resize')));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(field);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    hostBounds.mockRestore();
    dialogBounds.mockRestore();
  }
});

it('pauses a focused search field after a canvas touch scrolls it out of the shrunken visual viewport', async () => {
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: undefined } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: 250, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => search.focus());
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(document.activeElement).toBe(search);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    // Ordinary canvas touch or scroll must not cache the current viewport.
    fireEvent.pointerDown(graphics);
    fireEvent.touchStart(graphics);
    bounds.mockReturnValue(new DOMRect(0, 400, 320, 150));
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(document.activeElement).toBe(search);
    expect(viewport.height).toBe(250);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});


it('resumes 3D when the visitor touches the paused scene overlay while a stale viewport and a focused field remain', async () => {
  const { viewport, dialog, graphics, bounds } = await openKeyboardCoveredScene();
  try {
    // Back-key dismissal: the field keeps focus, the viewport height is stale
    // and no event fires. The overlay receives touches while the host is inert.
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    const overlay = within(dialog).getByText(/立體畫面已暫停/);
    expect(graphics.hasAttribute('inert')).toBe(true);
    expect(overlay.closest('[inert]')).toBeNull();
    fireEvent.pointerDown(overlay);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    // A real change of the geometry is trusted again.
    viewport.height = 180;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
  } finally {
    bounds.mockRestore();
  }
});

it('resumes from the pause overlay even if the observer last reported hidden after the keyboard closed', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => search.focus());
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([observerEntry(graphics, false)], {} as IntersectionObserver));
    keyboard.boundingRect = new DOMRect();
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(document.activeElement).toBe(search);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    const overlay = within(dialog).getByText(/立體畫面已暫停/);
    fireEvent.pointerDown(overlay);
    expect(document.activeElement).toBe(search);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();
  } finally {
    bounds.mockRestore();
  }
});


it('keeps 3D running when a stale queued hidden observer arrives after an overlay resume, and still pauses on a fresh hidden report', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true, undefined, 10)], {} as IntersectionObserver));
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => search.focus());
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([observerEntry(graphics, false, undefined, 50)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // Back-key dismissal: the rectangle clears, the field keeps focus, and the
    // shrunken height stays. A hidden report from that period may still be queued.
    keyboard.boundingRect = new DOMRect();
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(document.activeElement).toBe(search);
    expect(viewport.height).toBe(200);
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    const overlay = within(dialog).getByText(/立體畫面已暫停/);
    fireEvent.pointerDown(overlay);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(scene.create).toHaveBeenCalledTimes(1);

    act(() => intersection?.([observerEntry(graphics, false, undefined, 50)], {} as IntersectionObserver));
    expect(document.activeElement).toBe(search);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    act(() => intersection?.([observerEntry(graphics, false, undefined, performance.now() + 1)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});


it('keeps 3D paused after a fresh hidden report if the search field blurs, and re-observes on overlay resume', async () => {
  const keyboard = Object.assign(new EventTarget(), { boundingRect: new DOMRect() });
  vi.stubGlobal('navigator', Object.create(navigator, { virtualKeyboard: { value: keyboard } }));
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  const observe = vi.fn();
  const unobserve = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe = observe;
    unobserve = unobserve;
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true, undefined, 10)], {} as IntersectionObserver));
    await waitFor(() => expect(scene.setActive).toHaveBeenLastCalledWith(true));
    const search = within(dialog).getByRole('searchbox', { name: '搜尋導覽地點' });
    act(() => search.focus());
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    keyboard.boundingRect = new DOMRect(0, 200, 320, 400);
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    act(() => intersection?.([observerEntry(graphics, false, undefined, 50)], {} as IntersectionObserver));
    keyboard.boundingRect = new DOMRect();
    act(() => keyboard.dispatchEvent(new Event('geometrychange')));
    expect(document.activeElement).toBe(search);

    const observedBeforeResume = observe.mock.calls.length;
    const overlay = within(dialog).getByText(/立體畫面已暫停/);
    fireEvent.pointerDown(overlay);
    expect(unobserve).toHaveBeenCalledWith(graphics);
    expect(observe.mock.calls.length).toBeGreaterThan(observedBeforeResume);
    expect(observe).toHaveBeenLastCalledWith(graphics);
    expect(scene.setActive).toHaveBeenLastCalledWith(true);

    act(() => intersection?.([observerEntry(graphics, false, undefined, 50)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    act(() => intersection?.([observerEntry(graphics, false, undefined, performance.now() + 1)], {} as IntersectionObserver));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);

    // Blurring the search field must not treat this post-resume hidden report
    // as leftover keyboard occlusion and auto-resume 3D.
    act(() => search.blur());
    await waitFor(() => expect(document.activeElement).not.toBe(search));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBeTruthy();
  } finally {
    bounds.mockRestore();
  }
});


it('always resumes with the manual restart button while the visual viewport is stale', async () => {
  const { viewport, dialog, bounds } = await openKeyboardCoveredScene();
  try {
    // Android can dismiss the keyboard with the back key without blurring the
    // field, so neither focus nor viewport events reveal the stale height.
    expect(viewport.height).toBe(200);
    const restart = within(dialog).getByRole('button', { name: '重新啟動立體畫面' });
    fireEvent.pointerDown(restart);
    expect(within(dialog).getByRole('button', { name: '重新啟動立體畫面' })).toBe(restart);
    fireEvent.click(restart);
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    expect(within(dialog).queryByRole('button', { name: '重新啟動立體畫面' })).toBeNull();

    // A genuine new keyboard geometry is trusted again and pauses the scene.
    const rebuilt = within(dialog).getByRole('group', { name: '校園地點空間圖' });
    const rebuiltBounds = vi.spyOn(rebuilt, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 400, 320, 150));
    showKeyboard();
    viewport.height = 180;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    // Restoring the full height resumes it.
    viewport.height = window.innerHeight;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
    rebuiltBounds.mockRestore();
  } finally {
    bounds.mockRestore();
  }
});

it('still pauses when a pinch-zoomed visual viewport leaves the canvas outside it', async () => {
  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0, scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {}
    disconnect() {}
  });
  render(<CampusSpatialExplorer school="other-school" locations={places}
    selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const graphics = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(graphics, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 400, 320, 150));
  try {
    act(() => intersection?.([observerEntry(graphics, true)], {} as IntersectionObserver));
    viewport.scale = 2;
    viewport.height = 200;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    fireEvent.pointerDown(within(dialog).getByText(/立體畫面已暫停/));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    viewport.scale = 1;
    viewport.height = window.innerHeight;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scene.setActive).toHaveBeenLastCalledWith(true);
  } finally {
    bounds.mockRestore();
  }
});

it('does not start hidden-tab WebGL after the spatial dialog is closed', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  try {
    render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    expect(scene.create).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
      fireEvent(window, new Event('pageshow'));
      await Promise.resolve();
    });
    expect(scene.create).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  }
});

it('opens graphics only on request, uses the current places, and leaves selection unchanged on close', async () => {
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={null} onSelect={onSelect} />);
  const opener = screen.getByRole('button', { name: '空間導覽' });
  opener.focus();
  expect(scene.create).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  const dialog = await open();
  expect(scene.create.mock.calls[0][1].points.map((point: { id: string }) => point.id)).toEqual(['library', 'dorm']);
  expect(screen.queryByText('主顧樓')).toBeNull();
  expect(within(dialog).getByText(/不代表建築外觀或室內動線/)).toBeTruthy();
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(scene.setView).toHaveBeenLastCalledWith({ selectedId: null, overhead: false, motion: true, dark: false, bearing: DEFAULT_SPATIAL_BEARING, zoom: 1 });
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  expect(onSelect).not.toHaveBeenCalled();
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(opener);
});

it('connects scene markers, the progress control, directions and the original map selection', async () => {
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={onSelect} />);
  const dialog = await open();
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library' }));
  const callbacks = scene.create.mock.calls[0][2];
  act(() => callbacks.onSelect('dorm'));
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  const directionLink = within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' });
  const directions = new URL(directionLink.getAttribute('href')!);
  expect(directions.searchParams.get('destination')).toBe('24.228,120.582');
  expect(directions.searchParams.get('travelmode')).toBe('walking');
  // A point location is not a surveyed entrance or an accessible walking path.
  // The on-screen warning must also be linked to the outgoing route for assistive tech.
  const warning = within(dialog).getByText(/導航僅以目前地點標記為目的地.*並非已核實的校舍入口/);
  expect(directionLink.getAttribute('aria-describedby')).toBe(warning.id);
  expect(warning.textContent).toContain('無障礙動線');
  expect(within(dialog).getByRole('button', { name: '下一個地點' }).hasAttribute('disabled')).toBe(true);
  fireEvent.change(within(dialog).getByRole('slider'), { target: { value: '0' } });
  expect(within(dialog).getByRole('slider').getAttribute('aria-valuetext')).toContain('本校圖書館');
  fireEvent.click(within(dialog).getByRole('button', { name: '下一個地點' }));
  fireEvent.click(within(dialog).getByRole('button', { name: '俯視' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm', overhead: true }));
  fireEvent.click(within(dialog).getByRole('button', { name: '在平面地圖查看' }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(places[1]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(scene.dispose).toHaveBeenCalledTimes(1);
});

it('controls camera without changing the place or recreating its context and resets framing after selection', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).tabIndex).toBe(0);
  fireEvent.click(within(dialog).getByRole('button', { name: '向右旋轉' }));
  fireEvent.click(within(dialog).getByRole('button', { name: '放大空間圖' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library', bearing: DEFAULT_SPATIAL_BEARING + 30, zoom: 1.25 }));
  const scaleAnnouncement = within(dialog).getByText('視角方位 57° · 縮放 125%');
  expect(scaleAnnouncement.getAttribute('role')).toBe('status');
  expect(scaleAnnouncement.getAttribute('aria-live')).toBe('polite');
  expect(scaleAnnouncement.getAttribute('aria-atomic')).toBe('true');
  fireEvent.click(within(dialog).getByRole('button', { name: '下一個地點' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm', bearing: DEFAULT_SPATIAL_BEARING + 30, zoom: 1 }));
  fireEvent.click(within(dialog).getByRole('button', { name: '放大空間圖' }));
  fireEvent.click(within(dialog).getByRole('button', { name: '看全部地點' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: null, bearing: DEFAULT_SPATIAL_BEARING + 30, zoom: 1 }));
  fireEvent.click(within(dialog).getByRole('button', { name: '放大空間圖' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: DEFAULT_SPATIAL_BEARING + 30, zoom: 1.25 }));
  fireEvent.click(within(dialog).getByRole('button', { name: '回到北向' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 0, zoom: 1.25 }));
  expect(within(dialog).getByText('視角方位 0° · 縮放 125%')).toBeTruthy();
  expect(within(dialog).getByText('畫面北向').parentElement?.querySelector('g')?.getAttribute('transform')).toBe('rotate(0 20 20)');
  const restoreZoom = within(dialog).getByRole('button', { name: '還原 100% 縮放' }) as HTMLButtonElement;
  expect(restoreZoom.disabled).toBe(false);
  fireEvent.click(restoreZoom);
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: null, bearing: 0, zoom: 1 }));
  expect(within(dialog).getByText('視角方位 0° · 縮放 100%')).toBeTruthy();
  expect(restoreZoom.disabled).toBe(true);
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it.each([
  { label: '縮小空間圖', from: 0.7, bound: MIN_SPATIAL_ZOOM, fallback: '放大空間圖' },
  { label: '放大空間圖', from: 2.1, bound: MAX_SPATIAL_ZOOM, fallback: '回到北向' },
  { label: '還原 100% 縮放', from: 1.25, bound: 1, fallback: '北向 100%' },
])('hands focus to an enabled camera control before disabling $label', async ({ label, from, bound, fallback }) => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const changed = scene.create.mock.calls[0][2].onCameraChange;
  act(() => changed({ bearing: 30, zoom: from }));
  const button = dialog.getByRole('button', { name: label }) as HTMLButtonElement;
  const next = dialog.getByRole('button', { name: fallback });
  act(() => button.focus());
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  expect(document.activeElement).toBe(next);
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library', bearing: 30, zoom: bound }));
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it('keeps intermediate camera focus and never redirects focus from an unrelated control', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = within(await open());
  const zoomIn = dialog.getByRole('button', { name: '放大空間圖' }) as HTMLButtonElement;
  const picker = dialog.getByRole('combobox', { name: '想去哪裡' });
  act(() => zoomIn.focus());
  fireEvent.click(zoomIn);
  expect(zoomIn.disabled).toBe(false);
  expect(document.activeElement).toBe(zoomIn);
  act(() => scene.create.mock.calls[0][2].onCameraChange({ bearing: 30, zoom: 2.1 }));
  act(() => picker.focus());
  fireEvent.click(zoomIn);
  expect(zoomIn.disabled).toBe(true);
  expect(document.activeElement).toBe(picker);
});

it('reflects gesture camera changes in accessible bounded controls without reloading graphics', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const changed = scene.create.mock.calls[0][2].onCameraChange;
  act(() => changed({ bearing: 420, zoom: 9 }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 60, zoom: MAX_SPATIAL_ZOOM }));
  const zoomIn = within(dialog).getByRole('button', { name: '放大空間圖' }) as HTMLButtonElement;
  expect(zoomIn.disabled).toBe(true);
  expect(zoomIn.hasAttribute('aria-disabled')).toBe(false);
  const callsAtMaximum = scene.setView.mock.calls.length;
  fireEvent.click(zoomIn);
  expect(scene.setView).toHaveBeenCalledTimes(callsAtMaximum);
  expect(within(dialog).getByText('視角方位 60° · 縮放 250%')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '向左旋轉' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 30, zoom: MAX_SPATIAL_ZOOM }));
  expect(within(dialog).getByText('視角方位 30° · 縮放 250%')).toBeTruthy();
  act(() => changed({ bearing: -60, zoom: 0 }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 300, zoom: MIN_SPATIAL_ZOOM }));
  expect(within(dialog).getByText('視角方位 300° · 縮放 65%')).toBeTruthy();
  const zoomOut = within(dialog).getByRole('button', { name: '縮小空間圖' }) as HTMLButtonElement;
  expect(zoomOut.disabled).toBe(true);
  expect(zoomOut.hasAttribute('aria-disabled')).toBe(false);
  const callsAtMinimum = scene.setView.mock.calls.length;
  fireEvent.click(zoomOut);
  expect(scene.setView).toHaveBeenCalledTimes(callsAtMinimum);
  const restoreZoom = within(dialog).getByRole('button', { name: '還原 100% 縮放' }) as HTMLButtonElement;
  expect(restoreZoom.disabled).toBe(false);
  fireEvent.click(restoreZoom);
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library', bearing: 300, zoom: 1 }));
  expect(within(dialog).getByText('視角方位 300° · 縮放 100%')).toBeTruthy();
  expect(restoreZoom.disabled).toBe(true);
  expect(within(dialog).getByRole('heading', { name: '本校圖書館' })).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it('restores north and normal scale in one action while retaining the selected place', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const changed = scene.create.mock.calls[0][2].onCameraChange;
  act(() => changed({ bearing: 359.8, zoom: 1.5 }));
  expect(within(dialog).getByText('視角方位 0° · 縮放 150%')).toBeTruthy();
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library', bearing: 359.8, zoom: 1.5 }));
  fireEvent.click(within(dialog).getByRole('button', { name: '北向 100%' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'library', bearing: 0, zoom: 1 }));
  expect(within(dialog).getByText('視角方位 0° · 縮放 100%')).toBeTruthy();
  expect(within(dialog).getByRole('heading', { name: '本校圖書館' })).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it('keeps real place information and navigation available after WebGL failure and permits a retry', async () => {
  scene.create.mockImplementationOnce(() => { throw new Error('WebGL unavailable'); });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={null} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/這次無法顯示立體畫面/)).toBeTruthy();
  expect(within(dialog).getByRole('group', { name: '校園地點空間圖' }).tabIndex).toBe(-1);
  expect(within(dialog).queryByRole('group', { name: '調整空間視角' })).toBeNull();
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  const retry = within(dialog).getByRole('button', { name: '重試立體畫面' });
  retry.focus();
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  // The retry button disappears. Focus must not fall back to the page body.
  expect(document.activeElement).toBe(within(dialog).getByRole('group', { name: '校園地點空間圖' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm' }));
});

it('disposes a lost graphics context and retains the selected place', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[1]} onSelect={vi.fn()} />);
  const dialog = await open();
  act(() => scene.create.mock.calls[0][2].onError());
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  expect(scene.dispose).toHaveBeenCalledTimes(1);
});

it('does not create a late scene after closing during the import', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={null} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  fireEvent.click(screen.getByRole('button', { name: '關閉視窗' }));
  await act(async () => {});
  expect(scene.create).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('applies live system and site motion preferences without recreating the graphics context', async () => {
  document.documentElement.dataset.reducedMotion = 'true';
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ motion: false }));
  await act(async () => { document.documentElement.dataset.reducedMotion = 'false'; });
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ motion: true }));
  act(() => {
    const reduced = media.get('(prefers-reduced-motion: reduce)')!;
    reduced.matches = true;
    reduced.listeners.forEach((notify) => notify());
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '下一個地點' }));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: 'dorm', motion: false }));
  await act(async () => { document.documentElement.dataset.theme = 'dark'; });
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ dark: true, motion: false }));
  expect(scene.create).toHaveBeenCalledTimes(1);
});

it('keeps motion and theme preferences reactive on Safari with legacy MediaQueryList listeners', async () => {
  const legacyMedia = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
  vi.stubGlobal('matchMedia', (query: string) => {
    if (!legacyMedia.has(query)) legacyMedia.set(query, { matches: false, listeners: new Set() });
    const entry = legacyMedia.get(query)!;
    return {
      get matches() { return entry.matches; },
      // Older iOS Safari exposes only addListener/removeListener.
      addListener: (notify: () => void) => entry.listeners.add(notify),
      removeListener: (notify: () => void) => entry.listeners.delete(notify),
    };
  });
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const motion = legacyMedia.get('(prefers-reduced-motion: reduce)')!;
  const theme = legacyMedia.get('(prefers-color-scheme: dark)')!;
  expect(motion.listeners.size).toBe(1);
  expect(theme.listeners.size).toBe(1);
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ motion: true, dark: false }));
  act(() => {
    motion.matches = true;
    motion.listeners.forEach((notify) => notify());
  });
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ motion: false, dark: false }));
  act(() => {
    theme.matches = true;
    theme.listeners.forEach((notify) => notify());
  });
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ motion: false, dark: true }));
  expect(scene.create).toHaveBeenCalledTimes(1);
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  expect(motion.listeners.size).toBe(0);
  expect(theme.listeners.size).toBe(0);
});

it('suspends graphics when the page is hidden or the canvas is outside the viewport', async () => {
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={null} onSelect={vi.fn()} />);
  const dialog = await open();
  const host = within(dialog).getByRole('group', { name: '校園地點空間圖' });
  const bounds = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 320, 180));
  const notify = (isIntersecting: boolean) =>
    intersection?.([observerEntry(host, isIntersecting, undefined, 42)], {} as IntersectionObserver);
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
  act(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  act(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    bounds.mockReturnValue(new DOMRect(0, window.innerHeight + 10, 320, 180));
    document.dispatchEvent(new Event('visibilitychange'));
    notify(false);
  });
  expect(scene.setActive).toHaveBeenLastCalledWith(false);
  bounds.mockReturnValue(new DOMRect(0, 40, 320, 180));
  act(() => notify(true));
  expect(scene.setActive).toHaveBeenLastCalledWith(true);
});

it('preserves single-source warnings and their exact source links', async () => {
  const parking = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-parking-p1')!;
  render(<CampusSpatialExplorer school="pu" locations={[parking]} selected={parking} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(within(dialog).getByText(/僅有單一資料來源/)).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '查看地點資料來源（另開分頁）' }).getAttribute('href')).toBe(parking.sourceUrl);
  expect(within(dialog).getByRole('slider').hasAttribute('disabled')).toBe(true);
  expect(within(dialog).getByRole('button', { name: '上一個地點' }).hasAttribute('disabled')).toBe(true);
});

it('does not offer an empty tour and rejects points spread across distant campuses', async () => {
  const view = render(<CampusSpatialExplorer school="other-school" locations={[]} selected={null} onSelect={vi.fn()} />);
  expect(screen.queryByRole('button', { name: '空間導覽' })).toBeNull();
  view.rerender(<CampusSpatialExplorer school="other-school" locations={[places[0], { ...places[1], lat: 25.04, lng: 121.53 }]} selected={null} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  expect(screen.getByText(/範圍超出單一校區/)).toBeTruthy();
  expect(scene.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '返回平面地圖' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('destroys old-school graphics and exposes only the replacement school after remounting', async () => {
  const view = render(<CampusSpatialExplorer key="school-a" school="school-a" locations={places} selected={null} onSelect={vi.fn()} />);
  await open();
  const replacement = { ...places[0], id: 'new-library', name: '另一校圖書館' };
  view.rerender(<CampusSpatialExplorer key="school-b" school="school-b" locations={[replacement]} selected={null} onSelect={vi.fn()} />);
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('option', { name: '另一校圖書館' })).toBeTruthy();
  // The camera now has its own live status; scope this assertion to the
  // place guidance so adding accessible announcements cannot break school isolation.
  const guidance = within(screen.getByRole('dialog', { name: '校園空間導覽' }))
    .getByText('請選擇地點，確認位置後再開啟導航。');
  expect(guidance.getAttribute('role')).toBe('status');
  expect(screen.queryByRole('heading', { name: '本校圖書館' })).toBeNull();
  expect(scene.create.mock.calls[1][1].points.map((point: { id: string }) => point.id)).toEqual(['new-library']);
});

it('closes an emptied tour and does not reopen it when location data returns', async () => {
  const props = { school: 'other-school', selected: null, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  await open();
  view.rerender(<CampusSpatialExplorer {...props} locations={[]} />);
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  view.rerender(<CampusSpatialExplorer {...props} locations={places} />);
  expect(screen.getByRole('button', { name: '空間導覽' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens destination details and walking navigation when the selected deep link resolves during the tour', async () => {
  const props = { school: 'other-school', onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={[places[1]]} selected={null} />);
  const tour = within(await open());
  expect(tour.getByText('請選擇地點，確認位置後再開啟導航。')).toBeTruthy();
  expect(tour.queryByRole('link', { name: /步行導航/ })).toBeNull();

  await act(async () => {
    view.rerender(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  });

  expect(tour.getByRole('heading', { name: places[0].name })).toBeTruthy();
  const google = new URL(tour.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  const apple = new URL(tour.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
  const coordinates = `${places[0].lat},${places[0].lng}`;
  expect(google.searchParams.get('destination')).toBe(coordinates);
  expect(apple.searchParams.get('daddr')).toBe(coordinates);
});

it('keeps the explicitly requested overview when a selected deep link resolves', async () => {
  const props = { school: 'other-school', locations: places, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} selected={null} />);
  const tour = within(await open());
  fireEvent.click(tour.getByRole('button', { name: '看全部地點' }));

  view.rerender(<CampusSpatialExplorer {...props} selected={places[0]} />);

  expect(tour.getByRole('combobox')).toHaveProperty('value', '');
  expect(tour.queryByRole('link', { name: /步行導航/ })).toBeNull();
});

it('keeps the destination chosen in the tour when a selected deep link resolves', async () => {
  const props = { school: 'other-school', locations: places, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} selected={null} />);
  const tour = within(await open());
  fireEvent.change(tour.getByRole('combobox'), { target: { value: places[1].id } });

  view.rerender(<CampusSpatialExplorer {...props} selected={places[0]} />);

  expect(tour.getByRole('heading', { name: places[1].name })).toBeTruthy();
});

it('withdraws inherited navigation when a source makes the original automatic match ambiguous', async () => {
  const props = { school: 'other-school', onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  const dialog = await open();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  // The old ID can still exist; the parent has withdrawn its automatic choice.
  view.rerender(<CampusSpatialExplorer {...props} locations={places} selected={null} />);
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: null }));
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  view.rerender(<CampusSpatialExplorer {...props} locations={[...places]} selected={null} />);
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('requires a fresh choice when the selected location disappears instead of using the first replacement', async () => {
  const props = { school: 'other-school', onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  const dialog = await open();
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  const replacement = { ...places[1], id: 'replacement-dorm' };
  view.rerender(<CampusSpatialExplorer {...props} locations={[replacement]} selected={null} />);
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(within(dialog).queryByRole('heading', { name: '本校宿舍' })).toBeNull();
  const missingGuidance = within(dialog).getByText(/先前選擇的地點已變更或不在目前地圖範圍/);
  expect(missingGuidance.getAttribute('role')).toBe('status');
  expect(missingGuidance.getAttribute('aria-live')).toBe('polite');
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  expect(within(dialog).getByRole('button', { name: '看全部地點' }).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: null }));

  view.rerender(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
});

it('requires a fresh choice when the source reuses an inherited POI ID at a different destination', async () => {
  const onSelect = vi.fn();
  const props = { school: 'other-school', onSelect };
  const view = render(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  const dialog = await open();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  const replacement = { ...places[0], lat: places[0].lat + 0.002, name: '新圖書館' };
  view.rerender(<CampusSpatialExplorer {...props} locations={[replacement, places[1]]} selected={places[0]} />);
  // The stale destination must disappear synchronously from the accessible
  // controls. A changed model intentionally disposes the previous WebGL
  // scene and asynchronously imports/creates the replacement scene, so its
  // setView() call is not guaranteed during the same React render tick.
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
  const changedGuidance = within(dialog).getByText(/先前選擇的地點已變更或不在目前地圖範圍/);
  expect(changedGuidance.getAttribute('role')).toBe('status');
  expect(changedGuidance.getAttribute('aria-atomic')).toBe('true');
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(scene.create).toHaveBeenCalledTimes(2);
    expect(scene.setView).toHaveBeenLastCalledWith(expect.objectContaining({ selectedId: null }));
  });

  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: replacement.id } });
  expect(within(dialog).queryByText(/先前選擇的地點已變更或不在目前地圖範圍/)).toBeNull();
  const directions = new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  expect(directions.searchParams.get('destination')).toBe(`${replacement.lat},${replacement.lng}`);
  const updatedApple = new URL(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
  expect(updatedApple.searchParams.get('daddr')).toBe(`${replacement.lat},${replacement.lng}`);
  expect(updatedApple.searchParams.get('dirflg')).toBe('w');
  fireEvent.click(within(dialog).getByRole('button', { name: '在平面地圖查看' }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(replacement);
});

it('revokes a deliberate 3D choice if its ID is reused at a changed coordinate, even with the same name', async () => {
  const onSelect = vi.fn();
  const props = { school: 'other-school', selected: null, onSelect };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = await open();
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  const movedDorm = { ...places[1], lng: places[1].lng + 0.003 };
  view.rerender(<CampusSpatialExplorer {...props} locations={[places[0], movedDorm]} />);
  expect(within(dialog).queryByText(/先前選擇的地點已變更或不在目前地圖範圍/)).toBeTruthy();
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  expect(onSelect).not.toHaveBeenCalled();

  view.rerender(<CampusSpatialExplorer {...props} locations={places} />);
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();

  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  const directions = new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  expect(directions.searchParams.get('destination')).toBe(`${places[1].lat},${places[1].lng}`);
  expect(within(dialog).getByRole('heading', { name: movedDorm.name })).toBeTruthy();
});

it('keeps a still-valid destination after a temporary area-too-large model recovers', async () => {
  const far = { id: 'far-campus', name: '遠距校區', category: '其他', description: '', lat: 25, lng: 121 };
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = await open();
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  await act(async () => {
    view.rerender(<CampusSpatialExplorer {...props} locations={[...places, far]} />);
  });
  expect(within(dialog).getByText(/這組地點的範圍超出單一校區/)).toBeTruthy();
  expect(within(dialog).queryByText(/先前選擇的地點已變更或不在目前地圖範圍/)).toBeNull();

  await act(async () => {
    view.rerender(<CampusSpatialExplorer {...props} locations={places} />);
  });
  expect(within(dialog).getByRole('heading', { name: '本校宿舍' })).toBeTruthy();
  const directions = new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  expect(directions.searchParams.get('destination')).toBe(`${places[1].lat},${places[1].lng}`);
  expect(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeTruthy();
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('dorm');
});


it.each(['changed', 'malformed'] as const)('revokes a retained destination when wide-area data contains a %s duplicate', async (kind) => {
  const far = { id: 'far-campus', name: '遠距校區', category: '其他', description: '', lat: 25, lng: 121 };
  const props = { school: 'other-school', selected: places[0], onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} />);
  const dialog = await open();
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  const duplicate = kind === 'changed'
    ? { ...places[1], lng: places[1].lng + 0.001 }
    : { id: places[1].id } as MapLocation;
  await act(async () => {
    view.rerender(<CampusSpatialExplorer {...props} locations={[...places, far, duplicate]} />);
  });
  expect(within(dialog).getByText(/這組地點的範圍超出單一校區/)).toBeTruthy();
  await act(async () => {
    view.rerender(<CampusSpatialExplorer {...props} locations={places} />);
  });
  expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
  expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dorm' } });
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('opens a scoped building preview with one dialog and releases the campus graphics', async () => {
  const onSelect = vi.fn();
  render(<CampusSpatialExplorer school="other-school" locations={places} selected={places[0]} onSelect={onSelect} />);
  const dialog = await open();
  fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
  const preview = await screen.findByRole('dialog', { name: '平面圖建模預覽' });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.queryByRole('dialog', { name: '校園空間導覽' })).toBeNull();
  expect(preview.textContent).toContain('本校圖書館');
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(within(preview).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
  fireEvent.click(within(preview).getByRole('button', { name: '關閉視窗' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: '本校圖書館' })).toBeTruthy();
  expect(onSelect).not.toHaveBeenCalled();
});

it('drops a building preview when its selected campus location is withdrawn', async () => {
  const props = { school: 'other-school', locations: places, onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} selected={places[0]} />);
  const dialog = await open();
  fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
  await screen.findByRole('dialog', { name: '平面圖建模預覽' });
  view.rerender(<CampusSpatialExplorer {...props} locations={places.slice(1)} selected={null} />);
  expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
  expect(screen.getByRole('dialog', { name: '校園空間導覽' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '平面圖建模預覽' })).toBeNull();
});


it.each([true, false])('revokes navigation and isolates unsaved editor changes after a same-ID update (preview open: %s)', async (previewOpen) => {

  const props = { school: 'other-school', onSelect: vi.fn() };
  const view = render(<CampusSpatialExplorer {...props} locations={places} selected={places[0]} />);
  const dialog = await open();
  if (previewOpen) {
    fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
    const preview = within(await screen.findByRole('dialog', { name: '平面圖建模預覽' }));
    fireEvent.click(preview.getByRole('button', { name: '載入示意範例' }));
    fireEvent.click(preview.getByText('管理樓層'));
    const floor = within(preview.getByRole('group', { name: '1F 樓層設定' }));
    fireEvent.click(floor.getByRole('button', { name: '編輯樓層' }));
    fireEvent.change(floor.getByLabelText('樓層名稱'), { target: { value: '未匯出的樓層名稱' } });
    fireEvent.click(floor.getByRole('button', { name: '套用樓層設定' }));
    expect(preview.getByRole('group', { name: '未匯出的樓層名稱 樓層設定' })).toBeTruthy();
  }

  const moved = { ...places[0], name: '更新後的圖書館', category: '學習', lat: places[0].lat + 0.002 };
  view.rerender(<CampusSpatialExplorer {...props} locations={[moved, ...places.slice(1)]} selected={moved} />);
  if (previewOpen) {

    expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
    expect(screen.getByText(/原圖面地點已變更或無法唯一確認/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: '未匯出的樓層名稱 樓層設定' })).toBeNull();

  }
  const tour = within(screen.getByRole('dialog', { name: '校園空間導覽' }));
  expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
  expect(tour.getByRole('button', { name: '看全部地點' }).getAttribute('aria-pressed')).toBe('true');
  expect(tour.queryByRole('link', { name: /步行導航/ })).toBeNull();
  expect(tour.queryByRole('button', { name: '平面圖建模預覽' })).toBeNull();
  expect(tour.queryByRole('slider')).toBeNull();
  expect(tour.getByRole('combobox')).toHaveProperty('value', '');

  fireEvent.change(tour.getByRole('combobox'), { target: { value: places[1].id } });
  expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
  expect(tour.getByRole('heading', { name: places[1].name })).toBeTruthy();
  expect(tour.getByRole('button', { name: '上一個地點' }).hasAttribute('disabled')).toBe(false);
  const google = new URL(tour.getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
  const apple = new URL(tour.getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
  expect(google.searchParams.get('destination')).toBe(`${places[1].lat},${places[1].lng}`);
  expect(apple.searchParams.get('daddr')).toBe(`${places[1].lat},${places[1].lng}`);
  fireEvent.click(tour.getByRole('button', { name: '平面圖建模預覽' }));

  const nextPreview = await screen.findByRole('dialog', { name: '平面圖建模預覽' });
  expect(nextPreview.textContent).toContain(places[1].name);
  expect(nextPreview.textContent).not.toContain('未匯出的樓層名稱');
  expect(within(nextPreview).queryByRole('group', { name: '未匯出的樓層名稱 樓層設定' })).toBeNull();

});

it('adds source-checked Providence building shapes without changing navigation or hiding source dates', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  let resolveFetch: ((value: unknown) => void) | undefined;
  const fetchMock = vi.fn(() => new Promise((resolve) => { resolveFetch = resolve; }));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(fetchMock).toHaveBeenCalledWith('/api/public/campus-footprints', expect.objectContaining({ signal: expect.anything() }));
  // Only the loading state belongs to the live region, not its source links.
  expect(within(dialog).getByText(/正在讀取靜宜建築輪廓/).getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('link', { name: '© OpenStreetMap 貢獻者（另開分頁）' }).closest('[role="status"]')).toBeNull();
  const outline = [
    { lat: 24.22624, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58131 },
  ];
  const buildings = parseProvidenceOsmFootprints({
    elements: [{ type: 'way', id: 255784049, geometry: outline,
      tags: { building: 'yes' }, version: 7, timestamp: '2026-10-15T08:09:10Z' }],
  });
  const fetchedAt = new Date().toISOString();
  const osmBaseAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 60 * 60 * 1000)
    .toISOString().replace('.000Z', 'Z');
  await act(async () => {
    resolveFetch?.({ ok: true, text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: false, osmBaseAt,
    }) });
  });
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  expect(within(dialog).getByText(/1 棟公開建築輪廓/).getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('link', { name: '靜宜官方校園圖與實境導覽（另開分頁）' }).closest('[role="status"]')).toBeNull();
  // Both provenance labels can show the same calendar day; anchor by meaning.
  expect(within(dialog).getByText(new RegExp(`^資料讀取：${fetchedAt.slice(0, 10)}`))).toBeTruthy();
  expect(within(dialog).getByText(new RegExp(`OSM 資料庫同步：${osmBaseAt.slice(0, 10)}.*非現地查證`))).toBeTruthy();
  expect(within(dialog).getByText(/高度：12 公尺示意.*無 OSM 高度標註.*非實際樓高/)).toBeTruthy();
  expect(within(dialog).getByText(/OSM way 版本 v7.*2026-10-15/)).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '© OpenStreetMap 貢獻者（另開分頁）' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Firestore/custom map markers can reuse a bundled source ID, but their
// name, category or position may no longer identify the audited building.
// Without any source-checked *visible* candidate, do not request the entire
// campus OSM snapshot merely because its old ID happens to match.
it.each([
  { reason: 'same ID at a moved coordinate', override: { lat: 24.237 } },
  { reason: 'same ID moved 53m diagonally', override: { lat: 24.226632, lng: 120.581727 } },
  { reason: 'same ID under a different name', override: { name: '另一棟圖書館' } },
  { reason: 'same ID reclassified as a bus stop', override: { category: '公車站' } },
])('skips OSM network work for $reason without losing navigation', async ({ override }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const mapPlace: MapLocation = { ...library, ...override };
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[mapPlace]} selected={mapPlace} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/目前篩選的地點沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(within(dialog).queryByRole('button', { name: '重新讀取建築輪廓' })).toBeNull();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).queryByRole('link', { name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）' })).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '© OpenStreetMap 貢獻者（另開分頁）' })).toBeTruthy();
});

it('starts OSM loading only after a reused library ID regains its audited identity, then aborts when lost', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const displaced: MapLocation = { ...library, lat: library.lat + 0.01 };
  let signal: AbortSignal | undefined;
  const fetchMock = vi.fn((_url: string, options: { signal: AbortSignal }) => {
    signal = options.signal;
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const view = render(
    <CampusSpatialExplorer school="pu" locations={[displaced]} selected={displaced} onSelect={onSelect} />,
  );
  const dialog = await open();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  view.rerender(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={onSelect} />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(signal?.aborted).toBe(false);
  expect(within(dialog).getByText(/正在讀取靜宜建築輪廓/)).toBeTruthy();

  // Even though the ID remains constant, a later POI identity withdrawal
  // must revoke the request before any response can be treated as sourced.
  view.rerender(<CampusSpatialExplorer school="pu" locations={[displaced]} selected={displaced} onSelect={onSelect} />);
  await waitFor(() => expect(signal?.aborted).toBe(true));
  expect(within(dialog).getByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('withdraws a visible OSM building when the map POI identity changes while the dialog is open', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const moved: MapLocation = { ...library, lat: library.lat + 0.01 };
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const { rerender } = render(
    <CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={onSelect} />,
  );
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  rerender(<CampusSpatialExplorer school="pu" locations={[moved]} selected={moved} onSelect={onSelect} />);
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: moved.id } });
  await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
  expect(within(dialog).getByText(/目前篩選的地點沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(within(dialog).queryByText(/棟公開建築輪廓/)).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）' })).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});


it('offers an opt-in dated outline for an empty filtered view of a partial public snapshot without mixing sources', async () => {
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const { default: second } = await import('./fixtures/providence-teaching-osm-reference-20261201.json');
  const buildings = [...parseProvidenceOsmFullWayExport(first), ...parseProvidenceOsmFullWayExport(second)];
  expect(buildings).toHaveLength(6);
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const zhugu = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const liveBuildings = buildings.filter((building) => building.poiId === library.id);
  const datedBuildings = buildings.filter((building) => building.poiId === zhugu.id);
  expect(liveBuildings).toHaveLength(1);
  expect(datedBuildings).toHaveLength(1);
  const now = Date.parse('2026-12-02T00:00:00Z');
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings: liveBuildings,
    fetchedAt: new Date(now).toISOString(), stale: false,
  }))).mockResolvedValueOnce(jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference',
    observedDate: '2026-12-01', expiresAt: '2026-12-08T00:00:00.000Z',
    atomicSnapshot: false, fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/', buildings,
  })));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const onSelect = vi.fn();
    const { rerender } = render(<CampusSpatialExplorer school="pu" locations={[zhugu]} selected={zhugu} onSelect={onSelect} />);
    const dialog = await open();
    expect(await within(dialog).findByText('0 棟公開建築輪廓')).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    const button = within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await within(dialog).findByText('1 棟歷史建築外框參考')).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(datedBuildings));
    expect(within(dialog).queryByText(/棟公開建築輪廓/)).toBeNull();
    expect(within(dialog).getByText(/資料日期：2026-12-01（非即時、非現地查證）/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'ODbL 1.0 圖資授權（另開分頁）' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Adding a live-covered POI revokes the dated view, even though a second
    // historical-only POI remains visible. Never combine their geometries.
    rerender(<CampusSpatialExplorer school="pu" locations={[library, zhugu]} selected={zhugu} onSelect={onSelect} />);
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(liveBuildings));
    expect(within(dialog).getByText('1 棟公開建築輪廓')).toBeTruthy();
    expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '查看有日期的建築外框參考' })).toBeNull();
    // Returning to the empty view requires renewed consent, not a cached
    // historical download or a new Overpass request.
    rerender(<CampusSpatialExplorer school="pu" locations={[zhugu]} selected={zhugu} onSelect={onSelect} />);
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    dateSpy.mockRestore();
  }
});

it('does not claim stale outlines are visible when the current filter has none, including during and after a failed refresh', async () => {
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const { default: second } = await import('./fixtures/providence-teaching-osm-reference-20261201.json');
  const buildings = [...parseProvidenceOsmFullWayExport(first), ...parseProvidenceOsmFullWayExport(second)];
  expect(buildings).toHaveLength(6);
  const libraryOnly = buildings.filter((building) => building.poiId === 'pu-library');
  expect(libraryOnly).toHaveLength(1);
  const target = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const now = Date.parse('2026-12-02T12:00:00Z');
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
  let rejectRefresh!: (reason: Error) => void;
  const stalled = new Promise<Response>((_, reject) => { rejectRefresh = reject; });
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings: libraryOnly,
    fetchedAt: new Date(now - 25 * 60 * 60 * 1000).toISOString(), stale: true,
  }))).mockReturnValueOnce(stalled).mockResolvedValueOnce(jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference',
    observedDate: '2026-12-01', expiresAt: '2026-12-08T00:00:00.000Z',
    atomicSnapshot: false, fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/', buildings,
  })));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[target]} selected={target} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText('0 棟公開建築輪廓')).toBeTruthy();
    expect(within(dialog).getByText(/暫存的舊快照沒有目前篩選範圍的有效外框/)).toBeTruthy();
    expect(within(dialog).queryByText(/目前使用有日期標註的舊輪廓/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '查看有日期的建築外框參考' })).toBeNull();
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const status = within(dialog).getByText('正在檢查更新，目前範圍仍無可顯示的公開輪廓。');
    expect(status.getAttribute('role')).toBe('status');
    expect(retry.getAttribute('aria-describedby')).toBe(status.id);
    expect(within(dialog).queryByText(/暫時保留舊輪廓/)).toBeNull();
    await act(async () => { rejectRefresh(new Error('offline during refresh')); });
    expect(await within(dialog).findByText(/更新未成功，目前範圍仍無可顯示的公開輪廓/)).toBeTruthy();
    expect(within(dialog).queryByText(/仍顯示先前有日期標註的舊輪廓/)).toBeNull();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // A failed stale refresh now offers the independently dated reference,
    // but never downloads it without consent or mixes it with the stale cache.
    const historicalButton = within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' });
    fireEvent.click(historicalButton);
    expect(await within(dialog).findByText('1 棟歷史建築外框參考')).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints)
      .toEqual(buildings.filter((building) => building.poiId === target.id)));
    expect(within(dialog).queryByText(/棟公開建築輪廓/)).toBeNull();
    expect(within(dialog).getAllByRole('button', { name: '重新讀取建築輪廓' })).toHaveLength(1);
    expect(within(dialog).getByRole('link', { name: 'ODbL 1.0 圖資授權（另開分頁）' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    fireEvent.click(within(dialog).getByRole('button', { name: '隱藏歷史建築外框參考' }));
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(within(dialog).getByText('0 棟公開建築輪廓')).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: '重新讀取建築輪廓' })).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally {
    dateSpy.mockRestore();
  }
});

it.each(['expired', 'east-before-window', 'east-expired', 'remaining-before-window', 'remaining-expired'] as const)('explains an empty public view when dated outlines are %s without another request', async (reason) => {
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const libraryOnly = parseProvidenceOsmFullWayExport(first).filter((building) => building.poiId === 'pu-library');
  expect(libraryOnly).toHaveLength(1);
  const target = reason === 'expired'
    ? PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!
    : reason.startsWith('east-')
      ? PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!
      : PROVIDENCE_CAMPUS_PLACES.find((place) => place.verification === 'cross-checked' &&
      /^https:\/\/www\.openstreetmap\.org\/way\/[1-9]\d*$/.test(place.sourceUrl) &&
      hasProvidenceRemainingOutline(place.id))!;
  expect(target).toBeTruthy();
  const now = Date.parse(reason === 'expired' ? '2026-12-08T00:00:00Z'
    : reason === 'east-expired' || reason === 'remaining-expired' ? '2026-12-10T00:00:00Z'
      : '2026-12-02T00:00:00Z');
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings: libraryOnly,
    fetchedAt: new Date(now).toISOString(), stale: false,
  })));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[target]} selected={target} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText('0 棟公開建築輪廓')).toBeTruthy();
    expect(within(dialog).getByText('目前篩選範圍沒有可顯示的公開建築輪廓。')).toBeTruthy();
    expect(within(dialog).getByText('歷史建築外框參考不在有效期限內；地點標記與導航仍可使用。')).toBeTruthy();
    expect(within(dialog).queryByText(/可選擇有日期的歷史外框參考/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '查看有日期的建築外框參考' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '查看 12/03 歷史建築外框' })).toBeNull();
    expect(within(dialog).queryByText('目前篩選的地點沒有已收錄的歷史建築外框參考。')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '查看全部可用歷史建築外框' })).toBeNull();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    dateSpy.mockRestore();
  }
});

it.each(['pagehide', 'expiry-focus', 'uncovered-filter', 'mixed-filter', 'manual-dismiss', 'building-plan', 'building-plan-pending', 'manual-cancel-pending'] as const)('offers dated outlines only on explicit request during live OSM cooldown and removes them on %s', async (reason) => {
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const { default: second } = await import('./fixtures/providence-teaching-osm-reference-20261201.json');
  const buildings = [...parseProvidenceOsmFullWayExport(first), ...parseProvidenceOsmFullWayExport(second)];
  expect(buildings).toHaveLength(6);
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const uncovered = PROVIDENCE_CAMPUS_PLACES.find((place) => place.verification === 'cross-checked' &&
    /^https:\/\/www\.openstreetmap\.org\/way\/[1-9]\d*$/.test(place.sourceUrl) &&
    hasProvidenceRemainingOutline(place.id))!;
  expect(uncovered).toBeTruthy();
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse('{}', {
    status: 503, headers: { 'Retry-After': '60' },
  }));
  const referenceResponse = jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference',
    observedDate: '2026-12-01', expiresAt: '2026-12-08T00:00:00.000Z',
    atomicSnapshot: false, fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    buildings,
  }));
  let resolveReference: ((response: Response) => void) | undefined;
  if (reason === 'building-plan-pending' || reason === 'manual-cancel-pending') {
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveReference = resolve; }));
    if (reason === 'manual-cancel-pending') fetchMock.mockResolvedValueOnce(referenceResponse.clone());
  } else {
    fetchMock.mockResolvedValueOnce(referenceResponse);
  }
  vi.stubGlobal('fetch', fetchMock);
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T00:00:00Z'));
  try {
    const onSelect = vi.fn();
    const { rerender } = render(<CampusSpatialExplorer school="pu" locations={reason === 'mixed-filter' ? [library, uncovered] : [library]} selected={library} onSelect={onSelect} />);
    let dialog = await open();
    const referenceButton = await within(dialog).findByRole('button', { name: '查看有日期的建築外框參考' });
    const coverage = within(dialog).getByText(new RegExp(`歷史參考涵蓋目前範圍 1 / ${reason === 'mixed-filter' ? 2 : 1} 筆建築候選：${library.name}`));
    expect(referenceButton.getAttribute('aria-describedby')).toBe(coverage.id);
    expect(coverage.id).not.toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    expect(retry.hasAttribute('disabled')).toBe(true);
    referenceButton.focus();
    fireEvent.click(referenceButton);
    if (reason === 'manual-cancel-pending') {
      const cancel = await within(dialog).findByRole('button', { name: '取消讀取歷史外框參考' });
      expect(cancel).toBe(referenceButton);
      expect(document.activeElement).toBe(cancel);
      expect(cancel.getAttribute('aria-expanded')).toBe('false');
      expect(cancel.getAttribute('aria-disabled')).not.toBe('true');
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;
      expect(signal.aborted).toBe(false);
      fireEvent.click(cancel);
      await waitFor(() => expect(signal.aborted).toBe(true));
      const reopen = within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' });
      expect(reopen).toBe(cancel);
      expect(document.activeElement).toBe(reopen);
      expect(within(dialog).queryByText(/正在讀取歷史外框參考/)).toBeNull();
      expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
      expect(retry.hasAttribute('disabled')).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      fireEvent.click(reopen);
      expect(await within(dialog).findByText('1 棟歷史建築外框參考')).toBeTruthy();
      const hide = within(dialog).getByRole('button', { name: '隱藏歷史建築外框參考' });
      fireEvent.click(hide);
      await act(async () => { resolveReference!(referenceResponse); });
      expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
      expect(within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' })).toBe(referenceButton);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      return;
    }
    if (reason === 'building-plan-pending') {
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;
      expect(signal.aborted).toBe(false);
      fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
      const plan = await screen.findByRole('dialog', { name: '平面圖建模預覽' });
      expect(signal.aborted).toBe(true);
      await act(async () => { resolveReference!(referenceResponse); });
      fireEvent.click(within(plan).getByRole('button', { name: '關閉視窗' }));
      dialog = await screen.findByRole('dialog', { name: '校園空間導覽' });
      expect(within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' })).toBeTruthy();
      expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      return;
    }
    expect(await within(dialog).findByText('1 棟歷史建築外框參考')).toBeTruthy();
    const dismiss = within(dialog).getByRole('button', { name: '隱藏歷史建築外框參考' });
    expect(dismiss).toBe(referenceButton);
    expect(document.activeElement).toBe(dismiss);
    expect(dismiss.getAttribute('aria-expanded')).toBe('true');
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/public/providence-footprint-reference',
      expect.objectContaining({ redirect: 'error', cache: 'no-store', signal: expect.anything() }));
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints)
      .toEqual(buildings.filter((building) => building.poiId === library.id)));
    expect(within(dialog).getByText(/資料日期：2026-12-01（非即時、非現地查證）/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'ODbL 1.0 圖資授權（另開分頁）' })).toBeTruthy();
    if (reason === 'mixed-filter') {
      expect(within(dialog).getByText(new RegExp(`此歷史參考未涵蓋：${uncovered.name}`))).toBeTruthy();
      expect(within(dialog).getByText(/外框涵蓋 1 \/ 2 筆目前範圍候選/)).toBeTruthy();
    } else {
      expect(within(dialog).queryByText(/此歷史參考未涵蓋/)).toBeNull();
    }
    expect(within(dialog).queryByText(/棟公開建築輪廓/)).toBeNull();
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    if (reason === 'expiry-focus') {
      dateSpy.mockReturnValue(Date.parse('2026-12-08T00:00:00Z'));
      fireEvent(window, new Event('focus'));
      expect(within(dialog).getByText(/歷史建築外框參考不在有效期限內/)).toBeTruthy();
      expect(within(dialog).queryByRole('button', { name: '查看有日期的建築外框參考' })).toBeNull();
    } else if (reason === 'uncovered-filter') {
      rerender(<CampusSpatialExplorer school="pu" locations={[uncovered]} selected={uncovered} onSelect={onSelect} />);
      await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
      expect(within(dialog).queryByRole('button', { name: '查看有日期的建築外框參考' })).toBeNull();
      expect(within(dialog).getByText('歷史建築外框參考不在有效期限內；地點標記與導航仍可使用。')).toBeTruthy();
      // Changing the map filter revokes the previous destination. Do not
      // implicitly navigate to the newly inherited marker.
      const picker = within(dialog).getByRole('combobox', { name: '想去哪裡' }) as HTMLSelectElement;
      expect(picker.value).toBe('');
      expect(within(dialog).queryByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeNull();
      expect(within(dialog).queryByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' })).toBeNull();
      expect(within(dialog).getByText(/已停用導航。請重新選擇地點/)).toBeTruthy();
      fireEvent.change(picker, { target: { value: uncovered.id } });
      expect(picker.value).toBe(uncovered.id);
      const google = new URL(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' }).getAttribute('href')!);
      expect(google.searchParams.get('destination')).toBe(`${uncovered.lat},${uncovered.lng}`);
      const apple = new URL(within(dialog).getByRole('link', { name: '開啟 Apple 地圖步行導航（另開分頁）' }).getAttribute('href')!);
      expect(apple.searchParams.get('daddr')).toBe(`${uncovered.lat},${uncovered.lng}`);
      expect(onSelect).not.toHaveBeenCalled();
    } else if (reason === 'building-plan') {
      fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
      const plan = await screen.findByRole('dialog', { name: '平面圖建模預覽' });
      fireEvent.click(within(plan).getByRole('button', { name: '關閉視窗' }));
      dialog = await screen.findByRole('dialog', { name: '校園空間導覽' });
      await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
      expect(within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' })).toBeTruthy();
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
      expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
    } else if (reason === 'manual-dismiss') {
      fireEvent.click(dismiss);
      await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
      const reopenedControl = within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' });
      expect(reopenedControl).toBe(referenceButton);
      expect(document.activeElement).toBe(reopenedControl);
      expect(reopenedControl.getAttribute('aria-expanded')).toBe('false');
      expect(retry.hasAttribute('disabled')).toBe(true);
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    } else {
      fireEvent(window, new Event('pagehide'));
    }
    expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
    expect(within(dialog).getByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    dateSpy.mockRestore();
  }
});

it('falls back after 15 seconds even if an OSM proxy ignores abort, and ignores late success', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  let signal: AbortSignal | undefined;
  type LateResponse = { ok: true; text: () => Promise<string>; body: {
    cancel: () => Promise<void>; getReader: () => unknown;
  } };
  let resolveFetch: ((value: LateResponse) => void) | undefined;
  // Simulate a response that ignores AbortSignal entirely: abort alone must
  // never leave the campus browser stuck on its loading message.
  vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal: AbortSignal }) => {
    signal = init.signal;
    return new Promise<LateResponse>((resolve) => {
      resolveFetch = resolve;
    });
  }));
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(within(dialog).getByText(/正在讀取靜宜建築輪廓/)).toBeTruthy();
    const callback = timeoutSpy.mock.calls.find(([, delay]) => delay === 15_000)?.[0];
    expect(typeof callback).toBe('function');
    await act(async () => { (callback as () => void)(); });
    expect(signal?.aborted).toBe(true);
    expect(within(dialog).getByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    // Timeout must throttle subsequent requests even if AbortSignal is ignored.
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
    fireEvent.click(retry);
    fireEvent(window, new Event('pageshow'));
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create).toHaveBeenCalledTimes(1);
    expect(scene.create.mock.calls[0][2].footprints).toEqual([]);

    // The request may finally finish after the visible timeout. A valid late
    // snapshot must not revive the expired request or silently change the map.
    const outline = [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ];
    const buildings = parseProvidenceOsmFootprints({
      elements: [{ type: 'way', id: 255784049, geometry: outline, tags: { building: 'yes' } }],
    });
    expect(buildings).toHaveLength(1);
    const text = vi.fn(async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
    }));
    const cancel = vi.fn(async () => {});
    const getReader = vi.fn();
    await act(async () => {
      resolveFetch?.({ ok: true, text, body: { cancel, getReader } });
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(getReader).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect(scene.create).toHaveBeenCalledTimes(1);
  } finally {
    timeoutSpy.mockRestore();
  }
});

it.each([
  { status: 203, contentRange: null },
  { status: 206, contentRange: 'bytes 0-119/250' },
  { status: 200, contentRange: 'bytes 0-119/250' },
])('rejects a transformed or ranged OSM API response ($status, $contentRange)', async ({ status, contentRange }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const response = jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date().toISOString(), stale: false,
  }), {
    status,
    headers: contentRange ? { 'Content-Range': contentRange } : undefined,
  });
  // Response.ok is true for every synthetic case; status alone cannot be
  // inferred from ok, and parsing must not begin for these untrusted bodies.
  expect(response.ok).toBe(true);
  const json = vi.spyOn(response, 'json');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(json).not.toHaveBeenCalled();
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls[0][2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});


// The public endpoint bounds its decoded upstream OSM payload. A downstream
// proxy could still advertise a huge or malformed 200 response. Reject before
// json() to protect mobile memory; keep verified POIs and walking directions.
it.each([
  { contentLength: '2000001', reason: 'oversized declared body' },
  { contentLength: '9'.repeat(40), reason: 'overflowing decimal length' },
  { contentLength: '1e8', reason: 'nondecimal length' },
])('rejects a $reason on a 200 OSM response without parsing it', async ({ contentLength }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const cancel = vi.fn().mockResolvedValue(undefined);
  const json = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: { get: (name: string) => name === 'content-length' ? contentLength : null },
    body: { cancel },
    json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent.click(retry);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Embedded WebViews without a readable Response stream used to call json()
// directly, bypassing the decoded-byte limit. Both ASCII and multi-byte UTF-8
// payloads must be rejected before parsing a spoofed, otherwise valid map.
it.each(['ASCII', 'UTF-8'] as const)(
  'rejects oversized non-streaming %s OSM responses without installing geometry',
  async (encoding) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const buildings = parseProvidenceOsmFootprints({ elements: [{
      type: 'way', id: 255784049, tags: { building: 'yes' },
      geometry: [
        { lat: 24.22624, lon: 120.58131 },
        { lat: 24.22624, lon: 120.58143 },
        { lat: 24.22634, lon: 120.58143 },
        { lat: 24.22634, lon: 120.58131 },
        { lat: 24.22624, lon: 120.58131 },
      ],
    }] });
    expect(buildings).toHaveLength(1);
    const raw = JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
      extra: encoding === 'ASCII' ? 'x'.repeat(2_000_001) : '中'.repeat(700_000),
    });
    expect(raw.length > 2_000_000 || new TextEncoder().encode(raw).byteLength > 2_000_000).toBe(true);
    const textBody = vi.fn().mockResolvedValue(raw);
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200, body: null,
      headers: { get: () => null }, text: textBody, json,
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(textBody).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  },
);

// An OSM snapshot is optional. A JSON-only fetch bridge cannot prove the
// decoded size or the declared Content-Length, so it must not parse and install
// geometry even when it advertises a plausible small response.
it.each([null, '100', '2000001'])(
  'rejects uninspectable JSON-only OSM bodies (Content-Length %s)',
  async (length) => {
    const { library, body } = sourcedLibraryFootprintFixture();
    const json = vi.fn(async () => JSON.parse(body));
    const headers = new Headers();
    if (length !== null) headers.set('Content-Length', length);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, headers, json }));
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(json).not.toHaveBeenCalled();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  },
);

it('accepts a byte-verified OSM outline with 160 coordinate pairs', async () => {
  const { library, body, buildings: [building] } = sourcedLibraryFootprintFixture();
  const segmentsPerEdge = MAX_VERTICES / building.outline.length;
  const outline = building.outline.flatMap(([lon, lat], index) => {
    const [nextLon, nextLat] = building.outline[(index + 1) % building.outline.length];
    return Array.from({ length: segmentsPerEdge }, (_, segment) => {
      const fraction = segment / segmentsPerEdge;
      return [lon + (nextLon - lon) * fraction, lat + (nextLat - lat) * fraction];
    });
  });
  expect(outline).toHaveLength(160);
  const buildings = [{ ...building, outline }];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(JSON.stringify({ ...JSON.parse(body), buildings }))));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  await waitFor(() => expect(scene.create.mock.lastCall?.[2].footprints).toEqual(buildings));
});

// text() is still a supported legacy path, but identity framing must agree
// with the actual re-encoded bytes before the OSM polygon can be trusted.
// A 3-byte mismatch also covers WebViews stripping a UTF-8 BOM in text().
it.each([
  { offset: 0, accepted: true },
  { offset: 1, accepted: false },
  { offset: -1, accepted: false },
  { offset: 3, accepted: false },
])('checks identity Content-Length on text-only OSM bodies (offset $offset)', async ({ offset, accepted }) => {
  const { library, body, buildings } = sourcedLibraryFootprintFixture();
  const declared = new TextEncoder().encode(body).byteLength + offset;
  const text = vi.fn(async () => body);
  const json = vi.fn(async () => JSON.parse(body));
  const headers = new Headers({ 'Content-Length': String(declared) });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, headers, text, json }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(accepted
    ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(text).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  if (accepted) {
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings));
  } else {
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  }
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Fetch decodes Content-Encoding before exposing arrayBuffer(). Some embedded
// WebViews supply those decoded bytes but neither a ReadableStream nor text().
// Never use eager json() when bytes can be size-checked before parsing.
it.each([
  { encoding: 'gzip', length: '100', oversized: false },
  { encoding: 'gzip', length: '100', oversized: true },
  { encoding: 'identity', length: 'actual', oversized: false },
  { encoding: 'identity', length: null, oversized: true },
  { encoding: null, length: null, oversized: false },
  { encoding: null, length: '2000001', oversized: false },
])('bounds byte-only WebView snapshots (%j)', async ({ encoding, length, oversized }) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const raw = oversized
    ? JSON.stringify({ ...JSON.parse(body) as Record<string, unknown>, padding: 'x'.repeat(2_000_001) })
    : body;
  const bytes = new TextEncoder().encode(raw);
  const arrayBuffer = vi.fn().mockResolvedValue(bytes.buffer);
  const headers = new Headers();
  if (encoding !== null) headers.set('Content-Encoding', encoding);
  if (length !== null) headers.set('Content-Length', length === 'actual' ? String(bytes.byteLength) : length);
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, body: null,
    headers, arrayBuffer,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  if (!oversized && length !== '2000001') {
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings));
  } else {
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  }
  expect(arrayBuffer).toHaveBeenCalledTimes(length === '2000001' ? 0 : 1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each([
  'exact', 'trailing whitespace', 'escaped text', 'understated', 'overstated',
  'truncated', 'invalid JSON', 'invalid snapshot', 'missing length', 'invalid length',
  'stacked coding', 'invalid coding', 'conflicting framing',
])('verifies a legacy Response with hidden body readers and %s', async (variant) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  let raw = body;
  if (variant === 'trailing whitespace') raw += '\r\n \t';
  if (variant === 'escaped text') raw = raw.replace('OpenStreetMap', '\\u004fpenStreetMap');
  if (variant === 'truncated') raw = raw.slice(0, -1);
  if (variant === 'invalid JSON') raw += '!';
  if (variant === 'invalid snapshot') raw = raw.replace('OpenStreetMap', 'unknown');
  const headers = new Headers({ 'Content-Type': 'application/json', 'Content-Encoding': 'identity' });
  const length = new TextEncoder().encode(variant === 'truncated' ? body : raw).byteLength;
  if (variant !== 'missing length') {
    const declared = length + (variant === 'understated' ? -1 : variant === 'overstated' ? 1 : 0);
    headers.set('Content-Length', variant === 'invalid length' ? '1, 2' : String(declared));
  }
  if (variant === 'stacked coding') headers.set('Content-Encoding', 'identity, gzip');
  if (variant === 'invalid coding') headers.set('Content-Encoding', 'identity; bad');
  if (variant === 'conflicting framing') headers.set('Transfer-Encoding', 'chunked');
  const response = new Response(raw, { headers });
  for (const member of ['body', 'text', 'arrayBuffer', 'blob', 'bytes']) {
    Object.defineProperty(response, member, { value: undefined });
  }
  const json = vi.spyOn(response, 'json');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const valid = !['understated', 'overstated', 'truncated', 'invalid JSON',
    'invalid snapshot', 'invalid length', 'conflicting framing'].includes(variant);
  expect(await within(dialog).findByText(valid ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(valid ? buildings : []);
  expect(json).not.toHaveBeenCalled();
});

// Match the media-type cases in the other footprint consumer's tests.
const compatibleFootprintContentTypes = new Set<string | null>([
  null, 'application/json', ' APPLICATION/JSON ',
  'Application/Json ; charset = "UTF-8"', 'application/json; CHARSET=utf-8',
  'application/custom+json', 'APPLICATION/VND.EXAMPLE_CAMPUS+JSON',
  'application/vnd.overpass+json; profile="campus"',
  'application/vnd.overpass+json ; profile="campus; extended view"; charset=UTF-8',
  'application/json; profile="note; charset=iso-8859-1"',
]);
const footprintContentTypes = [
  ...compatibleFootprintContentTypes,
  'text/html', 'text/plain', 'text/plain; charset=utf-8', 'application/xml',
  'application/octet-stream', 'application/json, text/html', 'text/custom+json',
  'application/json; charset=iso-8859-1', 'application/json; charset=utf-16',
  'application/vnd.overpass+json; charset="Shift_JIS"', 'application/json; charset=',
  'application/json; charset=UTF-8; charset=iso-8859-1',
  'application/json; profile="unterminated; charset=UTF-8',
  '', ';', 'application/', 'application/+json', 'application/bad name+json',
];

it.each(footprintContentTypes.flatMap((contentType) =>
  (['valid', 'invalid JSON', 'unverified source', 'invalid structure'] as const)
    .map((payload) => ({ contentType, payload })),
))('validates $payload outline data with Content-Type $contentType', async ({ contentType, payload }) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const raw = {
    valid: body,
    'invalid JSON': body + '!',
    'unverified source': body.replace('OpenStreetMap', 'unknown'),
    'invalid structure': '{"schoolId":"pu","source":"OpenStreetMap"}',
  }[payload];
  const headers = new Headers();
  if (contentType !== null) headers.set('Content-Type', contentType);
  const response = new Response(new TextEncoder().encode(raw), { headers });
  const read = vi.spyOn(response.body!, 'getReader');
  const cancel = vi.spyOn(response.body!, 'cancel');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const compatible = compatibleFootprintContentTypes.has(contentType);
  const valid = payload === 'valid' && compatible;
  expect(await within(dialog).findByText(valid ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  if (compatible) {
    expect(read).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  } else {
    expect(read).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  }
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(valid ? buildings : []);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Preserve baseline HTTP status/size backoff; an incompatible 200 MIME is
// additionally rejected before reading the body. A plain 500 still keeps
// its existing manual retry without a fallback cooldown.
it.each([null, 'application/json', 'application/octet-stream', 'text/plain', 'text/html']
  .flatMap((mime) => ['valid 200', 'invalid 200', '500', '500 with Retry-After', '429', '429 with Retry-After']
    .flatMap((kind) => ['normal', 'empty', 'over cap declared', 'over cap actual']
      .map((size) => ({ mime, kind, size }))),
  ))('matches merge-base outlines and retry for $mime / $kind / $size', async ({ mime, kind, size }) => {
  const { library, body, buildings } = sourcedLibraryFootprintFixture();
  const status = kind.startsWith('500') ? 500 : kind.startsWith('429') ? 429 : 200;
  const headers = new Headers();
  if (mime !== null) headers.set('Content-Type', mime);
  const explicitCooldown = kind.endsWith('with Retry-After');
  if (explicitCooldown) headers.set('Retry-After', '600');
  if (size === 'empty') headers.set('Content-Length', '0');
  if (size === 'over cap declared') headers.set('Content-Length', '2000001');

  let raw = kind === 'valid 200' ? body : '<html>Login</html>';
  if (size === 'empty') raw = '';
  if (size === 'over cap actual') raw += ' '.repeat(2_000_001);
  const bytes = new TextEncoder().encode(raw);
  const response = new Response(bytes, { status, headers });
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  const baselineSnapshot = status === 200 && compatibleFootprintContentTypes.has(mime) &&
    size !== 'over cap declared' && bytes.byteLength <= 2_000_000
    ? await response.clone().json().then(parseProvidenceFootprintSnapshot, () => null) : null;
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = within(await open());
  if (baselineSnapshot) {
    expect(await dialog.findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  } else {
    expect(await dialog.findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    const baselineCooldown = status !== 500 || explicitCooldown || size === 'over cap declared';
    const retry = dialog.getByRole('button', { name: '重新讀取建築輪廓' });
    expect(retry.hasAttribute('disabled')).toBe(baselineCooldown);
    if (explicitCooldown) expect(dialog.getByText(/約 10 分鐘冷卻/)).toBeTruthy();
    if (!baselineCooldown) {
      fetchMock.mockResolvedValueOnce(jsonResponse(body));
      fireEvent.click(retry);
      expect(await dialog.findByText(/1 棟公開建築輪廓/)).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  }
});

// When a captive portal / intermediary returns status 200 with an invalid
// media declaration, its body may never finish. Reject on headers, not 15s
// later after getReader() has allocated a stream on a mobile WebView.
it.each([
  'text/html', 'application/octet-stream', 'application/json, text/html',
  '', 'text/plain',
])('cancels a stalled 200 OSM response with incompatible MIME %s', async (contentType) => {
  const { library } = sourcedLibraryFootprintFixture();
  const cancel = vi.fn().mockResolvedValue(undefined);
  const getReader = vi.fn(() => { throw new Error('Invalid MIME must not be read'); });
  const json = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: new Headers({ 'Content-Type': contentType }),
    body: { cancel, getReader }, json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(await dialog.findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(getReader).not.toHaveBeenCalled();
  expect(json).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(dialog.getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledOnce();
});

// Some proxies and embedded WebViews expose incompatible HTTP framing even
// when their Fetch shim reports 200. The map must not read or cache such a
// response; otherwise a JSON-looking fragment may be mistaken for complete OSM.
it.each(['chunked', 'gzip, chunked', ''])(
  'rejects HTTP 200 with conflicting Transfer-Encoding %j and Content-Length before reading',
  async (transferEncoding) => {
    const { library } = sourcedLibraryFootprintFixture();
    const cancel = vi.fn().mockResolvedValue(undefined);
    const getReader = vi.fn(() => { throw new Error('Conflicting framing must not be read'); });
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      headers: new Headers({
        'Content-Type': 'application/json',
        'Content-Length': '40',
        'Transfer-Encoding': transferEncoding,
      }),
      body: { cancel, getReader }, json,
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]}
      selected={library} onSelect={vi.fn()} />);
    const dialog = within(await open());
    expect(await dialog.findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(getReader).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(dialog.getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
    expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledOnce();
  },
);

it('accepts a complete chunked OSM response without a conflicting Content-Length', async () => {
  const { library, body, buildings } = sourcedLibraryFootprintFixture();
  const response = new Response(new TextEncoder().encode(body), {
    headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
  });
  const read = vi.spyOn(response.body!, 'getReader');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(await dialog.findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A 200 response that explicitly declares zero bytes can never be a complete
// footprint snapshot, regardless of MIME, Content-Encoding or fake JSON body.
// Prevent old WebView fallbacks from accidentally accepting this framing.
it.each([null, '', 'application/octet-stream', 'text/plain', 'text/html', 'application/json, text/html']
  .flatMap((mime) => [null, 'identity', 'gzip'].flatMap((encoding) =>
    ['complete', 'empty', 'html'].map((kind) => ({ mime, encoding, kind })),
  )))('rejects zero-length WebView MIME $mime / encoding $encoding / $kind', async ({
  mime, encoding, kind,
}) => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const headers = new Headers({ 'Content-Length': '000' });
  if (mime !== null) headers.set('Content-Type', mime);
  if (encoding !== null) headers.set('Content-Encoding', encoding);
  const raw = kind === 'complete' ? body : kind === 'html' ? '<html>Login</html>' : '';
  const response = new Response(new TextEncoder().encode(raw), { headers });
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A public Wi-Fi login page or broken proxy can provide headers but never
// finish the body. Reject explicitly empty framing before any stream read.
it.each([
  { contentType: 'application/json', contentLength: '0' },
  { contentType: 'application/json', contentLength: '000' },
])('cancels an unread, stalled 200 response ($contentType / $contentLength)', async ({
  contentType, contentLength,
}) => {
  const { library } = sourcedLibraryFootprintFixture();
  const cancel = vi.fn().mockResolvedValue(undefined);
  const getReader = vi.fn(() => { throw new Error('Body must not be read'); });
  const json = vi.fn();
  const headers = new Headers({ 'Content-Type': contentType });
  if (contentLength !== null) headers.set('Content-Length', contentLength);
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, headers,
    body: { cancel, getReader },
    json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(cancel).toHaveBeenCalledOnce();
  expect(getReader).not.toHaveBeenCalled();
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('rejects redirected HTTP 200 footprints before reading even valid-looking JSON', async () => {
  // A login gateway, CDN or WebView bridge must not exchange an audited OSM
  // snapshot for another endpoint's JSON, even when the body passes the schema.
  // The real fetch rejects redirects itself; simulate a bridge that ignores
  // redirect: 'error' and returns a followed response anyway.
  const { library } = sourcedLibraryFootprintFixture();
  const cancel = vi.fn().mockResolvedValue(undefined);
  const getReader = vi.fn(() => { throw new Error('Redirected body must not be read'); });
  const json = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, redirected: true,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    body: { cancel, getReader },
    json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/api/public/campus-footprints', expect.objectContaining({
    redirect: 'error', signal: expect.any(AbortSignal),
  }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(getReader).not.toHaveBeenCalled();
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('accepts a small, valid non-streaming text response for legacy WebViews', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const textBody = vi.fn().mockResolvedValue(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date().toISOString(), stale: false,
  }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, body: null, headers: { get: () => null },
    text: textBody,
  }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(textBody).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('accepts a complete, correctly sized JSON snapshot with a valid Content-Length', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const payload = JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date().toISOString(), stale: false,
  });
  const bytes = new TextEncoder().encode(payload);
  // Deliberately fragment the stream to verify byte offsets and UTF-8
  // reconstruction, rather than relying on a single Response body chunk.
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      const split = Math.floor(bytes.byteLength / 2);
      controller.enqueue(bytes.subarray(0, split));
      controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json',
      'Content-Length': String(bytes.byteLength) },
  });
  const json = vi.spyOn(response, 'json');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  // A native streaming Response must use bounded decoded-byte reading,
// not Response.json(), which buffers without an actual byte ceiling.
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A downstream captive-portal/WebView bridge may expose inconsistent
// identity framing even when the JSON is syntactically complete and has a
// valid school/source/geometry contract. Do not install it as audited 3D.
it.each([
  { description: 'overdelivered bytes', delta: -1 },
  { description: 'truncated declared body', delta: 1 },
])('rejects $description of a 200 identity-encoded OSM snapshot', async ({ delta }) => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const bytes = new TextEncoder().encode(body);
  const cancel = vi.fn();
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      // Deliberately keep the overdelivery stream open: rejection must not
      // wait for EOF once more bytes arrive than the header permits.
      if (delta > 0) controller.close();
    },
    cancel,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'identity',
      'Content-Length': String(bytes.byteLength + delta) },
  });
  const json = vi.spyOn(response, 'json');
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(await dialog.findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(dialog.getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(json).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
  if (delta < 0) await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  else expect(cancel).not.toHaveBeenCalled();
});

function sourcedLibraryFootprintFixture() {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  if (buildings.length !== 1) throw new Error('Missing source-checked OSM fixture');
  return { library, buildings, body: JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap',
    fetchedAt: new Date().toISOString(), stale: false, buildings,
  }) };
}

// Compare the byte and text readers against the snapshot validator applied
// to parsed JSON. The baseline canvas starts each foreground mount, defaults
// to visible, and uses isIntersecting to suspend/resume rendering.
const capabilityCases = [
  'all available', 'no TextDecoder', 'no TextEncoder', 'no body.getReader',
  'invalid viewport', 'throwing viewport', 'no IntersectionObserver',
  'partial TextDecoder', 'partial TextEncoder', 'throwing body.getReader',
] as const;
it.each(capabilityCases.flatMap((capability) =>
  (['small', 'large', 'incomplete'] as const).map((payload) => ({ capability, payload })),
))('matches merge-base visible outcomes with $capability / $payload', async ({ capability, payload }) => {
  const { library, body, buildings } = sourcedLibraryFootprintFixture();
  // Exercise an accepted large payload below the retained 2 MB cap.
  const raw = payload === 'incomplete' ? body.slice(0, -1) : payload === 'large'
    ? JSON.stringify({ ...JSON.parse(body), padding: 'x'.repeat(1_900_000) }) : body;
  const json = async () => JSON.parse(raw) as unknown;
  const baselineSnapshot = await json().then((value) => parseProvidenceFootprintSnapshot(value), () => null);
  const NativeEncoder = TextEncoder;
  const makeResponse = () => {
    if (capability === 'no TextDecoder' || capability === 'partial TextDecoder') {
      return { ok: true, status: 200, json, arrayBuffer: async () => new NativeEncoder().encode(raw).buffer };
    }
    if (capability === 'no TextEncoder' || capability === 'partial TextEncoder') {
      return { ok: true, status: 200, json, text: async () => raw };
    }
    if (capability === 'no body.getReader') return { ok: true, status: 200, text: async () => raw, body: {} };
    if (capability === 'throwing body.getReader') return {
      ok: true, status: 200, text: async () => raw,
      body: { get getReader() { throw new TypeError('stream reader unavailable'); } },
    };
    return new Response(raw, { headers: { 'Content-Type': 'application/json' } });
  };
  if (capability === 'no TextDecoder') vi.stubGlobal('TextDecoder', undefined);
  if (capability === 'no TextEncoder') vi.stubGlobal('TextEncoder', undefined);
  if (capability === 'partial TextDecoder') vi.stubGlobal('TextDecoder', class {});
  if (capability === 'partial TextEncoder') vi.stubGlobal('TextEncoder', class {});
  vi.stubGlobal('fetch', vi.fn(async () => makeResponse()));

  const viewport = Object.assign(new EventTarget(), {
    width: window.innerWidth, height: capability === 'invalid viewport' ? 0 : window.innerHeight,
    offsetLeft: 0, offsetTop: 0,
  });
  if (capability === 'throwing viewport') Object.defineProperty(viewport, 'height', {
    get() { throw new Error('viewport dimensions unavailable'); },
  });
  vi.stubGlobal('visualViewport', viewport);

  const inViewTop = 40;
  const offscreenTop = window.innerHeight + 40;
  let top = inViewTop;
  let reportOnObserve = true;
  const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.getAttribute('aria-label') === '校園地點空間圖' ? new DOMRect(0, top, 320, 180) : new DOMRect();
  });
  vi.stubGlobal('IntersectionObserver', capability === 'no IntersectionObserver' ? undefined : class {
    constructor(private callback: IntersectionObserverCallback) { intersection = callback; }
    observe(target: Element) {
      if (reportOnObserve) this.callback([observerEntry(target, top === inViewTop)], {} as IntersectionObserver);
    }
    disconnect() {}
  });

  const onSelect = vi.fn();
  const explorer = (locations: MapLocation[]) =>
    <CampusSpatialExplorer school="pu" locations={locations} selected={library} onSelect={onSelect} />;
  const { rerender, unmount } = render(explorer([library]));
  const dialog = () => screen.getByRole('dialog');
  const host = () => {
    const node = dialog().querySelector<HTMLElement>('[aria-label="校園地點空間圖"]');
    if (!node) throw new Error('missing spatial host');
    return node;
  };
  const notify = (visible: boolean) => act(() =>
    intersection?.([observerEntry(host(), visible)], {} as IntersectionObserver));
  const check = async (action: string) => {
    // Compare the observable successful outcomes, after reaching foreground
    // and reporting a visible host when the action uses the observer.
    const expected = ['3D', ...(baselineSnapshot ? ['outlines'] : [])];
    const outlineStatus = baselineSnapshot ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/;
    await within(dialog()).findByText(outlineStatus);
    await waitFor(() => {
      const lastScene = scene.create.mock.calls.at(-1);
      const actual = [
        ...(host().parentElement?.dataset.spatialState === 'ready' &&
          scene.setActive.mock.lastCall?.[0] ? ['3D'] : []),
        ...(lastScene?.[2].footprints.length ? ['outlines'] : []),
      ];
      expect(actual, action).toEqual(expect.arrayContaining(expected));
      expect(lastScene?.[2].footprints, action).toEqual(baselineSnapshot ? buildings : []);
    });
  };
  const scrollOffscreen = () => {
    top = offscreenTop;
    notify(false);
    fireEvent.scroll(dialog());
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
  };

  try {
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    await check('automatic startup');

    fireEvent(window, new Event('pagehide'));
    expect(scene.setActive).toHaveBeenLastCalledWith(false);
    fireEvent(window, new Event('pageshow'));
    await check('page restore');

    scrollOffscreen();
    top = inViewTop;
    notify(true);
    fireEvent.scroll(dialog());
    await check('scroll into view');

    scrollOffscreen();
    top = inViewTop;
    reportOnObserve = false;
    const created = scene.create.mock.calls.length;
    await act(async () => fireEvent.click(within(dialog()).getByRole('button', { name: '重新啟動立體畫面' })));
    if (capability === 'no IntersectionObserver') fireEvent(window, new Event('pageshow'));
    await check('manual restart with no new observer report');
    expect(scene.create.mock.calls.length).toBeGreaterThan(created);

    reportOnObserve = true;
    const previous = scene.create.mock.calls.length;
    rerender(explorer([library, places[0]]));
    await check('rebuild');
    expect(scene.create.mock.calls.length).toBeGreaterThan(previous);

    fireEvent.click(within(dialog()).getByRole('button', { name: '關閉視窗' }));
    top = offscreenTop;
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    reportOnObserve = false;
    top = inViewTop;
    fireEvent.click(within(dialog()).getByRole('button', { name: '手動開啟立體畫面' }));
    await check('manual startup before another observer callback');
  } finally {
    unmount();
    layout.mockRestore();
  }
});

it.each([
  { length: '0', accepted: false },
  { length: '000', accepted: false },
  { length: '1', accepted: false },
  { length: '2000000', accepted: false },
  // The Fetch Headers constructor strips surrounding HTTP OWS before JS sees it.
  // '0040' is a valid decimal header, but it must match identity body bytes.
  { length: ' 0040 ', accepted: false },
  { length: '', accepted: false },
  { length: '40, 40', accepted: false },
  { length: '2000001', accepted: false },
])('checks declared Content-Length $length before reading', async ({ length, accepted }) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const response = jsonResponse(body, { headers: { 'Content-Length': length } });
  if (length === ' 0040 ') {
    expect(response.headers.get('content-length')).toBe('0040');
  }
  const read = vi.spyOn(response.body!, 'getReader');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(accepted ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(['0', '000', '', '40, 40', '2000001'].includes(length) ? 0 : 1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(accepted ? buildings : []);
});

it('rejects a legacy WebView text body over the decoded UTF-8 byte limit', async () => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const raw = JSON.stringify({ ...JSON.parse(body) as Record<string, unknown>, padding: '中'.repeat(700_000) });
  const textBody = vi.fn().mockResolvedValue(raw);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, body: null, text: textBody,
  }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(textBody).toHaveBeenCalledOnce();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
});

// A legacy WebView can expose text() while lacking TextEncoder. Counting only
// UTF-16 units would silently accept a >2 MB CJK/emoji UTF-8 response.
it.each([
  { kind: 'CJK over limit', padding: '中'.repeat(700_000), accepted: false },
  { kind: 'emoji over limit', padding: '😀'.repeat(525_000), accepted: false },
  { kind: 'small CJK body', padding: '中'.repeat(10), accepted: true },
])('enforces decoded UTF-8 bytes before json() without TextEncoder ($kind)', async ({
  padding, accepted,
}) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const raw = JSON.stringify({ ...JSON.parse(body) as Record<string, unknown>, padding });
  const actualBytes = new TextEncoder().encode(raw).byteLength;
  expect(raw.length).toBeLessThan(2_000_000);
  expect(actualBytes > 2_000_000).toBe(!accepted);
  vi.stubGlobal('TextEncoder', undefined);
  const text = vi.fn().mockResolvedValue(raw);
  const json = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, body: null, headers: new Headers(), text, json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(accepted ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(text).toHaveBeenCalledOnce();
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(accepted ? buildings : []);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Merge-base reads Fetch's decoded body independently of Content-Encoding.
it.each([
  'gzip', 'GZIP', 'x-gzip', ' br ', 'deflate', 'zstd', 'dcb', 'dcz',
  'gzip, br', 'zstd, deflate, GZIP, br', 'br, gzip, gzip', 'identity, gzip',
  'identity', '', 'unknown', 'gzip;q=1', 'gzip, unknown',
])(
  'matches merge-base for decoded outline data with Content-Encoding %j', async (coding) => {
    const { library, buildings, body } = sourcedLibraryFootprintFixture();
    // Browser fetch has already decoded the body before exposing the ReadableStream.
    const bytes = new TextEncoder().encode(body);
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(bytes); controller.close(); },
    }), {
      status: 200,
      // For an explicitly identity-encoded response, the declared byte count
      // must equal the decoded body. Other codings describe transport bytes.
      headers: { 'Content-Encoding': coding,
        'Content-Length': coding === 'identity' ? String(bytes.byteLength) : '40' },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  },
);

// Content-Length is optional and can be incorrect. A decoded-byte cap must
// reject a too-large streaming 200 response before JSON parsing and keep
// campus POIs/navigation usable without hammering the public API.
it.each([
  { description: 'no Content-Length', headers: new Headers() },
  { description: 'an understated Content-Length', headers: new Headers({ 'Content-Length': '20' }) },
  { description: 'zstd wire framing', headers: new Headers({ 'Content-Length': '40', 'Content-Encoding': 'zstd' }) },
])('rejects more than 2 MB of decoded OSM JSON with $description', async ({ headers }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(1_000_000));
      controller.enqueue(new Uint8Array(1_000_001));
    },
    cancel,
  });
  const response = new Response(stream, {
    status: 200,
    headers,
  });
  const json = vi.spyOn(response, 'json');
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  fireEvent.click(retry);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each([
  { length: null, oversized: true },
  { length: '20', oversized: true },
  { length: null, oversized: false },
  { length: '2000001', oversized: false },
])('bounds reader bytes without TextDecoder (%j)', async ({ length, oversized }) => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  const valid = new TextEncoder().encode(`{"padding":"中",${body.slice(1)}`);
  const read = vi.fn();
  if (oversized) {
    read.mockResolvedValueOnce({ value: new Uint8Array(1_000_000) })
      .mockResolvedValueOnce({ value: new Uint8Array(1_000_001) });
  } else {
    const split = valid.indexOf(0xe4) + 1;
    read.mockResolvedValueOnce({ value: valid.subarray(0, split) })
      .mockResolvedValueOnce({ value: valid.subarray(split) })
      .mockResolvedValueOnce({ done: true });
  }
  // Further reads would consume more of the oversized body.
  read.mockRejectedValue(new Error('Unexpected extra read'));
  const cancel = vi.fn();
  const releaseLock = vi.fn();
  const getReader = vi.fn(() => ({ read, cancel, releaseLock }));
  const cancelBody = vi.fn();
  const text = vi.fn();
  const json = vi.fn();
  const arrayBuffer = vi.fn();
  const blob = vi.fn();
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (length !== null) headers.set('Content-Length', length);
  vi.stubGlobal('TextDecoder', undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, headers,
    body: { getReader, cancel: cancelBody }, text, json, arrayBuffer, blob,
  }));

  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const rejectedOnHeaders = length === '2000001';
  const accepted = !oversized && !rejectedOnHeaders;
  expect(await within(dialog).findByText(accepted
    ? /1 棟公開建築輪廓/ : /公開建築輪廓目前無法取得/)).toBeTruthy();
  await waitFor(() => expect(scene.create.mock.lastCall?.[2].footprints).toEqual(accepted ? buildings : []));
  expect(getReader).toHaveBeenCalledTimes(rejectedOnHeaders ? 0 : 1);
  expect(read).toHaveBeenCalledTimes(rejectedOnHeaders ? 0 :
    (oversized && length === '20') ? 1 : oversized ? 2 : 3);
  expect(cancel).toHaveBeenCalledTimes(oversized ? 1 : 0);
  expect(cancelBody).toHaveBeenCalledTimes(rejectedOnHeaders ? 1 : 0);
  expect(releaseLock).toHaveBeenCalledTimes(rejectedOnHeaders ? 0 : 1);
  for (const bufferBody of [text, json, arrayBuffer, blob]) {
    expect(bufferBody).not.toHaveBeenCalled();
  }
});

it.each(['invalid continuation', 'truncated sequence', 'overlong', 'surrogate'] as const)(
  'rejects malformed UTF-8 reader bytes without TextDecoder (%s)', async (kind) => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const prefix = new TextEncoder().encode('{"padding":"');
  const bad = kind === 'invalid continuation' ? [0xe4, 0x41, 0x41]
    : kind === 'truncated sequence' ? [0xe4, 0xb8]
    : kind === 'overlong' ? [0xc0, 0xaf] : [0xed, 0xa0, 0x80];
  const suffix = new TextEncoder().encode('",' + body.slice(1));
  const bytes = new Uint8Array([...prefix, ...bad, ...suffix]);
  const read = vi.fn().mockResolvedValueOnce({ value: bytes }).mockResolvedValueOnce({ done: true });
  const getReader = vi.fn(() => ({ read, cancel: vi.fn(), releaseLock: vi.fn() }));
  vi.stubGlobal('TextDecoder', undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }),
    body: { getReader, cancel: vi.fn() }, text: vi.fn(), json: vi.fn(), arrayBuffer: vi.fn(), blob: vi.fn(),
  }));

  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  await waitFor(() => expect(scene.create.mock.lastCall?.[2].footprints).toEqual([]));
});

// Some embedded WebViews construct TextDecoder with { fatal: true } but
// silently ignore that option, replacing bad source bytes with U+FFFD.
// A corrupted yet syntactically parseable 200 JSON must not install OSM geometry.
it.each([
  { kind: 'invalid UTF-8 continuation', bad: [0xe4, 0x41, 0x41] },
  { kind: 'UTF-8 encoded surrogate', bad: [0xed, 0xa0, 0x80] },
])('rejects $kind when a WebView TextDecoder ignores fatal mode', async ({ bad }) => {
  const { library, body } = sourcedLibraryFootprintFixture();
  const prefix = new TextEncoder().encode('{"padding":"');
  const suffix = new TextEncoder().encode('",' + body.slice(1));
  const corrupted = new Uint8Array([...prefix, ...bad, ...suffix]);
  const NativeDecoder = TextDecoder;
  // A non-fatal native decoder will silently make the bad input valid JSON.
  expect(JSON.parse(new NativeDecoder('utf-8').decode(corrupted))).toHaveProperty('schoolId', 'pu');
  vi.stubGlobal('TextDecoder', class {
    decode(bytes: Uint8Array) { return new NativeDecoder('utf-8').decode(bytes); }
  });
  const read = vi.fn().mockResolvedValueOnce({ value: corrupted })
    .mockResolvedValueOnce({ done: true });
  const releaseLock = vi.fn();
  const json = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    body: { getReader: () => ({ read, cancel: vi.fn(), releaseLock }) },
    json,
  }));

  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(releaseLock).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A downstream WebView/proxy can return an endless stream of zero-byte chunks.
// The 2 MB decoded-byte guard alone never progresses; cap stream iterations to
// keep the map responsive even when microtasks starve the 15s timeout.
it('stops an OSM stream of empty chunks without parsing JSON or hammering the source', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(0)); },
    cancel,
  });
  const response = new Response(stream, { status: 200 });
  const json = vi.spyOn(response, 'json');
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent.click(retry);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A long sequence of immediately resolved chunks must not monopolize a mobile
// WebView's event loop. Prove that a timer scheduled *after* stream reading
// starts gets a turn before all chunks are consumed, while the real decoded
// OSM snapshot remains intact. This is a synthetic transport fixture.
it('yields between fragmented campus outline chunks without losing valid geometry', async () => {
  const { library, buildings, body } = sourcedLibraryFootprintFixture();
  let produced = 0;
  let timerObservedAt: number | null = null;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      produced += 1;
      // Schedule only after the reader is actively consuming the stream,
      // not at construction (which could make a pre-fix test pass by chance).
      if (produced === 64) {
        window.setTimeout(() => { timerObservedAt = produced; }, 0);
      }
      if (produced <= 320) controller.enqueue(new Uint8Array(0));
      else {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      }
    },
  });
  const fetchMock = vi.fn().mockResolvedValue(new Response(stream, {
    status: 200, headers: { 'Content-Type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  await waitFor(() => expect(timerObservedAt).not.toBeNull());
  // Without yielding, the timer runs only after all 321 reads have finished.
  expect(timerObservedAt).toBeLessThan(320);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// Fetch may resolve its headers before a suspended WebView delivers the rest
// of the OSM body. Abort must cancel the acquired reader, not only the fetch
// controller, so closing or backgrounding the map stops unneeded data work.
it.each(['pagehide', 'dialog close'] as const)(
  'cancels a pending OSM response body on mobile %s',
  async (reason) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const cancel = vi.fn();
    // A valid 200 response whose stream has not finished (and will not
    // deliver more bytes until explicitly canceled).
    const response = new Response(new ReadableStream<Uint8Array>({
      pull() {},
      cancel,
    }), { status: 200 });
    const json = vi.spyOn(response, 'json');
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    await waitFor(() => expect(response.body?.locked).toBe(true));

    if (reason === 'pagehide') {
      fireEvent(window, new Event('pagehide'));
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    } else {
      fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    }

    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    expect(json).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (reason === 'pagehide') {
      fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
    }
  },
);

it('keeps the spatial map usable when Providence building geometry is unavailable', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const unavailableNotice = await within(dialog).findByText(/公開建築輪廓目前無法取得/);
  expect(unavailableNotice.getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).closest('[role="status"]')).toBeNull();
  expect(within(dialog).getByRole('button', { name: '在平面地圖查看' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(scene.create.mock.calls[0][2].footprints).toEqual([]);
});

it('keeps real campus navigation when a tampered API snapshot repeats a verified building', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const outline = [
    { lat: 24.22624, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58131 },
  ];
  const buildings = parseProvidenceOsmFootprints({
    elements: [{ type: 'way', id: 255784049, geometry: outline, tags: { building: 'yes' } }],
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap',
      fetchedAt: new Date().toISOString(), stale: false,
      buildings: [buildings[0], { ...buildings[0], heightMeters: 90, heightBasis: 'osm-tag' }],
    }),
  }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' })).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls[0][2].footprints).toEqual([]);
});

// Offline fetch rejections are usually TypeError. Some WebViews instead
// surface DOMException or an ordinary Error named NetworkError; all represent
// the same failed request and require origin backoff, not rapid manual retries.
it.each([
  { kind: 'TypeError', reason: () => new TypeError('Failed to fetch') },
  { kind: 'DOMException NetworkError', reason: () => new DOMException('Network disconnected', 'NetworkError') },
  { kind: 'Error named NetworkError', reason: () => Object.assign(new Error('WebView network offline'), { name: 'NetworkError' }) },
])('backs off a rejected OSM request with no response ($kind)', async ({ reason }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockRejectedValue(reason());
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
});

it('does not rate-limit a generic application failure disguised as a rejected OSM fetch', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockRejectedValue(new Error('Application error'));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(within(dialog).getByText(/公開建築輪廓目前無法取得/)).toBeTruthy());
  expect(retry.hasAttribute('disabled')).toBe(false);
  expect(window.sessionStorage.getItem('nuni:pu:osm-footprint-cooldown-until')).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

// Closing and reopening a dialog must not bypass an origin-protecting wait.
// The stored value is only a deadline; no map coordinates or student data.
it('retains a source cooldown after closing and reopening the spatial dialog', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const firstDialog = await open();
  const firstRetry = await within(firstDialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(firstRetry.hasAttribute('disabled')).toBe(true));
  const persisted = window.sessionStorage.getItem('nuni:pu:osm-footprint-cooldown-until');
  expect(Number(persisted)).toBeGreaterThan(Date.now());
  fireEvent.click(within(firstDialog).getByRole('button', { name: '關閉視窗' }));
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const reopened = screen.getByRole('dialog', { name: '校園空間導覽' });
  const retry = await within(reopened).findByRole('button', { name: '重新讀取建築輪廓' });
  expect(retry.hasAttribute('disabled')).toBe(true);
  expect(within(reopened).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(reopened).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('permits a deliberate retry after a restored cooldown expires, without automatic polling', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const key = 'nuni:pu:osm-footprint-cooldown-until';
  const future = Date.now() + 60_000;
  window.sessionStorage.setItem(key, String(future));
  const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', fetchMock);
  const now = vi.spyOn(Date, 'now');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    now.mockReturnValue(future + 1000);
    await act(async () => { fireEvent(window, new Event('pageshow')); });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    expect(window.sessionStorage.getItem(key)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  } finally {
    now.mockRestore();
  }
});

it.each(['not-a-timestamp', String(Date.now() + 3 * 24 * 60 * 60 * 1000)])(
  'ignores invalid or out-of-range stored OSM cooldown %s', async (badDeadline) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const key = 'nuni:pu:osm-footprint-cooldown-until';
    window.sessionStorage.setItem(key, badDeadline);
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    await open();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(window.sessionStorage.getItem(key)).toBeNull();
  },
);

// Synthetic HTTP 200 responses from a proxy can still be corrupt, truncated,
// or fail the OSM source/geometry contract. Reject them without inviting a
// rapid retry loop, while keeping POIs and the existing walking route available.
it.each([
  { label: 'truncated JSON', brokenJson: true, retryAfter: null, minutes: 1 },
  { label: 'untrusted OSM source', brokenJson: false, retryAfter: null, minutes: 1 },
  { label: 'truncated JSON with Retry-After', brokenJson: true, retryAfter: '600', minutes: 10 },
])('backs off an untrusted HTTP 200 footprint body ($label)', async ({ brokenJson, retryAfter, minutes }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const text = vi.fn().mockResolvedValue(brokenJson ? '{' :
    JSON.stringify({ schoolId: 'untrusted-campus', source: 'OpenStreetMap', buildings: [] }));
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: { get: (name: string) => name === 'retry-after' ? retryAfter : null },
    text,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(new RegExp(`約 ${minutes} 分鐘冷卻，到期後可再試`))).toBeTruthy();
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(text).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('keeps a dated stale outline when a subsequent HTTP 200 refresh has invalid JSON', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: true }),
    })
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => '{',
    });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
  fireEvent.click(retry);
  expect(await within(dialog).findByText(/更新未成功，仍顯示先前有日期標註的舊輪廓/)).toBeTruthy();
  expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(within(dialog).getByText(new RegExp(`資料讀取：${fetchedAt.slice(0, 10)}`))).toBeTruthy();
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('honors the API Retry-After cooldown without hammering Overpass or blocking navigation', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: false, status: 503,
      headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
    })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
    }) });
  vi.stubGlobal('fetch', fetchMock);
  // The scheduled callback must run after the absolute wall-clock deadline.
  // Invoking a timer early must never bypass a server cooldown.
  let now = Date.now();
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(/約 10 分鐘冷卻，到期後可再試/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    fireEvent.click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Use the actual scheduled cooldown callback instead of advancing every
    // unrelated React and graphics timer. This is a synthetic server response,
    // not a real public Overpass rate-limit observation.
    const release = timeoutSpy.mock.calls.find(([, delay]) => typeof delay === 'number' && delay >= 599_000 && delay <= 600_000)?.[0];
    expect(typeof release).toBe('function');
    now += 600_001;
    await act(async () => { (release as () => void)(); });
    expect(retry.hasAttribute('disabled')).toBe(false);
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).queryByText(/約 10 分鐘冷卻，到期後可再試/)).toBeNull();
  } finally {
    timeoutSpy.mockRestore();
    nowSpy.mockRestore();
  }
});

// Rejected HTTP headers arrive before the response body. An overloaded
// intermediary may continue streaming an error page or partial JSON unless
// we explicitly cancel the unused body; only headers determine the backoff.
it.each([
  { status: 503, ok: false, contentRange: null },
  { status: 200, ok: true, contentRange: 'bytes 0-99/200' },
])('cancels the unused OSM response body on rejected HTTP $status / range $contentRange',
  async ({ status, ok, contentRange }) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const cancel = vi.fn().mockResolvedValue(undefined);
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok, status,
      headers: { get: (name: string) => name === 'content-range' ? contentRange : null },
      body: { cancel },
      json,
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    expect(retry.hasAttribute('disabled')).toBe(true);
    fireEvent.click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  });

// A browser/WebView may throw while canceling a locked body. It must not
// bypass the 503 Retry-After gate or leak an unhandled promise rejection.
it.each(['throws synchronously', 'rejects asynchronously'] as const)(
  'preserves origin cooldown when rejected OSM response body cancellation %s',
  async (failure) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const cancel = vi.fn().mockImplementation(() => {
      if (failure === 'throws synchronously') throw new TypeError('locked response stream');
      return Promise.reject(new TypeError('stream cancellation rejected'));
    });
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false, status: 503,
      headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
      body: { cancel },
      json,
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(/約 10 分鐘冷卻，到期後可再試/)).toBeTruthy();
    fireEvent.click(retry);
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  },
);

it.each([
  { status: 429, kind: 'delay-seconds', header: '600', minutes: 10 },
  { status: 503, kind: 'HTTP-date', header: null, minutes: 10 },
  { status: 429, kind: 'zero-padded delay-seconds', header: '00000600', minutes: 10 },
  { status: 429, kind: 'more than 64 leading zeroes', header: '0'.repeat(80) + '600', minutes: 10 },
  { status: 503, kind: 'long delay-seconds capped to 24h', header: '1000000', minutes: 1440 },
  { status: 429, kind: 'more than 64 positive digits capped to 24h', header: '9'.repeat(80), minutes: 1440 },
])('does not repeatedly retry a rate-limited OSM source ($status, $kind)', async ({ status, kind, header, minutes }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  // RFC 9110 permits leading zeroes and arbitrarily long digit strings.
  // The client limits a genuine wait to 24h; these are synthetic responses,
  // not observed Overpass headers.
  const retryAfter = kind === 'HTTP-date'
    ? new Date(Date.now() + 10 * 60_000).toUTCString()
    : header;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status,
    headers: { get: (name: string) => name === 'retry-after' ? retryAfter : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(new RegExp(`約 ${minutes} 分鐘冷卻，到期後可再試`))).toBeTruthy();
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
});

it.each([
  { status: 202, contentRange: null },
  { status: 204, contentRange: null },
  { status: 205, contentRange: null },
  { status: 206, contentRange: 'bytes 0-63/4096' },
  { status: 304, contentRange: null },
  { status: 408, contentRange: null },
  { status: 502, contentRange: null },
  { status: 504, contentRange: null },
  { status: 200, contentRange: 'bytes 0-63/4096' },
])('honors Retry-After on rejected incomplete or gateway footprints ($status)', async ({ status, contentRange }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const json = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300, status,
    headers: { get: (name: string) =>
      name === 'retry-after' ? '600' : name === 'content-range' ? contentRange : null },
    json,
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(within(dialog).getByText(/約 10 分鐘冷卻，到期後可再試/)).toBeTruthy();
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A suspended/incorrectly configured phone may disagree with the response
// server's Date header. HTTP-date Retry-After is on the origin's time scale.
// These are synthetic 429/503 responses, not real Overpass observations.
it.each([
  { status: 429, serverOffsetMinutes: -20, retryOffsetMinutes: -10, expectedMinutes: 10 },
  { status: 503, serverOffsetMinutes: 20, retryOffsetMinutes: 30, expectedMinutes: 30 },
  { status: 429, serverOffsetMinutes: null, retryOffsetMinutes: 10, expectedMinutes: 10 },
])('keeps the longer valid HTTP-date cooldown with clock skew ($status, server $serverOffsetMinutes)',
  async ({ status, serverOffsetMinutes, retryOffsetMinutes, expectedMinutes }) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const now = Date.now();
    const serverDate = serverOffsetMinutes === null ? 'invalid Date'
      : new Date(now + serverOffsetMinutes * 60_000).toUTCString();
    const retryDate = new Date(now + retryOffsetMinutes * 60_000).toUTCString();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false, status,
      headers: { get: (name: string) =>
        name === 'retry-after' ? retryDate : name === 'date' ? serverDate : null },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(new RegExp(`約 ${expectedMinutes} 分鐘冷卻，到期後可再試`))).toBeTruthy();
    fireEvent.click(retry);
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  });

// Incomplete success responses (202/204/205/206), unexpected 304, 408,
// 200 with Content-Range, and gateway failures may omit Retry-After.
// A one-minute local backoff avoids
// repeated requests while original POIs and walking directions stay usable.
// These are synthetic proxy responses, not observed Overpass behavior.
it.each([
  { status: 202, retryAfter: null, contentRange: null },
  { status: 204, retryAfter: null, contentRange: null },
  { status: 205, retryAfter: null, contentRange: null },
  { status: 206, retryAfter: null, contentRange: null },
  { status: 207, retryAfter: null, contentRange: null },
  { status: 304, retryAfter: null, contentRange: null },
  { status: 206, retryAfter: null, contentRange: 'bytes 0-63/4096' },
  { status: 200, retryAfter: null, contentRange: 'bytes 0-63/4096' },
  { status: 408, retryAfter: null, contentRange: null },
  { status: 502, retryAfter: null, contentRange: null },
  { status: 503, retryAfter: null, contentRange: null },
  { status: 503, retryAfter: 'invalid HTTP-date', contentRange: null },
  { status: 504, retryAfter: null, contentRange: null },
])('backs off an incomplete or failed OSM response without usable Retry-After ($status, $retryAfter, $contentRange)',
  async ({ status, retryAfter, contentRange }) => {
    const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300, status,
      headers: { get: (name: string) => name === 'retry-after' ? retryAfter :
        name === 'content-range' ? contentRange : null },
      json,
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/)).toBeTruthy();
    fireEvent.click(retry);
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  });

it('quarantines an in-flight OSM response on Safari pagehide even before document.hidden changes', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  let resolveFirst: ((response: {
    ok: boolean; status: number; headers: { get: () => null }; text: () => Promise<string>;
  }) => void) | undefined;
  const fetchMock = vi.fn((_url: string, _init: { signal: AbortSignal }) =>
    new Promise<{
      ok: boolean; status: number; headers: { get: () => null }; text: () => Promise<string>;
    }>((resolve) => { resolveFirst = resolve; }));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const firstSignal = fetchMock.mock.calls[0][1].signal;
  expect(firstSignal.aborted).toBe(false);

  // Safari bfcache can suspend the page without updating document.hidden.
  fireEvent(window, new Event('pagehide'));
  expect(document.hidden).toBe(false);
  expect(firstSignal.aborted).toBe(true);
  expect(within(dialog).getByText(/返回導覽後才會讀取靜宜建築輪廓/).getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  // A proxy may ignore AbortSignal and deliver a seemingly valid snapshot.
  // That late response must not install geometry while the page is suspended.
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049,
    geometry: [
      { lat: 24.22624, lon: 120.58131 }, { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 }, { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ], tags: { building: 'yes' },
  }] });
  expect(buildings).toHaveLength(1);
  const text = vi.fn(async () => JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date().toISOString(), stale: false,
  }));
  await act(async () => {
    resolveFirst?.({ ok: true, status: 200, headers: { get: () => null }, text });
  });
  expect(text).not.toHaveBeenCalled();
  expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // A pageshow while still hidden cannot start an OSM fetch; only the true
  // foreground transition resumes one request, never a duplicate on pageshow.
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  fireEvent(window, new Event('pagehide'));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('quarantines an in-flight OSM response when a mobile tab hides without pagehide', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  let resolveFirst: ((response: {
    ok: boolean; status: number; headers: { get: () => null }; text: () => Promise<string>;
  }) => void) | undefined;
  const fetchMock = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockResolvedValue({ ok: false, status: 503, headers: { get: () => null } });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const firstSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
  expect(firstSignal.aborted).toBe(false);

  // Switching apps can hide a tab without pagehide; its in-flight OSM
  // geometry must be aborted rather than continuing to load in the background.
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  fireEvent(document, new Event('visibilitychange'));
  expect(firstSignal.aborted).toBe(true);
  expect(within(dialog).getByText(/返回導覽後才會讀取靜宜建築輪廓/).getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  // A proxy that ignores AbortSignal must not install its late valid shape.
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 }, { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 }, { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  await act(async () => {
    resolveFirst?.({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings,
        fetchedAt: new Date().toISOString(), stale: false,
      }),
    });
  });
  expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  fireEvent(window, new Event('pageshow')); // No real foreground transition yet.
  expect(fetchMock).toHaveBeenCalledTimes(1);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('does not re-fetch settled OSM errors just because Safari restores a page', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, headers: { get: () => null } });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent(window, new Event('pagehide'));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(false);
});

it('defers an OSM request opened in a hidden mobile tab until one foreground resume', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null },
  });
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  // The shared open() helper expects an initialized WebGL scene, which must
  // deliberately NOT exist while the page is hidden.
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  expect(scene.create).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  // A suspended mobile tab is waiting, not actively downloading OSM data.
  const deferred = within(dialog).getByText(/目前位於背景分頁，返回導覽後才會讀取靜宜建築輪廓/);
  expect(deferred.getAttribute('role')).toBe('status');
  expect(within(dialog).queryByText(/正在讀取靜宜建築輪廓/)).toBeNull();
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  // A spurious pageshow while still hidden must not touch public Overpass.
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).not.toHaveBeenCalled();
  // WebGL and OSM each explain their independent background wait; an
  // unscoped text query would be ambiguous despite correct visible UI.
  expect(deferred.isConnected).toBe(true);
  expect(deferred.getAttribute('role')).toBe('status');
  expect(deferred.textContent).toContain('目前位於背景分頁');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(scene.create).not.toHaveBeenCalled();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('pageshow'));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(within(dialog).queryByText(/目前位於背景分頁/)).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('removes a hidden-tab OSM resume listener when the spatial dialog closes', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
  const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
  expect(scene.create).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(scene.create).not.toHaveBeenCalled();
});

it('allows a single retry when an unlabelled 503 gateway cooldown expires', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null },
  });
  vi.stubGlobal('fetch', fetchMock);
  // The scheduled callback must run after the absolute wall-clock deadline.
  // Invoking a timer early must never bypass a server cooldown.
  let now = Date.parse('2026-12-03T00:00:00Z');
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // The dated-reference subscriber mounts first at 30s. Use the live
    // cooldown armed after the 503 fetch settled, not that earlier timer.
    const referenceTick = timeoutSpy.mock.calls.find(([, delay]) => delay === 30_000)?.[0];
    expect(typeof referenceTick).toBe('function');
    const release = timeoutSpy.mock.calls.filter(([, delay]) =>
      typeof delay === 'number' && delay >= 59_000 && delay <= 60_000).at(-1)?.[0];
    expect(typeof release).toBe('function');
    expect(release).not.toBe(referenceTick);
    now += 59_000;
    await act(async () => { (release as () => void)(); });
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += 1_001;
    await act(async () => { (referenceTick as () => void)(); });
    expect(retry.hasAttribute('disabled')).toBe(true);
    await act(async () => { (release as () => void)(); });
    expect(retry.hasAttribute('disabled')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  } finally {
    timeoutSpy.mockRestore();
    nowSpy.mockRestore();
  }
});

// These are synthetic intermediary 429s, not observations from Overpass.
// 429 may omit Retry-After entirely; invalid/expired values also must not
// invite a rapid manual retry loop. A one-minute client backoff protects the
// API without treating malformed headers as arbitrary 24-hour lockouts.
it.each([
  'Sun, 32 Nov 2026 01:02:03 GMT',
  'Sun, 01 Nov 2026 01:02:03 GMT',
  'not a date',
  '0',
  null,
])('backs off a 429 without a usable Retry-After (%s)', async (retryAfter) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 429,
    headers: { get: (name: string) => name === 'retry-after' ? retryAfter : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  const cooldownNotice = within(dialog).getByText(/約 1 分鐘冷卻，到期後可再試/);
  // A disabled retry control needs a live explanation for screen-reader users.
  expect(cooldownNotice.getAttribute('role')).toBe('status');
  expect(cooldownNotice.id).toBeTruthy();
  expect(retry.getAttribute('aria-describedby')).toBe(cooldownNotice.id);
  fireEvent.click(retry);
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
});

it('preserves a dated stale 3D outline through cooldown, a failed refresh and recovery', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  let rejectRefresh!: (reason: Error) => void;
  const stalledRefresh = new Promise<unknown>((_resolve, reject) => {
    rejectRefresh = reject;
  });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200,
      headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings,
        fetchedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), stale: true,
      }),
    })
    .mockReturnValueOnce(stalledRefresh)
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings,
        fetchedAt: new Date().toISOString(), stale: false,
      }),
    });
  vi.stubGlobal('fetch', fetchMock);
  // The scheduled callback must run after the absolute wall-clock deadline.
  // Invoking a timer early must never bypass a server cooldown.
  let now = Date.now();
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/暫用舊快照/)).toBeTruthy();
    const retry = within(dialog).getByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(/建築外框：暫用 .* 的 OpenStreetMap 舊輪廓（非即時）/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '查看 OpenStreetMap 目前的建築圖徵（另開分頁）' }).getAttribute('href')).toBe(library.sourceUrl);
    expect(within(dialog).getByText(/畫面使用舊輪廓；連結指向目前圖徵，可能已變更/)).toBeTruthy();
    expect(within(dialog).queryByRole('link', { name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）' })).toBeNull();
    const staleCooldownNotice = within(dialog).getByText(/約 10 分鐘冷卻/);
    expect(staleCooldownNotice.getAttribute('role')).toBe('status');
    expect(staleCooldownNotice.id).toBeTruthy();
    expect(retry.getAttribute('aria-describedby')).toBe(staleCooldownNotice.id);
    fireEvent.click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const release = timeoutSpy.mock.calls.find(([, delay]) =>
      typeof delay === 'number' && delay >= 599_000 && delay <= 600_000)?.[0];
    expect(typeof release).toBe('function');
    now += 600_001;
    await act(async () => { (release as () => void)(); });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    // When the cooldown ends, do not reference a notice that has disappeared.
    expect(retry.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    const refreshingNotice = within(dialog).getByText(/正在檢查更新，暫時保留舊輪廓/);
    expect(refreshingNotice.getAttribute('role')).toBe('status');
    expect(refreshingNotice.id).toBeTruthy();
    expect(retry.hasAttribute('disabled')).toBe(true);
    // The disabled stale-snapshot retry must explain its in-flight state,
    // not just an earlier rate-limit cooldown that has already disappeared.
    expect(retry.getAttribute('aria-describedby')).toBe(refreshingNotice.id);

    await act(async () => { rejectRefresh(new Error('offline during refresh')); });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    expect(retry.hasAttribute('aria-describedby')).toBe(false);
    expect(within(dialog).getByText(/更新未成功，仍顯示先前有日期標註的舊輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    fireEvent.click(retry);
    expect(within(dialog).queryByText(/更新未成功，仍顯示先前有日期標註的舊輪廓/)).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: '重新讀取建築輪廓' })).toBeNull());
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).queryByText(/暫用舊快照/)).toBeNull();
    expect(within(dialog).queryByText(/更新未成功，仍顯示先前有日期標註的舊輪廓/)).toBeNull();
    expect(within(dialog).queryByText(/建築外框：暫用 .* 的 OpenStreetMap 舊輪廓/)).toBeNull();
    expect(within(dialog).getByRole('link', { name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）' }).getAttribute('href')).toBe(library.sourceUrl);
  } finally {
    timeoutSpy.mockRestore();
    nowSpy.mockRestore();
  }
});

it('keeps the existing WebGL scene when an OSM refresh only updates the fetch date', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings,
        fetchedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), stale: true,
      }),
    })
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap',
        // Real JSON requests decode new objects, not the same in-memory array.
        buildings: JSON.parse(JSON.stringify(buildings)),
        fetchedAt: new Date().toISOString(), stale: false,
      }),
    });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toHaveLength(1));
  const createdScenes = scene.create.mock.calls.length;
  const disposedScenes = scene.dispose.mock.calls.length;
  fireEvent.click(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(within(dialog).queryByText(/暫用舊快照/)).toBeNull());
  expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
  // Data date is new, but geometry and source details did not change.
  expect(scene.create).toHaveBeenCalledTimes(createdScenes);
  expect(scene.dispose).toHaveBeenCalledTimes(disposedScenes);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('releases a server cooldown after a suspended mobile tab resumes, without auto retrying', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503,
    headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  // The real timeout remains pending: simulate a browser returning from the
  // background with a wall clock later than the server's 10-minute deadline.
  let clock = Date.now();
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    clock += 70_000;
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(within(dialog).getByText(/約 9 分鐘冷卻/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock += 531_000;
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    expect(within(dialog).queryByText(/分鐘冷卻/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  } finally {
    clockSpy.mockRestore();
  }
});

it('keeps an OSM cooldown locked if a mobile clock moves backwards before its timer fires', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503,
    headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  let clock = Date.now();
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const cooldownTimer = timerSpy.mock.calls.find(([, delay]) => delay === 600_000);
    expect(cooldownTimer).toBeTruthy();

    // The timeout was scheduled before an NTP/time-zone clock correction.
    // A browser timer firing must not bypass the server's absolute cooldown.
    clock -= 2 * 60_000;
    act(() => { (cooldownTimer![0] as () => void)(); });
    expect(retry.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText(/約 12 分鐘冷卻/)).toBeTruthy();
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

    clock += 12 * 60_000 + 1;
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it('rearms a cooldown timeout after a small clock rollback without a minute-label change', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503,
    headers: { get: (name: string) => name === 'retry-after' ? '605' : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  let clock = Date.now();
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
    expect(within(dialog).getByText(/約 11 分鐘冷卻/)).toBeTruthy();
    const original = timerSpy.mock.calls.find(([, delay]) => delay === 605_000);
    expect(original).toBeTruthy();

    // The first timeout runs after NTP moves the wall clock back 20 seconds.
    // Both 605s and 625s round to 11 minutes. No React status change can
    // incidentally restart the timer: the callback itself must rearm it.
    clock -= 20_000;
    act(() => { (original![0] as () => void)(); });
    expect(within(dialog).getByText(/約 11 分鐘冷卻/)).toBeTruthy();
    expect(retry.hasAttribute('disabled')).toBe(true);
    const rearmed = timerSpy.mock.calls.filter(([, delay]) => delay === 625_000).at(-1);
    expect(rearmed).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Expiry should unlock on the rearmed callback without a visibility
    // event or the browser's potentially throttled 60-second interval.
    clock += 625_001;
    act(() => { (rearmed![0] as () => void)(); });
    await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it('retries Providence building data after a temporary outage without closing the tour', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const outline = [
    { lat: 24.22624, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58131 },
  ];
  const buildings = parseProvidenceOsmFootprints({
    elements: [{ type: 'way', id: 255784049, geometry: outline, tags: { building: 'yes' } }],
  });
  // A generic 500 without a rate-limit hint remains manually retryable.
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: false, status: 500 })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
    }) });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();

  fireEvent.click(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }));
  await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(scene.create.mock.calls[1][2].footprints).toEqual(buildings);
  expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(within(dialog).queryByRole('button', { name: '重新讀取建築輪廓' })).toBeNull();
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('does not retain an expired OSM volume when a paused clock timer misses the hard deadline', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const day = 24 * 60 * 60 * 1000;
  let clock = Date.now();
  const fetchedAt = new Date(clock - 2 * day).toISOString();
  let rejectRefresh!: (error: Error) => void;
  const pendingRefresh = new Promise<unknown>((_resolve, reject) => { rejectRefresh = reject; });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: true }),
    })
    .mockReturnValueOnce(pendingRefresh);
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText(/正在檢查更新/)).toBeTruthy();

    // Mobile browser timers can be suspended for days: the seven-day hard
    // limit must also be checked when a pending request settles. Do not
    // require visibilitychange, pageshow or the deadline timer to have fired.
    clock += 6 * day;
    await act(async () => { rejectRefresh(new Error('offline after seven-day deadline')); });
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    expect(within(dialog).queryByText(/更新未成功，仍顯示先前/)).toBeNull();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    clockSpy.mockRestore();
  }
});

it('retains a newly stale outline throughout its first 24-hour refresh and an offline failure', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const day = 24 * 60 * 60 * 1000;
  let clock = Date.now();
  const fetchedAt = new Date(clock - day + 60_000).toISOString();
  let rejectRefresh!: (reason: Error) => void;
  const pendingRefresh = new Promise<unknown>((_resolve, reject) => { rejectRefresh = reject; });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: false }),
    })
    .mockReturnValueOnce(pendingRefresh);
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    const previousSceneCount = scene.create.mock.calls.length;

    // The map was fresh when fetched, but becomes stale while the modal
    // stays mounted. The first automatic revalidation is not a new map load:
    // do not blank still-retainable geometry or reconstruct WebGL.
    clock += 2 * 60_000;
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText(/暫用舊快照/)).toBeTruthy();
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/正在檢查更新，暫時保留舊輪廓/)).toBeTruthy();
    expect(scene.create).toHaveBeenCalledTimes(previousSceneCount);

    await act(async () => { rejectRefresh(new TypeError('Failed to fetch')); });
    expect(within(dialog).getByText(/更新未成功，仍顯示先前有日期標註的舊輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(`資料讀取：${fetchedAt.slice(0, 10)}（暫用舊快照）`)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(scene.create).toHaveBeenCalledTimes(previousSceneCount);
  } finally {
    clockSpy.mockRestore();
  }
});

it.each(['automatic', 'manual'] as const)(
  'evicts an expired snapshot on tab resume, then installs fresh geometry after %s startup', async (startup) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const day = 24 * 60 * 60 * 1000;
  let clock = Date.now();
  const fetchedAt = new Date(clock - day + 60_000).toISOString();
  let resolveRefresh!: (value: unknown) => void;
  const pendingRefresh = new Promise((resolve) => { resolveRefresh = resolve; });
  const fetchMock = vi.fn().mockResolvedValueOnce({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: false }),
  }).mockReturnValueOnce(pendingRefresh);
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  let manualOptIn = false;
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    if (startup === 'manual') {
      vi.stubGlobal('IntersectionObserver', class {
        observe(target: Element) {
          if (!scene.create.mock.calls.length && !target.getBoundingClientRect().width) {
            vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() =>
              new DOMRect(0, manualOptIn ? 40 : window.innerHeight + 10, 320, 180));
          }
        }
        disconnect() {}
      });
    }
    fireEvent.click(screen.getByRole('button', { name: '空間導覽' }));
    const dialog = screen.getByRole('dialog', { name: '校園空間導覽' });
    if (startup === 'manual') {
      manualOptIn = true;
      fireEvent.click(within(dialog).getByRole('button', { name: '手動開啟立體畫面' }));
    }
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).queryByText(/暫用舊快照/)).toBeNull();

    // Crossing the freshness boundary on tab resume must mark the saved
    // geometry stale AND start exactly one bounded revalidation, rather than
    // leaving the map stale until the user finds the manual retry action.
    clock += 2 * 60_000;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    fireEvent(document, new Event('visibilitychange'));
    // Do not spend public OSM quota refreshing an unseen, still-retainable map.
    // The visible resume must do exactly one revalidation instead.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    // Hidden soft expiry has already advanced the timer to seven-day hard
    // expiry. Visibility and pageshow must still revalidate exactly once.
    fireEvent(window, new Event('pageshow'));
    expect(await within(dialog).findByText(/暫用舊快照/)).toBeTruthy();
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText(/正在檢查更新，暫時保留舊輪廓/)).toBeTruthy();
    // A second resume event while the refresh is pending must not issue an
    // extra request or recreate WebGL geometry.
    const sceneCountWhileStale = scene.create.mock.calls.length;
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(scene.create).toHaveBeenCalledTimes(sceneCountWhileStale);

    // A suspended device can pass the seven-day deadline before timers fire.
    clock += 6 * day;
    fireEvent(window, new Event('pageshow'));
    // Expired geometry is not rendered while a replacement request is pending.
    expect(await within(dialog).findByText(/正在讀取靜宜建築輪廓/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    expect(within(dialog).queryByText(new RegExp(`資料讀取：${fetchedAt.slice(0, 10)}`))).toBeNull();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    const previousSceneCount = scene.create.mock.calls.length;
    fireEvent(document, new Event('visibilitychange'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const updatedBuildings = buildings.map((building) => ({ ...building, heightMeters: building.heightMeters + 1, heightBasis: 'osm-tag' as const }));
    await act(async () => resolveRefresh({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings: updatedBuildings,
        fetchedAt: new Date(clock).toISOString(), stale: false,
      }),
    }));
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(updatedBuildings));
    expect(scene.create).toHaveBeenCalledTimes(previousSceneCount + 1);
    expect(within(dialog).queryByText(/暫用舊快照/)).toBeNull();
    expect(within(dialog).getByText(`資料讀取：${new Date(clock).toISOString().slice(0, 10)}`)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    clockSpy.mockRestore();
  }
});

it('bounds the first hard-expiry timer for an already-stale OSM snapshot', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  // A valid two-day-old snapshot has five days until hard expiry.
  // Recheck its absolute deadline in daily steps instead of waiting five days.
  const fetchedAt = new Date(now - 2 * day).toISOString();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: true }),
  });
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/暫用舊快照/)).toBeTruthy();
    expect(timerSpy.mock.calls.some(([, delay]) => delay === day)).toBe(true);
    expect(timerSpy.mock.calls.some(([, delay]) =>
      typeof delay === 'number' && delay > day)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it('keeps the hard-expiry eviction armed after a hidden soft-deadline timer', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const day = 24 * 60 * 60 * 1000;
  // Keep the dated-reference window open so its 30s tick is also armed.
  let clock = Date.parse('2026-12-03T00:00:00Z');
  const fetchedAt = new Date(clock - day + 60_000).toISOString();
  const fetchMock = vi.fn().mockResolvedValueOnce({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: false }),
  }).mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // Simulate the real timeout callback while the browser is backgrounded.
    // No visibilitychange event should be needed to enforce hard retention.
    // The dated-reference subscriber arms 30s; the live soft-deadline is 60s
    // and is scheduled after the public snapshot fetch completed.
    const referenceTick = timerSpy.mock.calls.find(([, delay]) => delay === 30_000);
    const softTimer = timerSpy.mock.calls.filter(([, delay]) => delay === 60_000).at(-1);
    expect(referenceTick).toBeTruthy();
    expect(softTimer).toBeTruthy();
    expect(softTimer![0]).not.toBe(referenceTick![0]);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    const originalClock = clock;
    // An extreme wall-clock correction must not schedule a timeout larger
    // than a day (which could overflow the browser's 32-bit timer).
    clock -= 30 * day;
    act(() => { (softTimer![0] as () => void)(); });
    expect(within(dialog).queryByText(/暫用舊快照/)).toBeNull();
    const boundedTimer = timerSpy.mock.calls.filter(([, delay]) => delay === day).at(-1);
    expect(boundedTimer).toBeTruthy();
    // The next timer may also fire early after the clock is corrected again.
    clock = originalClock - 120_000;
    act(() => { (boundedTimer![0] as () => void)(); });
    const rearmedSoft = timerSpy.mock.calls.find(([, delay]) => delay === 180_000);
    expect(rearmedSoft).toBeTruthy();
    clock = originalClock + 90_000;
    act(() => { (rearmedSoft![0] as () => void)(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText(/暫用舊快照/)).toBeTruthy();

    // The soft timeout must schedule a *new* seven-day expiry timeout.
    const deadline = Date.parse(fetchedAt) + 7 * day;
    // The initial hard-expiry timer must be bounded too; its callback will
    // re-arm as the seven-day absolute deadline approaches.
    const hardTimer = timerSpy.mock.calls.filter(([, delay]) => delay === day).at(-1);
    expect(hardTimer).toBeTruthy();
    // An early hard-expiry callback (after time sync) must re-arm eviction,
    // rather than leaving old source geometry visible past seven days.
    clock = deadline - 120_000;
    act(() => { (hardTimer![0] as () => void)(); });
    expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const rearmedHard = timerSpy.mock.calls.filter(([, delay]) => delay === 120_000).at(-1);
    expect(rearmedHard).toBeTruthy();
    const sceneCountBeforeExpiry = scene.create.mock.calls.length;
    clock = deadline + 1_000;
    act(() => { (rearmedHard![0] as () => void)(); });
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    // Hard expiry clears the old geometry, but the hidden-tab WebGL fix
    // must not recreate a graphics context until the tab is visible again.
    expect(scene.create).toHaveBeenCalledTimes(sceneCountBeforeExpiry);
    expect(scene.dispose).toHaveBeenCalled();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    // Expiry must not wake the public OSM origin while in the background.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    // On resume, WebGL must finally receive the now-empty geometry, not
    // resurrect the expired building that was visible before backgrounding.
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(scene.create).toHaveBeenCalledTimes(sceneCountBeforeExpiry + 1);
    expect(within(dialog).getByText(/正在讀取靜宜建築輪廓/)).toBeTruthy();
    // pageshow can follow visibilitychange on mobile; only one request is valid.
    fireEvent(window, new Event('pageshow'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it.each(['visibilitychange', 'timer'])('drops geometry at the earlier OSM replication deadline via %s when the response is expired', async (trigger) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  const day = 24 * 60 * 60 * 1000;
  let clock = Date.now();
  // Valid metadata: HTTP fetch is less than 48 hours after Overpass sync.
  const fetchedAt = new Date(clock - 5 * day + 60_000).toISOString();
  const osmBaseAt = new Date(Math.floor((clock - 7 * day + 120_000) / 1000) * 1000)
    .toISOString().replace('.000Z', 'Z');
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({ schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, osmBaseAt, stale: true }),
  });
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    clock += 3 * 60_000;
    if (trigger === 'timer') {
      const expiryTimer = timerSpy.mock.calls.find(([, delay]) =>
        typeof delay === 'number' && delay > 119_000 && delay <= 120_000);
      expect(expiryTimer).toBeTruthy();
      act(() => { (expiryTimer![0] as () => void)(); });
    } else {
      fireEvent(document, new Event('visibilitychange'));
    }
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
    expect(within(dialog).queryByText(new RegExp(`資料讀取：${fetchedAt.slice(0, 10)}`))).toBeNull();
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it.each(['failure', 'timeout'])('does not resurrect a seven-day-old outline after refresh %s', async (outcome) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  const day = 24 * 60 * 60 * 1000;
  let clock = Date.now();
  let rejectRefresh!: (reason: Error) => void;
  const pendingRefresh = new Promise<unknown>((_resolve, reject) => { rejectRefresh = reject; });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true, status: 200, headers: { get: () => null },
      text: async () => JSON.stringify({
        schoolId: 'pu', source: 'OpenStreetMap', buildings,
        fetchedAt: new Date(clock - 7 * day + 60_000).toISOString(), stale: true,
      }),
    })
    .mockReturnValueOnce(pendingRefresh);
  vi.stubGlobal('fetch', fetchMock);
  const clockSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const timerSpy = vi.spyOn(window, 'setTimeout');
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText(/正在檢查更新/)).toBeTruthy();

    clock += 2 * 60_000;
    fireEvent(window, new Event('pageshow'));
    // React removes the expired volume immediately, but SpatialCanvas creates
    // its replacement Three.js scene after an asynchronous dynamic import.
    // Await that new scene rather than inspecting the disposed previous scene.
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    if (outcome === 'timeout') {
      const requestTimer = timerSpy.mock.calls.filter(([, delay]) => delay === 15_000).at(-1);
      expect(requestTimer).toBeTruthy();
      act(() => { (requestTimer![0] as () => void)(); });
    }
    await act(async () => { rejectRefresh(new Error('offline after snapshot expiry')); });
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(within(dialog).queryByText(/更新未成功，仍顯示先前/)).toBeNull();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  } finally {
    timerSpy.mockRestore();
    clockSpy.mockRestore();
  }
});

it('rejects an expired OSM API snapshot while keeping the known place and walking directions', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const outline = [
    { lat: 24.22624, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58143 },
    { lat: 24.22634, lon: 120.58131 },
    { lat: 24.22624, lon: 120.58131 },
  ];
  const buildings = parseProvidenceOsmFootprints({
    elements: [{ type: 'way', id: 255784049, geometry: outline, tags: { building: 'yes' } }],
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
      stale: false,
    }),
  }));
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(scene.create).toHaveBeenCalledTimes(1);
  expect(scene.create.mock.calls[0][2].footprints).toEqual([]);
  expect(within(dialog).getByRole('heading', { name: '蓋夏圖書館' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});


it.each([
  { school: 'pu', audited: true, visible: true },
  { school: 'pu', audited: false, visible: true },
  { school: 'nthu', audited: true, visible: false },
  { school: 'nthu', audited: false, visible: false },
])('scopes the official accessibility guide to Providence ($school / $audited)', async ({ school, audited, visible }) => {
  const place = audited ? PROVIDENCE_CAMPUS_PLACES.find((candidate) => candidate.id === 'pu-zhugu')! : places[0];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school={school} locations={[place]} selected={place} onSelect={vi.fn()} />);
  const dialog = await open();
  const guide = within(dialog).queryByRole('link', { name: '校方無障礙設施位置資料（PDF）（另開分頁）' });
  expect(Boolean(guide)).toBe(visible);
  if (visible) {
    expect(guide?.getAttribute('href')).toBe('https://osachc.pu.edu.tw/var/file/67/1067/img/766567062.pdf');
    expect(guide?.getAttribute('target')).toBe('_blank');
    expect(guide?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(dialog).getByText(/不代表目前地點的入口或無障礙路線已核實/)).toBeTruthy();
  }
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each([
  { school: 'pu', mismatch: 'none', visible: true },
  { school: 'other-school', mismatch: 'none', visible: false },
  { school: 'pu', mismatch: 'name', visible: false },
  { school: 'pu', mismatch: 'coordinates', visible: false },
])('scopes official library floors to verified Providence identity ($school / $mismatch)', async ({ school, mismatch, visible }) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const selected: MapLocation = mismatch === 'name' ? { ...library, name: '蓋夏圖書館（位置待查）' }
    : mismatch === 'coordinates' ? { ...library, lat: library.lat + 0.004 } : library;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school={school} locations={[selected]} selected={selected} onSelect={vi.fn()} />);
  const dialog = within(await open());
  for (const label of [
    '蓋夏圖書館 · 校方樓層參考',
    '地下 2 樓：自習室；地下 1、2 樓：期刊室。',
    '1 樓：借還書服務、自助借書機。',
    '2 樓：數位學習中心、音樂欣賞室。',
    '3、4、6、8 樓：討論室；10 樓：蓋夏廳。',
  ]) expect(Boolean(dialog.queryByText(label))).toBe(visible);
  const guide = dialog.queryByRole('link', { name: '查看圖書館完整樓層導覽（另開分頁）' });
  const hours = dialog.queryByRole('link', { name: '查看各樓層開放時間（另開分頁）' });
  expect(Boolean(guide)).toBe(visible);
  expect(Boolean(hours)).toBe(visible);
  if (visible) {
    expect(hours?.getAttribute('href')).toBe('https://library.pu.edu.tw/p/426-1054-32.php?Lang=zh-tw');
    expect(hours?.getAttribute('target')).toBe('_blank');
    expect(hours?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(guide?.getAttribute('href')).toBe('https://library.pu.edu.tw/p/426-1054-34.php?Lang=zh-tw');
    expect(guide?.getAttribute('target')).toBe('_blank');
    expect(guide?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dialog.getByText(/依圖書館公開樓層總覽整理/).textContent).toContain('未查證室內座標、入口或通行路線');
  }
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('uses current official Providence Hall floor unit names without inventing classroom coordinates', async () => {
  const zhugu = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  // Official floor labels must remain usable when live Overpass data fails:
  // they are not inferred from 3D building heights or fabricated floor plans.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school="pu" locations={[zhugu]} selected={zhugu} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(within(dialog).getByRole('heading', { name: '主顧樓' })).toBeTruthy();
  // Every floor must stay individually scannable on narrow screens, even if
  // Overpass is unavailable. These are official *unit locations*, not rooms.
  expect(within(dialog).getByText('4 樓：資訊管理學系、人工智慧應用學系。')).toBeTruthy();
  expect(within(dialog).getByText('5 樓：資訊工程學系。')).toBeTruthy();
  expect(within(dialog).getByText('6 樓：資訊學院、台灣文學系、管理碩士在職專班（EMBA）。')).toBeTruthy();
  expect(within(dialog).getByText('7 樓：會計室、校友聯絡暨就業輔導室、國際暨兩岸事務處。')).toBeTruthy();
  expect(within(dialog).getByText('8 樓：校長室、副校長室、秘書室、研發處、人事室。')).toBeTruthy();
  const officialUnits = within(dialog).getByRole('link', { name: '查看校史資料室主顧樓單位清單（另開分頁）' });
  expect(officialUnits.getAttribute('href')).toBe('https://c067.pu.edu.tw/p/412-1121-4218.php');
  expect(officialUnits.getAttribute('target')).toBe('_blank');
  expect(officialUnits.getAttribute('rel')).toBe('noopener noreferrer');
  expect(within(dialog).queryByText(/資訊傳播工程學系/)).toBeNull();
  expect(within(dialog).getByText(/依校方校史資料室公開的主顧樓樓層單位資訊/).textContent)
    .toContain('這不是教室座標');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

// A colliding Firestore POI ID is not proof that the selected map marker is
// the audited campus building. Do not label a different position as the
// university's official floor units, even when the OSM service is unavailable.
it.each([
  { mismatch: 'displaced coordinates', displaced: true },
  { mismatch: 'different name', displaced: false },
])('does not attach official Zhugu floor units to a $mismatch POI', async ({ displaced }) => {
  const zhugu = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const unverified: MapLocation = displaced
    ? { ...zhugu, lat: zhugu.lat + 0.004 }
    : { ...zhugu, name: '主顧樓（位置待查）' };
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[unverified]} selected={unverified} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(within(dialog).getByRole('heading', { name: unverified.name })).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/目前篩選的地點沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(within(dialog).queryByText('主顧樓 · 校方公開樓層資訊')).toBeNull();
  expect(within(dialog).queryByText(/4 樓：資訊管理學系/)).toBeNull();
  expect(within(dialog).queryByRole('link', { name: '查看校史資料室主顧樓單位清單（另開分頁）' })).toBeNull();
  const notice = within(dialog).getByText(/尚未與校園已核對資料對上.*暫不顯示校方樓層單位/);
  expect(notice.getAttribute('role')).toBe('status');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(within(dialog).queryByRole('link', { name: '查看地點資料來源（另開分頁）' })).toBeNull();
});

it.each([
  { school: 'pu', mismatch: 'none', visible: true },
  { school: 'other-school', mismatch: 'none', visible: false },
  { school: 'pu', mismatch: 'name', visible: false },
  { school: 'pu', mismatch: 'coordinates', visible: false },
])('scopes official Boduo room references to verified Providence identity ($school / $mismatch)', async ({ school, mismatch, visible }) => {
  const boduo = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-boduo')!;
  const selected: MapLocation = mismatch === 'name' ? { ...boduo, name: '伯鐸樓（位置待查）' }
    : mismatch === 'coordinates' ? { ...boduo, lat: boduo.lat + 0.004 } : boduo;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school={school} locations={[selected]} selected={selected} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(Boolean(dialog.queryByText('伯鐸樓 · 校方公開門牌參考'))).toBe(visible);
  const foreign = dialog.queryByRole('link', { name: '查看外語學院辦公室位置（另開分頁）' });
  const chinese = dialog.queryByRole('link', { name: '查看中文系公布的教室位置（另開分頁）' });
  expect(Boolean(foreign)).toBe(visible);
  expect(Boolean(chinese)).toBe(visible);
  for (const label of [
    '205 室：外語學院辦公室。',
    '1 樓：127 辦公室、121 階梯教室、122 書法教室、132 多功能教室。',
    '2 樓：227 多功能專業教室。',
    '3 樓：331 錄音教室。',
    '4 樓：433 研究生教室與研討室。',
  ]) expect(Boolean(dialog.queryByText(label))).toBe(visible);
  if (visible) {
    expect(foreign?.getAttribute('href')).toBe('https://foreign.pu.edu.tw/p/412-1016-1153.php');
    expect(chinese?.getAttribute('href')).toBe('https://c088.pu.edu.tw/p/412-1158-699.php');
    expect(foreign?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(chinese?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dialog.getByText(/未查證室內座標、入口、開放時段或通行路線/)).toBeTruthy();
  }
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each([
  { school: 'pu', mismatch: 'none', visible: true },
  { school: 'other-school', mismatch: 'none', visible: false },
  { school: 'pu', mismatch: 'name', visible: false },
  { school: 'pu', mismatch: 'coordinates', visible: false },
])('scopes official Gelun room references to verified Providence identity ($school / $mismatch)', async ({ school, mismatch, visible }) => {
  const gelun = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
  const selected: MapLocation = mismatch === 'name' ? { ...gelun, name: '格倫樓（位置待查）' }
    : mismatch === 'coordinates' ? { ...gelun, lat: gelun.lat + 0.004 } : gelun;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school={school} locations={[selected]} selected={selected} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(Boolean(dialog.queryByText('格倫樓 · 校方公開門牌參考'))).toBe(visible);
  expect(Boolean(dialog.queryByText('1 樓 102 室：食品營養學系。'))).toBe(visible);
  expect(Boolean(dialog.queryByText('603 室：觀光事業學系辦公室。'))).toBe(visible);
  const food = dialog.queryByRole('link', { name: '查看食品營養學系公布地址（另開分頁）' });
  const tourism = dialog.queryByRole('link', { name: '查看觀光事業學系公布地址（另開分頁）' });
  expect(Boolean(food)).toBe(visible);
  expect(Boolean(tourism)).toBe(visible);
  if (visible) {
    expect(food?.getAttribute('href')).toBe('https://fn.pu.edu.tw/');
    expect(tourism?.getAttribute('href')).toBe('https://tourism.pu.edu.tw/');
    expect(food?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(tourism?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dialog.getByText(/603 室樓層未核實/)).toBeTruthy();
  }
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each([
  { school: 'pu', mismatch: 'none', visible: true },
  { school: 'other-school', mismatch: 'none', visible: false },
  { school: 'pu', mismatch: 'name', visible: false },
  { school: 'pu', mismatch: 'coordinates', visible: false },
])('scopes official Renyuan room references to verified Providence identity ($school / $mismatch)', async ({ school, mismatch, visible }) => {
  const renyuan = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  const selected: MapLocation = mismatch === 'name' ? { ...renyuan, name: '任垣樓（位置待查）' }
    : mismatch === 'coordinates' ? { ...renyuan, lat: renyuan.lat + 0.004 } : renyuan;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  }));
  render(<CampusSpatialExplorer school={school} locations={[selected]} selected={selected} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(Boolean(dialog.queryByText('任垣樓 · 校方公開門牌參考'))).toBe(visible);
  for (const label of ['208 室：推廣教育處。', '218 室：社會科學院。', '546 室：社會工作與兒童少年福利學系。']) {
    expect(Boolean(dialog.queryByText(label))).toBe(visible);
  }
  for (const [name, href] of [
    ['查看推廣教育處公布地址（另開分頁）', 'https://dpcd.pu.edu.tw/p/412-1047-2298.php'],
    ['查看社會科學院公布地址（另開分頁）', 'https://huso.pu.edu.tw/app/index.php'],
    ['查看社工系公布地址（另開分頁）', 'https://swcw.pu.edu.tw/index.php'],
  ]) {
    const link = dialog.queryByRole('link', { name });
    expect(Boolean(link)).toBe(visible);
    if (visible) {
      expect(link?.getAttribute('href')).toBe(href);
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    }
  }
  if (visible) expect(dialog.getByText(/樓層未核實，請以最新公告為準/)).toBeTruthy();
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('withdraws filtered-out Providence volumes and counts only buildings in the current map', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const zhugu = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes', height: '100 m' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date().toISOString(), stale: false,
  }) });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const view = render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={onSelect} />);
  const dialog = await open();
  await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings));
  expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(within(dialog).getByText(/外框涵蓋：1 \/ 1 筆目前範圍內/)).toBeTruthy();
  expect(within(dialog).getByText('高度來源：OSM 標註 1 棟；示意高度 0 棟。')).toBeTruthy();
  expect(within(dialog).queryByText(/待核對地點：/)).toBeNull();
  // A sourced numerical height must be distinguishable from a 12m illustrative volume.
  expect(within(dialog).getByText(/高度：100 公尺.*OSM 使用者標註.*非校方實測/)).toBeTruthy();
  expect(within(dialog).queryByText(/高度：12 公尺示意/)).toBeNull();
  const beforeFilter = scene.create.mock.calls.length;

  // Offer the exact, audited way rather than only a generic OSM copyright
  // link. A field visitor can inspect the original outline without confusing
  // it with a validated entrance, room, or campus route.
  const sourceLink = within(dialog).getByRole('link', {
    name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）',
  });
  expect(sourceLink.getAttribute('href')).toBe('https://www.openstreetmap.org/way/255784049');
  expect(sourceLink.getAttribute('href')).toBe(buildings[0].sourceUrl);
  expect(sourceLink.getAttribute('target')).toBe('_blank');
  expect(sourceLink.getAttribute('rel')).toBe('noopener noreferrer');

  // A same-school map filter does not unmount the spatial dialog or refetch
  // Overpass. The previous library way is no longer part of this view.
  view.rerender(<CampusSpatialExplorer school="pu" locations={[zhugu]} selected={zhugu} onSelect={onSelect} />);
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: zhugu.id } });
  await waitFor(() => expect(scene.create.mock.calls.length).toBeGreaterThan(beforeFilter));
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByText(/0 棟公開建築輪廓/)).toBeTruthy();
  expect(within(dialog).getByText(/外框涵蓋：0 \/ 1 筆目前範圍內/)).toBeTruthy();
  expect(within(dialog).getByText(/待核對地點：主顧樓。/)).toBeTruthy();
  expect(within(dialog).queryByText(/高度來源：OSM 標註/)).toBeNull();
  expect(within(dialog).getByText(/此地點沒有可用的已核對 OSM 建築外框.*不代表已驗證入口/)).toBeTruthy();
  expect(within(dialog).queryByText(/高度：100 公尺/)).toBeNull();
  // A source from a filtered-out POI must never appear under a different
  // building's details, even while the old network snapshot remains cached.
  expect(within(dialog).queryByRole('link', {
    name: '查看此棟建築的 OpenStreetMap 原始輪廓（另開分頁）',
  })).toBeNull();
  expect(within(dialog).getByRole('heading', { name: zhugu.name })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});


// The filtered spatial overlay cannot display a sourced 3D volume if its
// entire view is transit stops. Do not spend OSM/Overpass bandwidth on it.
it('skips public footprint fetch for a bus-stop-only Providence tour, then loads when a building enters the view', async () => {
  const stop = PROVIDENCE_BUS_STOPS.find((place) => place.id === 'pu-bus-main-a')!;
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503, headers: { get: () => null }, body: null,
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const view = render(<CampusSpatialExplorer school="pu" locations={[stop]} selected={stop} onSelect={onSelect} />);
  const dialog = await open();
  expect(within(dialog).getByText(/目前篩選的地點沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(within(dialog).queryByRole('button', { name: '重新讀取建築輪廓' })).toBeNull();
  expect(within(dialog).getByRole('heading', { name: stop.name })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '© OpenStreetMap 貢獻者（另開分頁）' })).toBeTruthy();

  // The same open dialog receives a new map filter. Only now is requesting
  // building outlines useful; a 503 still retains the normal marker fallback.
  view.rerender(<CampusSpatialExplorer school="pu" locations={[stop, library]} selected={library} onSelect={onSelect} />);
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: library.id } });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  expect(within(dialog).queryByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeNull();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('preserves an active OSM cooldown across map filter changes in the same dialog', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const stop = PROVIDENCE_BUS_STOPS.find((place) => place.id === 'pu-bus-main-a')!;
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false, status: 503,
    headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const view = render(<CampusSpatialExplorer school="pu" locations={[library, stop]} selected={library} onSelect={onSelect} />);
  const dialog = await open();
  const retry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  await waitFor(() => expect(retry.hasAttribute('disabled')).toBe(true));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  view.rerender(<CampusSpatialExplorer school="pu" locations={[stop]} selected={stop} onSelect={onSelect} />);
  expect(within(dialog).getByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  view.rerender(<CampusSpatialExplorer school="pu" locations={[library, stop]} selected={library} onSelect={onSelect} />);
  fireEvent.change(within(dialog).getByRole('combobox', { name: '想去哪裡' }), { target: { value: library.id } });
  const restoredRetry = await within(dialog).findByRole('button', { name: '重新讀取建築輪廓' });
  expect(restoredRetry.hasAttribute('disabled')).toBe(true);
  expect(within(dialog).getByText(/約 10 分鐘冷卻，到期後可再試/)).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  fireEvent(window, new Event('pageshow'));
  fireEvent.click(restoredRetry);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('restores a retainable stale outline after a transit filter during cooldown, but never after hard expiry', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const stop = PROVIDENCE_BUS_STOPS.find((place) => place.id === 'pu-bus-main-a')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const start = Date.now();
  const fetchedAt = new Date(start - 7 * 24 * 60 * 60_000 + 5 * 60_000).toISOString();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: { get: (name: string) => name === 'retry-after' ? '600' : null },
    text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings, fetchedAt, stale: true,
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    const onSelect = vi.fn();
    const view = render(<CampusSpatialExplorer school="pu" locations={[library, stop]} selected={library} onSelect={onSelect} />);
    const dialog = await open();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    const toTransit = () => view.rerender(<CampusSpatialExplorer school="pu" locations={[stop]} selected={stop} onSelect={onSelect} />);
    const toBuildings = () => view.rerender(<CampusSpatialExplorer school="pu" locations={[library, stop]} selected={library} onSelect={onSelect} />);
    toTransit();
    expect(within(dialog).getByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    toBuildings();
    expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
    expect(within(dialog).getByText(/暫用舊快照/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    toTransit();
    clock.mockReturnValue(start + 5 * 60_000 + 1);
    toBuildings();
    expect(await within(dialog).findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
    expect(within(dialog).queryByText(/1 棟公開建築輪廓/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }).hasAttribute('disabled')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('aborts an in-flight OSM download when a Providence filter changes to transit stops only', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const stop = PROVIDENCE_BUS_STOPS.find((place) => place.id === 'pu-bus-main-a')!;
  let requestSignal: AbortSignal | undefined;
  const fetchMock = vi.fn((_url: string, options: { signal: AbortSignal }) => {
    requestSignal = options.signal;
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  const view = render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={onSelect} />);
  const dialog = await open();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(requestSignal?.aborted).toBe(false);

  // A mobile map filter may be changed before the public API replies. The
  // no-candidate path must cancel that request and never show old geometry.
  view.rerender(<CampusSpatialExplorer school="pu" locations={[stop]} selected={stop} onSelect={onSelect} />);
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: stop.id } });
  await waitFor(() => expect(requestSignal?.aborted).toBe(true));
  expect(within(dialog).getByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  fireEvent(window, new Event('pageshow'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('keeps relation-only Providence POIs navigable without requesting unsupported way-only outlines', async () => {
  const relationPlace = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-xijia')!;
  // Relations have an audited map source but are not rendered by the current
  // way-only footprint parser. Never pay for an unusable Overpass download.
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[relationPlace]}
    selected={relationPlace} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/沒有已核對的 OSM 建築輪廓候選來源/)).toBeTruthy();
  expect(within(dialog).getByRole('heading', { name: relationPlace.name })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '查看地點資料來源（另開分頁）' }).getAttribute('href'))
    .toBe('https://www.openstreetmap.org/relation/9246899');
});

it('discloses missing audited way outlines without treating a partial OSM reply as complete coverage', async () => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const zhugu = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  // Synthetic partial source: one of two audited ways has a displayable outline.
  // The absent way is not proof that its physical building or entrance vanished.
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  expect(buildings).toHaveLength(1);
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify({
      schoolId: 'pu', source: 'OpenStreetMap', buildings,
      fetchedAt: new Date().toISOString(), stale: false,
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library, zhugu]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  expect(within(dialog).getByText(/另有 1 筆清單中的 OSM 建築 way 未取得可顯示的有效外框/))
    .toBeTruthy();
  expect(within(dialog).getByText(/外框涵蓋：1 \/ 2 筆目前範圍內.*非全校建築總數/)).toBeTruthy();
  expect(within(dialog).getByText(/待核對地點：主顧樓。/)).toBeTruthy();
  expect(within(dialog).getByText('高度來源：OSM 標註 0 棟；示意高度 1 棟。')).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('keeps map chooser entries unique when blank and 未分類 category names display identically', async () => {
  // Synthetic locations; coordinates identify markers only, not building entrances.
  const duplicates: MapLocation[] = [
    { id: 'unknown-empty', name: '同名站點', category: '', description: '', lat: 24, lng: 120 },
    { id: 'unknown-label', name: '同名站點', category: '未分類', description: '', lat: 24.001, lng: 120.001 },
    { id: 'library', name: '圖書館', category: '圖書館', description: '', lat: 24.002, lng: 120.002 },
  ];
  render(<CampusSpatialExplorer school="other-school" locations={duplicates}
    selected={duplicates[0]} onSelect={vi.fn()} />);
  const dialog = await open();
  const chooser = within(dialog).getByRole('combobox') as HTMLSelectElement;
  expect([...chooser.options].map((option) => option.textContent)).toEqual([
    '同名站點（未分類 · 地圖座標 24, 120 · 清單第 1 項）',
    '同名站點（未分類 · 地圖座標 24.001, 120.001 · 清單第 2 項）',
    '圖書館',
  ]);
  fireEvent.change(chooser, { target: { value: 'unknown-label' } });
  expect(chooser.value).toBe('unknown-label');
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('cancels an interrupted OSM reader after partial bytes and keeps external walking directions', async () => {
  const { library } = sourcedLibraryFootprintFixture();
  // A WebView/network bridge may reject read() after returning a partial
  // chunk. The fetch itself has already resolved, so it cannot clean up the
  // acquired stream for us; a failed snapshot must not leave it draining.
  const read = vi.fn()
    .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('{"schoolId":') })
    .mockRejectedValueOnce(new Error('connection interrupted'));
  const cancel = vi.fn().mockResolvedValue(undefined);
  const releaseLock = vi.fn();
  const json = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    body: { getReader: () => ({ read, cancel, releaseLock }) },
    json,
  }));
  render(<CampusSpatialExplorer school="pu" locations={[library]}
    selected={library} onSelect={vi.fn()} />);
  const dialog = within(await open());
  expect(await dialog.findByText(/公開建築輪廓目前無法取得/)).toBeTruthy();
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  expect(read).toHaveBeenCalledTimes(2);
  expect(releaseLock).toHaveBeenCalledOnce();
  expect(json).not.toHaveBeenCalled();
  expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]);
  expect(dialog.getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it.each(['coordinates', 'name', 'floor', 'duplicate', 'removed', 'unchanged', 'wide-area'] as const)(
  'keeps the local floor-plan editor scoped to the confirmed marker (%s)', async (change) => {
    const onSelect = vi.fn();
    const original = places[0];
    const view = render(<CampusSpatialExplorer school="other-school" locations={places}
      selected={original} onSelect={onSelect} />);
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: '平面圖建模預覽' }));
    const editor = screen.getByRole('dialog', { name: '平面圖建模預覽' });
    expect(within(editor).getByLabelText('開啟編輯檔')).toBeTruthy();
    const replacement = { ...original,
      ...(change === 'coordinates' ? { lat: original.lat + 0.002 } : {}),
      ...(change === 'name' ? { name: '另一個測試建築' } : {}),
      ...(change === 'floor' ? { floor: '測試樓層' } : {}),
    };
    const next = change === 'removed' ? [places[1]]
      : change === 'duplicate' ? [original, { ...original, lat: original.lat + 0.001 }, places[1]]
      : change === 'wide-area' ? [original, { ...places[1], lat: 25 }]
      : [replacement, places[1]];
    view.rerender(<CampusSpatialExplorer school="other-school" locations={next}
      selected={replacement} onSelect={onSelect} />);
    if (change === 'unchanged' || change === 'wide-area') {
      expect(screen.getByRole('dialog', { name: '平面圖建模預覽' })).toBe(editor);
    } else {
      expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
      expect(screen.getByText(/原圖面地點已變更或無法唯一確認/)).toBeTruthy();
      // A later return of the original marker is not consent to reopen the editor.
      view.rerender(<CampusSpatialExplorer school="other-school" locations={places}
        selected={original} onSelect={onSelect} />);
      expect(screen.queryByRole('dialog', { name: '平面圖建模預覽' })).toBeNull();
      expect(screen.getByText(/原圖面地點已變更或無法唯一確認/)).toBeTruthy();
    }
  },
);

it.each(['older fetch', 'older replication', 'missing replication'])('retains the dated map when a refresh returns %s', async (kind) => {
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const buildings = parseProvidenceOsmFootprints({ elements: [{
    type: 'way', id: 255784049, tags: { building: 'yes' },
    geometry: [
      { lat: 24.22624, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58143 },
      { lat: 24.22634, lon: 120.58131 },
      { lat: 24.22624, lon: 120.58131 },
    ],
  }] });
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const baseTime = (offset: number) => new Date(Math.floor((now - offset * hour) / 1000) * 1000)
    .toISOString().replace('.000Z', 'Z');
  const initial = {
    schoolId: 'pu', source: 'OpenStreetMap', buildings,
    fetchedAt: new Date(now - 25 * hour).toISOString(),
    osmBaseAt: baseTime(26), stale: true,
  };
  // A different valid height in the synthetic response makes a rollback
  // observable in the scene, without asserting a real campus measurement.
  const incoming = {
    ...initial,
    buildings: buildings.map((building) => ({ ...building, heightMeters: 18, heightBasis: 'osm-tag' })),
    fetchedAt: new Date(now - (kind === 'older fetch' ? 27 : 24) * hour).toISOString(),
    osmBaseAt: kind === 'missing replication' ? null : baseTime(kind === 'older replication' ? 28 : 26),
  };
  const response = (payload: unknown) => ({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify(payload),
  });
  const fetchMock = vi.fn().mockResolvedValueOnce(response(initial)).mockResolvedValueOnce(response(incoming));
  vi.stubGlobal('fetch', fetchMock);
  render(<CampusSpatialExplorer school="pu" locations={[library]} selected={library} onSelect={vi.fn()} />);
  const dialog = await open();
  expect(await within(dialog).findByText(/1 棟公開建築輪廓/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '重新讀取建築輪廓' }));
  expect(await within(dialog).findByText(/更新未成功，仍顯示先前/)).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(within(dialog).getByText(/1 棟公開建築輪廓/)).toBeTruthy();
  await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(buildings));
  expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
});

it('renders December 3 reference only on explicit consent and never mixes dated batches', async () => {
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: east } = await import('./fixtures/providence-east-teaching-osm-reference-20261203.json');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const { default: second } = await import('./fixtures/providence-teaching-osm-reference-20261201.json');
  const eastBuildings = parseProvidenceOsmFullWayExport(east);
  const originalBuildings = [...parseProvidenceOsmFullWayExport(first), ...parseProvidenceOsmFullWayExport(second)];
  const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;
  const gelun = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
  const payload = (observedDate: string, expiresAt: string, buildings: typeof eastBuildings) => jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference', observedDate, expiresAt,
    atomicSnapshot: false, fieldVerified: false, attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright', license: 'https://opendatacommons.org/licenses/odbl/1-0/', buildings,
  }));
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T00:00:00Z'));
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse('{}', { status: 503, headers: { 'Retry-After': '60' } }))
    .mockResolvedValueOnce(payload('2026-12-03', '2026-12-10T00:00:00.000Z', eastBuildings))
    .mockResolvedValueOnce(payload('2026-12-01', '2026-12-08T00:00:00.000Z', originalBuildings));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={[library, gelun]} selected={gelun} onSelect={vi.fn()} />);
    const dialog = await open();
    const disclosure = (await within(dialog).findByText('分批查看歷史外框')).closest('details')!;
    expect(disclosure.open).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The native disclosure is exercised by keyboard in the browser suite.
    disclosure.open = true;
    const eastButton = await within(dialog).findByRole('button', { name: '查看 12/03 歷史建築外框' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(eastButton);
    expect(await within(dialog).findByText(/資料日期：2026-12-03/)).toBeTruthy();
    // The date label commits before the asynchronous scene factory may finish.
    // Await the exact scene payload rather than assuming both commit together.
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints.map((b: { poiId: string }) => b.poiId)).toEqual(['pu-gelun']));
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/public/providence-east-teaching-reference', expect.objectContaining({ cache: 'no-store', redirect: 'error' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '查看有日期的建築外框參考' }));
    expect(await within(dialog).findByText(/資料日期：2026-12-01/)).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints.map((b: { poiId: string }) => b.poiId)).toEqual(['pu-library']));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally {
    dateSpy.mockRestore();
  }
});

it.each(['success', 'http-failure', 'timeout', 'conflict', 'all-conflict'] as const)('composes explicitly requested dated batches, preserving per-building dates and expiry (%s)', async (outcome) => {
  const partialFailure = outcome === 'http-failure' || outcome === 'timeout';
  const conflict = outcome === 'conflict' || outcome === 'all-conflict';
  const { parseProvidenceOsmFullWayExport } = await import('./providenceFootprints');
  const { default: first } = await import('./fixtures/providence-osm-reference-20261201.json');
  const { default: second } = await import('./fixtures/providence-teaching-osm-reference-20261201.json');
  const { default: east } = await import('./fixtures/providence-east-teaching-osm-reference-20261203.json');
  const { default: remaining } = await import('./fixtures/providence-remaining-osm-reference-20261203.json');
  const originalBuildings = [...parseProvidenceOsmFullWayExport(first), ...parseProvidenceOsmFullWayExport(second)];
  const eastBuildings = parseProvidenceOsmFullWayExport(east);
  const remainingBuildings = parseProvidenceOsmFullWayExport(remaining);
  expect([originalBuildings.length, eastBuildings.length, remainingBuildings.length]).toEqual([6, 3, 8]);
  const ids = new Set([...originalBuildings, ...eastBuildings, ...remainingBuildings].map(b => b.poiId));
  const locations = PROVIDENCE_CAMPUS_PLACES.filter(place => ids.has(place.id));
  expect(locations).toHaveLength(17);
  const library = locations.find(place => place.id === 'pu-library')!;
  const payload = (observedDate: string, expiresAt: string, buildings: typeof eastBuildings) => jsonResponse(JSON.stringify({
    schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference', observedDate, expiresAt,
    atomicSnapshot: false, fieldVerified: false,
    attribution: '© OpenStreetMap contributors', attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/', buildings,
  }));
  const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T00:00:00Z'));
  let resolveLate!: (response: Response) => void;
  const late = new Promise<Response>((resolve) => { resolveLate = resolve; });
  const originalResponse = payload('2026-12-01', '2026-12-08T00:00:00.000Z', originalBuildings);
  const remainingResponse = payload('2026-12-03', '2026-12-10T00:00:00.000Z', remainingBuildings);
  const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse('{}', { status: 503, headers: { 'Retry-After': '60' } }))
    .mockResolvedValueOnce(originalResponse)
    .mockImplementationOnce(() => outcome === 'timeout' ? late : Promise.resolve(
      partialFailure ? jsonResponse('{}', { status: 503 }) : payload('2026-12-03', '2026-12-10T00:00:00.000Z', eastBuildings)))
    .mockResolvedValueOnce(remainingResponse);
  const timeoutSpy = vi.spyOn(window, 'setTimeout');
  // Pinned payload parsers deliberately reject tampered fixtures. Exercise the
  // presentation boundary with a controlled composer result instead.
  const composer = await import('./providenceReferenceScene');
  const realCompose = composer.composeProvidenceReferenceScene;
  const composerSpy = conflict ? vi.spyOn(composer, 'composeProvidenceReferenceScene')
    .mockImplementation((...args) => {
      const result = realCompose(...args);
      const withheld = outcome === 'all-conflict' ? result.outlines : result.outlines.slice(0, 1);
      const conflictingPoiIds = withheld.map(x => x.footprint.poiId);
      return { outlines: result.outlines.filter(x => !conflictingPoiIds.includes(x.footprint.poiId)), conflictingPoiIds };
    }) : undefined;
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<CampusSpatialExplorer school="pu" locations={locations} selected={library} onSelect={vi.fn()} />);
    const dialog = await open();
    const button = await within(dialog).findByRole('button', { name: '查看全部可用歷史建築外框' });
    const disclosure = within(dialog).getByText('分批查看歷史外框').closest('details')!;
    expect(disclosure.open).toBe(false);
    expect(button.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(button); });
    if (outcome === 'timeout') {
      // The second endpoint ignores abort; both successful siblings are read
      // before invoking the actual registered deadline, without waiting 15s.
      await waitFor(() => {
        expect(originalResponse.bodyUsed).toBe(true);
        expect(remainingResponse.bodyUsed).toBe(true);
      });
      const timer = timeoutSpy.mock.calls.filter(([, delay]) => delay === 15_000).at(-1);
      expect(timer).toBeTruthy();
      await act(async () => { (timer![0] as () => void)(); });
      expect(fetchMock.mock.calls[2]?.[1]?.signal.aborted).toBe(true);
    }
    const expected = [...originalBuildings, ...(partialFailure ? [] : eastBuildings), ...remainingBuildings];
    if (conflict) {
      const count = outcome === 'all-conflict' ? expected.length : 1;
      expect(await within(dialog).findByText(`${count} 筆目前範圍的歷史建築外框有來源衝突，已隱藏其量體；地點標記與導航仍可使用。`)).toBeTruthy();
      await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(expected.slice(count)));
      expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
      const hide = within(dialog).getByRole('button', { name: '隱藏全部歷史外框' });
      expect(hide.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(hide);
      expect(within(dialog).queryByText(/歷史建築外框有來源衝突/)).toBeNull();
      expect(within(dialog).getByRole('button', { name: '查看全部可用歷史建築外框' }).getAttribute('aria-expanded')).toBe('false');
      expect(fetchMock).toHaveBeenCalledTimes(4);
      return;
    }
    expect(await within(dialog).findByText(`${expected.length} 棟歷史建築外框參考`)).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(expected));
    expect(within(dialog).getByText(/資料日期：2026-12-01、2026-12-03/)).toBeTruthy();
    expect(within(dialog).getByText(/畫面使用 2026-12-01 的歷史外框/)).toBeTruthy();
    if (partialFailure) expect(within(dialog).getByText(/部分歷史圖資未取得或已失效/)).toBeTruthy();
    if (outcome === 'timeout') {
      // A late 200 must neither add an outline nor overwrite the partial result.
      await act(async () => { resolveLate(payload('2026-12-03', '2026-12-10T00:00:00.000Z', eastBuildings)); });
      expect(within(dialog).getByText('14 棟歷史建築外框參考')).toBeTruthy();
      expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(expected);
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [index, endpoint] of ['/api/public/providence-footprint-reference', '/api/public/providence-east-teaching-reference', '/api/public/providence-remaining-reference'].entries()) {
      expect(fetchMock).toHaveBeenNthCalledWith(index + 2, endpoint, expect.objectContaining({ redirect: 'error', cache: 'no-store' }));
    }
    fireEvent.change(within(dialog).getByRole('combobox', { name: '想去哪裡' }), { target: { value: 'pu-zhishan' } });
    expect(within(dialog).getByText(/畫面使用 2026-12-03 的歷史外框/)).toBeTruthy();
    dateSpy.mockReturnValue(Date.parse('2026-12-08T00:00:00Z'));
    fireEvent(window, new Event('focus'));
    const afterExpiry = [...(partialFailure ? [] : eastBuildings), ...remainingBuildings];
    expect(await within(dialog).findByText(`${afterExpiry.length} 棟歷史建築外框參考`)).toBeTruthy();
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual(afterExpiry));
    expect(within(dialog).getByRole('link', { name: '開啟步行導航（另開分頁）' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    dateSpy.mockReturnValue(Date.parse('2026-12-10T00:00:00Z'));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(scene.create.mock.calls.at(-1)?.[2].footprints).toEqual([]));
    expect(within(dialog).queryByText(/棟歷史建築外框參考/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  } finally {
    composerSpy?.mockRestore();
    timeoutSpy.mockRestore();
    dateSpy.mockRestore();
  }
});
