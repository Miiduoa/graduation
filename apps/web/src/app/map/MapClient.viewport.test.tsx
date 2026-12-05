import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as L from 'leaflet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MapClient from './MapClient';
import { loadMapFavorites, loadMapLocations, setMapFavorite, type MapLocation } from './mapService';

vi.mock('leaflet', async (original) => {
  const actual = await original<typeof import('leaflet')>();
  return { ...actual, map: vi.fn(actual.map) };
});
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: 'alice' }, loading: false, error: null }),
}));
vi.mock('@/lib/firebase', () => ({ isFirebaseConfigured: () => true }));
vi.mock('./mapService', async (original) => ({
  ...(await original<typeof import('./mapService')>()),
  loadMapLocations: vi.fn(),
  loadMapFavorites: vi.fn(),
  setMapFavorite: vi.fn(),
}));

const library: MapLocation = {
  id: 'library', name: '圖書館', description: '', category: '教學', lat: 24.22, lng: 120.56,
};
const gate: MapLocation = {
  id: 'gate', name: '校門', description: '', category: '交通', lat: 24.23, lng: 120.55,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => Object.assign(new window.EventTarget(), { matches: false }));
  vi.mocked(loadMapLocations).mockResolvedValue([library, gate]);
  vi.mocked(loadMapFavorites).mockResolvedValue([]);
});

afterEach(() => vi.unstubAllGlobals());

it.each(['overview', 'selected', 'route'] as const)(
  'preserves the panned %s viewport while saving a favorite and honors the next map action',
  async (mode) => {
    let finishSave!: () => void;
    vi.mocked(setMapFavorite).mockReturnValue(new Promise<void>((done) => { finishSave = done; }));
    const view = render(<MapClient school="test" route={mode === 'route' ? 'gate,library' : undefined} />);
    const favorite = await screen.findByRole('button', { name: '收藏圖書館' });
    await waitFor(() => expect(favorite.hasAttribute('disabled')).toBe(false));
    await waitFor(() => expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2));
    const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
    const selectLibrary = () => fireEvent.click(screen.getByRole('button', { name: '查看圖書館' }));
    if (mode === 'selected') selectLibrary();

    const panned = L.latLng(24.25, 120.58);
    act(() => { map.setView(panned, 15, { animate: false }); });
    fireEvent.click(favorite);
    expect(map.getCenter()).toEqual(panned);
    expect(map.getZoom()).toBe(15);
    await act(async () => finishSave());
    expect(screen.getByRole('button', { name: '取消收藏圖書館' }).getAttribute('aria-pressed')).toBe('true');
    expect(map.getCenter()).toEqual(panned);
    expect(map.getZoom()).toBe(15);

    if (mode === 'selected') {
      selectLibrary();
      expect(map.getCenter()).toEqual(L.latLng(library.lat, library.lng));
      expect(map.getZoom()).toBe(18);
      fireEvent.click(screen.getByRole('button', { name: '關閉地點詳情' }));
      expect(map.getCenter()).not.toEqual(L.latLng(library.lat, library.lng));
    } else if (mode === 'route') {
      fireEvent.click(screen.getByRole('button', { name: '交換起點與終點' }));
      expect(map.getCenter()).not.toEqual(panned);
    } else {
      fireEvent.click(screen.getByRole('button', { name: '只看收藏' }));
      expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(1);
      expect(map.getCenter().lat).toBeCloseTo(library.lat);
      expect(map.getCenter().lng).toBeCloseTo(library.lng);
    }
  },
);
