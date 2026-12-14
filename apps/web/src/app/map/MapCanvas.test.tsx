import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as L from 'leaflet';
import MapCanvas from './MapCanvas';
import type { MapLocation } from './mapService';

vi.mock('leaflet', async (original) => {
  const actual = await original<typeof import('leaflet')>();
  return { ...actual, map: vi.fn(actual.map) };
});

const library: MapLocation = {
  id: 'library',
  name: '蓋夏圖書館',
  description: '',
  category: '圖書館',
  lat: 24.2275,
  lng: 120.5635,
};
const gate: MapLocation = {
  id: 'gate',
  name: '正門',
  description: '',
  category: '交通',
  lat: 24.22495,
  lng: 120.56535,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', vi.fn(() =>
    Object.assign(new window.EventTarget(), { matches: false }),
  ));
});

afterEach(() => vi.unstubAllGlobals());

it('applies a deep-linked destination after Leaflet finishes loading and cleans up under StrictMode', async () => {
  const view = render(
    <StrictMode>
      <MapCanvas
        locations={[library, gate]}
        selected={library}
        route={[gate, library]}
        onSelect={vi.fn()}
      />
    </StrictMode>,
  );
  await waitFor(() =>
    expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2),
  );
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  expect(map.getCenter().lat).toBeCloseTo(library.lat);
  expect(map.getCenter().lng).toBeCloseTo(library.lng);
  expect(map.getZoom()).toBe(18);
  const remove = vi.spyOn(map, 'remove');
  view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

it('describes the dashed preview without claiming a walking route and removes the description when cleared', () => {
  const select = vi.fn();
  const props = { locations: [library, gate], selected: null, onSelect: select };
  const view = render(<MapCanvas {...props} route={[gate, library]} />);
  const map = screen.getByRole('region', { name: '校園地點地圖' });
  const legend = screen.getByText('虛線僅連接起終點，不是已驗證的步行路線。');
  expect(legend.id).toBeTruthy();
  expect(map.getAttribute('aria-describedby')).toBe(legend.id);
  view.rerender(<MapCanvas {...props} route={null} />);
  expect(map.hasAttribute('aria-describedby')).toBe(false);
  expect(screen.queryByText('虛線僅連接起終點，不是已驗證的步行路線。')).toBeNull();
});

it('replaces markers when equal-length source data changes and treats tooltip names as plain text', async () => {
  const select = vi.fn();
  const view = render(
    <MapCanvas locations={[library]} selected={null} route={null} onSelect={select} />,
  );
  await waitFor(() =>
    expect(view.container.querySelector('.leaflet-marker-icon')?.getAttribute('title')).toBe(
      '蓋夏圖書館',
    ),
  );
  const namedPlace = { ...gate, name: '<img src=x onerror=alert(1)>' };
  view.rerender(
    <MapCanvas locations={[namedPlace]} selected={null} route={null} onSelect={select} />,
  );
  await waitFor(() =>
    expect(view.container.querySelector('.leaflet-marker-icon')?.getAttribute('title')).toBe(
      namedPlace.name,
    ),
  );
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  let marker: L.Marker | undefined;
  map.eachLayer((layer) => {
    if (layer instanceof L.Marker) marker = layer;
  });
  expect(marker).toBeDefined();
  const tooltip = marker!.getTooltip()!.getContent() as HTMLElement;
  expect(tooltip.textContent).toBe(namedPlace.name);
  expect(tooltip.querySelector('img')).toBeNull();
  act(() => {
    marker!.fire('click');
  });
  expect(select).toHaveBeenCalledWith(namedPlace);
});

it('selects a focused marker with Enter or Space and retains its focus after selection', async () => {
  const select = vi.fn();
  const view = render(
    <MapCanvas locations={[library, gate]} selected={null} route={null} onSelect={select} />,
  );
  await waitFor(() =>
    expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2),
  );
  const marker = view.container.querySelector<HTMLElement>('[data-map-location-id="library"]')!;
  marker.focus();
  fireEvent.keyDown(marker, { key: 'Enter' });
  expect(select).toHaveBeenLastCalledWith(library);

  const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  fireEvent(marker, space);
  expect(space.defaultPrevented).toBe(true);
  expect(select).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(marker, { key: ' ', repeat: true });
  expect(select).toHaveBeenCalledTimes(2);

  view.rerender(
    <MapCanvas locations={[library, gate]} selected={library} route={null} onSelect={select} />,
  );
  expect(document.activeElement).toBe(
    view.container.querySelector('[data-map-location-id="library"]'),
  );
});

it.each(['site', 'system'] as const)('applies %s motion changes to Leaflet without recreating the map', async (preference) => {
  document.documentElement.dataset.reducedMotion = 'false';
  let systemReduced = false;
  const media = new window.EventTarget() as MediaQueryList;
  Object.defineProperty(media, 'matches', { get: () => systemReduced });
  const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
  const panBy = vi.spyOn(L.Map.prototype, 'panBy');
  const view = render(
    <MapCanvas locations={[library, gate]} selected={library} route={null} onSelect={vi.fn()} />,
  );
  try {
    await waitFor(() =>
      expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2),
    );
    const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
    const stop = vi.spyOn(map, 'stop');
    const center = map.getCenter();
    expect(map.options.inertia).toBe(true);
    expect(map.options.zoomAnimation).toBe(true);
    expect(map.options.zoomAnimationThreshold).toBe(4);

    await act(async () => {
      if (preference === 'site') document.documentElement.dataset.reducedMotion = 'true';
      else {
        systemReduced = true;
        media.dispatchEvent(new window.Event('change'));
      }
    });
    expect(map.options.inertia).toBe(false);
    expect(map.options.zoomAnimation).toBe(false);
    expect(map.options.zoomAnimationThreshold).toBe(0);
    expect(stop).toHaveBeenCalled();
    expect(map.getCenter()).toEqual(center);
    expect(map.getZoom()).toBe(18);
    map.panBy([10, 0]);
    expect(panBy).toHaveBeenLastCalledWith([10, 0], { animate: false });

    await act(async () => {
      document.documentElement.dataset.reducedMotion = 'false';
      systemReduced = false;
      media.dispatchEvent(new window.Event('change'));
    });
    expect(map.options.inertia).toBe(true);
    expect(map.options.zoomAnimation).toBe(true);
    expect(map.options.zoomAnimationThreshold).toBe(4);
    const options = { duration: 0.1 };
    map.panBy([0, 0], options);
    expect(panBy.mock.calls.at(-1)?.[1]).toBe(options);
    expect(vi.mocked(L.map)).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    matchMedia.mockRestore();
    panBy.mockRestore();
    document.documentElement.removeAttribute('data-reduced-motion');
  }
});

it('requests retina tiles and invalidates size after the map is created', async () => {
  const invalidateSize = vi.spyOn(L.Map.prototype, 'invalidateSize');
  render(
    <MapCanvas schoolName="靜宜大學" locations={[library]} selected={null} route={null} onSelect={vi.fn()} />,
  );
  await waitFor(() => expect(vi.mocked(L.map)).toHaveBeenCalled());
  expect(vi.mocked(L.map).mock.calls.at(-1)?.[1]).toMatchObject({ fadeAnimation: false });
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  let tiles: L.TileLayer | undefined;
  map.eachLayer((layer) => {
    if (layer instanceof L.TileLayer) tiles = layer;
  });
  expect(tiles?.options.detectRetina).toBe(true);
  expect(tiles?.options.maxNativeZoom).toBe(19);
  expect(tiles?.options.maxZoom).toBe(19);
  expect(invalidateSize).toHaveBeenCalled();
  expect(screen.getByRole('region', { name: '校園地點地圖' }).getAttribute('data-map-canvas')).toBe(
    'true',
  );
  expect(screen.getByText('靜宜大學').closest('[aria-hidden="true"]')).toBeTruthy();
});

it('keeps the location list usable when tiles fail and recreates the map on retry', async () => {
  render(<MapCanvas locations={[library]} selected={null} route={null} onSelect={vi.fn()} />);
  await waitFor(() => expect(vi.mocked(L.map)).toHaveBeenCalled());
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  let tiles: L.TileLayer | undefined;
  map.eachLayer((layer) => {
    if (layer instanceof L.TileLayer) tiles = layer;
  });
  act(() => {
    tiles!.fire('tileerror');
  });
  expect(screen.getByText('底圖暫時無法載入。仍可使用下方地點列表與步行導航。')).toBeTruthy();
  const remove = vi.spyOn(map, 'remove');
  fireEvent.click(screen.getByRole('button', { name: '重新載入底圖' }));
  await waitFor(() => expect(vi.mocked(L.map)).toHaveBeenCalledTimes(2));
  expect(remove).toHaveBeenCalledTimes(1);
});


it('draws route points as a dashed straight-line guide and marks a consented user position', async () => {
  const view = render(
    <MapCanvas
      locations={[library, gate]}
      selected={library}
      route={[gate, library]}
      myLocation={{ lat: gate.lat, lng: gate.lng }}
      onSelect={vi.fn()}
    />,
  );
  await waitFor(() =>
    expect(view.container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2),
  );
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  await waitFor(() => {
    const layers: L.Layer[] = [];
    map.eachLayer((layer) => {
      layers.push(layer);
    });
    const route = layers.find((layer): layer is L.Polyline => layer instanceof L.Polyline);
    const locationMarker = layers.find(
      (layer): layer is L.CircleMarker => layer instanceof L.CircleMarker,
    );
    expect(route).toBeDefined();
    expect(route?.options.dashArray).toBe('6 9');
    expect(locationMarker?.getTooltip()?.getContent()).toBe('我的位置');
  });
});

it('fits both confirmed route markers on demand without changing the selected place', async () => {
  const select = vi.fn();
  const third = { ...gate, id: 'synthetic-third', lat: gate.lat + 0.001 };
  const locations = [library, gate, third];
  const view = render(
    <MapCanvas locations={locations} selected={library} route={[gate, library]} onSelect={select} />,
  );
  const overview = screen.getByRole('button', { name: '查看起終點' });
  await waitFor(() => expect((overview as HTMLButtonElement).disabled).toBe(false));
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  const fit = vi.spyOn(map, 'fitBounds');
  // Leaflet mutates the options object in setView (adding pan/zoom options).
  // Assert the requested bounds and all caller-owned options, not its internals.
  try {
    overview.focus();
    fireEvent.click(overview);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(fit).toHaveBeenLastCalledWith(
      L.latLngBounds([[gate.lat, gate.lng], [library.lat, library.lng]]),
      expect.objectContaining({ padding: [40, 40], maxZoom: 17, animate: false }),
    );
    expect(document.activeElement).toBe(overview);
    expect(select).not.toHaveBeenCalled();

    view.rerender(
      <MapCanvas locations={locations} selected={library} route={[third, library]} onSelect={select} />,
    );
    fit.mockClear();
    fireEvent.click(overview);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(fit).toHaveBeenLastCalledWith(
      L.latLngBounds([[third.lat, third.lng], [library.lat, library.lng]]),
      expect.objectContaining({ padding: [40, 40], maxZoom: 17, animate: false }),
    );
    expect(select).not.toHaveBeenCalled();

    view.rerender(
      <MapCanvas locations={locations} selected={library} route={null} onSelect={select} />,
    );
    expect(screen.queryByRole('button', { name: '查看起終點' })).toBeNull();
  } finally {
    fit.mockRestore();
    view.unmount();
  }
});

it('preserves a chosen route overview across equivalent place refreshes but focuses a changed destination', async () => {
  const select = vi.fn();
  const view = render(
    <MapCanvas locations={[library, gate]} selected={library} route={[gate, library]} onSelect={select} />,
  );
  const overview = screen.getByRole('button', { name: '查看起終點' });
  await waitFor(() => expect((overview as HTMLButtonElement).disabled).toBe(false));
  const map = vi.mocked(L.map).mock.results.at(-1)!.value as L.Map;
  const fit = vi.spyOn(map, 'fitBounds');
  const setView = vi.spyOn(map, 'setView');
  try {
    fireEvent.click(overview);
    expect(fit).toHaveBeenCalledTimes(1);
    fit.mockClear();
    setView.mockClear();

    // The server can return fresh objects (including updated labels) at the same coordinates.
    const refreshed = { ...library, description: 'updated description' };
    const refreshedGate = { ...gate };
    view.rerender(
      <MapCanvas locations={[refreshed, refreshedGate]} selected={refreshed}
        route={[refreshedGate, refreshed]} onSelect={select} />,
    );
    expect(setView).not.toHaveBeenCalled();
    expect(fit).not.toHaveBeenCalled();

    // Explicitly choosing the same destination must still center the map.
    view.rerender(
      <MapCanvas locations={[refreshed, refreshedGate]} selected={refreshed}
        route={[refreshedGate, refreshed]} onSelect={select} focusRevision={1} />,
    );
    expect(setView).toHaveBeenCalledWith([refreshed.lat, refreshed.lng], 18);
    setView.mockClear();

    const moved = { ...refreshed, lat: refreshed.lat + 0.001 };
    view.rerender(
      <MapCanvas locations={[moved, refreshedGate]} selected={moved}
        route={[refreshedGate, moved]} onSelect={select} focusRevision={1} />,
    );
    expect(setView).toHaveBeenCalledWith([moved.lat, moved.lng], 18);
    expect(select).not.toHaveBeenCalled();
  } finally {
    fit.mockRestore();
    setView.mockRestore();
    view.unmount();
  }
});
