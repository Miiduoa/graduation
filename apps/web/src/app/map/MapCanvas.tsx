'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { LeafletKeyboardEvent, Map as LeafletMap } from 'leaflet';
import type { MapCoordinate, MapLocation } from './mapService';
import styles from './map.module.css';

type LeafletModule = typeof import('leaflet');

export default function MapCanvas({
  schoolName,
  locations,
  selected,
  route,
  onSelect,
  myLocation = null,
  focusRevision = 0,
}: {
  schoolName?: string;
  locations: MapLocation[];
  selected: MapLocation | null;
  route: [MapLocation, MapLocation] | null;
  onSelect: (location: MapLocation) => void;
  myLocation?: MapCoordinate | null;
  /** Changes only for explicit user requests to focus a place again. */
  focusRevision?: number;
}) {
  const routePreviewId = useId();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [runtime, setRuntime] = useState<{ map: LeafletMap; L: LeafletModule } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const focusedMarker = useRef<string | null>(null);
  const lastCamera = useRef<{ map: LeafletMap; key: string } | null>(null);

  useEffect(() => {
    if (!container) return;
    let active = true;
    let map: LeafletMap | null = null;
    let resize: ResizeObserver | null = null;
    let stopWatchingMotion: (() => void) | undefined;
    void import('leaflet')
      .then((L) => {
        if (!active) return;
        const createdMap = L.map(container, { zoomControl: false, fadeAnimation: false });
        map = createdMap;
        const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        const motionEnabled = () =>
          document.documentElement.dataset.reducedMotion === 'false' && !systemMotion.matches;
        const motionDefaults = {
          inertia: createdMap.options.inertia,
          zoomAnimation: createdMap.options.zoomAnimation,
          zoomAnimationThreshold: createdMap.options.zoomAnimationThreshold,
        };
        // Leaflet's keyboard handler calls panBy directly without an animation option.
        const panBy = createdMap.panBy.bind(createdMap);
        createdMap.panBy = (offset, options) =>
          panBy(offset, motionEnabled() ? options : { ...options, animate: false });
        const applyMotion = () => {
          const enabled = motionEnabled();
          createdMap.options.inertia = enabled && motionDefaults.inertia;
          createdMap.options.zoomAnimation = enabled && motionDefaults.zoomAnimation;
          createdMap.options.zoomAnimationThreshold = enabled ? motionDefaults.zoomAnimationThreshold : 0;
          if (!enabled && Number.isFinite(createdMap.getZoom())) createdMap.stop();
        };
        const motionObserver = new MutationObserver(applyMotion);
        motionObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-reduced-motion'],
        });
        systemMotion.addEventListener('change', applyMotion);
        applyMotion();
        stopWatchingMotion = () => {
          motionObserver.disconnect();
          systemMotion.removeEventListener('change', applyMotion);
        };
        L.control.zoom({ zoomInTitle: '放大地圖', zoomOutTitle: '縮小地圖' }).addTo(createdMap);
        // OSM raster is free and keyless. detectRetina loads z+1 tiles at 2x.
        // 3x screens still only get 2x bitmaps; a sharp vector layer would need a
        // new engine (for example OpenFreeMap + MapLibre) rather than a paid key.
        const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 19,
          maxNativeZoom: 19,
          detectRetina: true,
        });
        tiles.on('tileerror', () => {
          if (active) setError(true);
        });
        tiles.addTo(createdMap);
        createdMap.invalidateSize();
        if (typeof ResizeObserver !== 'undefined') {
          resize = new ResizeObserver(() => {
            createdMap.invalidateSize();
          });
          resize.observe(container);
        }
        setRuntime({ map: createdMap, L });
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      stopWatchingMotion?.();
      resize?.disconnect();
      map?.remove();
    };
  }, [container, attempt]);

  useEffect(() => {
    if (!runtime) return;
    const { map, L } = runtime;
    const markers = L.layerGroup().addTo(map);
    for (const location of locations) {
      const pin = document.createElement('span');
      pin.className = selected?.id === location.id ? `${styles.pin} ${styles.pinSelected}` : styles.pin;
      const tooltip = document.createElement('span');
      // Leaflet interprets string tooltips as HTML; location names are plain text.
      tooltip.textContent = location.name;
      const marker = L.marker([location.lat, location.lng], {
        icon: L.divIcon({ html: pin, className: '', iconSize: [28, 28], iconAnchor: [14, 28] }),
        title: location.name,
        alt: location.name,
        keyboard: true,
      })
        .bindTooltip(tooltip, { direction: 'top', offset: [0, -28] })
        .on('click', () => onSelect(location))
        .on('keydown', (event: LeafletKeyboardEvent) => {
          const keyboardEvent = event.originalEvent;
          if (keyboardEvent.key === 'Enter' || keyboardEvent.key === ' ') {
            L.DomEvent.stop(keyboardEvent);
            if (!keyboardEvent.repeat) onSelect(location);
          }
        });
      marker.on('add', () => {
        const element = marker.getElement();
        if (element) {
          element.dataset.mapLocationId = location.id;
          if (focusedMarker.current === location.id) element.focus({ preventScroll: true });
        }
      });
      marker.addTo(markers);
    }
    focusedMarker.current = null;
    return () => {
      const active = document.activeElement;
      focusedMarker.current =
        active instanceof HTMLElement && map.getContainer().contains(active)
          ? active.dataset.mapLocationId ?? null
          : null;
      markers.remove();
    };
  }, [runtime, locations, selected, onSelect]);

  useEffect(() => {
    if (!runtime || !route) return;
    const { map, L } = runtime;
    const color = getComputedStyle(map.getContainer()).getPropertyValue('--brand').trim();
    const indicator = L.polyline(
      route.map((place): [number, number] => [place.lat, place.lng]),
      { color: color || '#11796f', weight: 3, opacity: 0.85, dashArray: '6 9', interactive: false },
    ).addTo(map);
    return () => {
      indicator.remove();
    };
  }, [runtime, route]);

  useEffect(() => {
    if (!runtime || !myLocation) return;
    const { map, L } = runtime;
    const marker = L.circleMarker([myLocation.lat, myLocation.lng], {
      radius: 8,
      color: '#fff',
      weight: 3,
      fillColor: '#2563eb',
      fillOpacity: 1,
    })
      .bindTooltip('我的位置')
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [runtime, myLocation]);

  // Set the initial camera before the enabled overview button can receive a click.
  // A deferred camera update would otherwise overwrite that first user action.
  useLayoutEffect(() => {
    if (!runtime) return;
    const { map, L } = runtime;
    // A data refresh can replace the place objects without moving any endpoints.
    // Preserve a manually chosen overview (or pan) until camera inputs actually change.
    const pointKey = (place: MapLocation) => [place.id, place.lat, place.lng];
    const key = JSON.stringify([
      selected ? [pointKey(selected), focusRevision] : null,
      route ? route.map(pointKey) : null,
      !selected && !route ? locations.map(pointKey) : null,
    ]);
    if (lastCamera.current?.map === map && lastCamera.current.key === key) return;
    if (selected) {
      map.setView([selected.lat, selected.lng], 18);
    } else {
      const visible = route ?? locations;
      if (visible.length) {
        map.fitBounds(L.latLngBounds(visible.map((location) => [location.lat, location.lng])), {
          padding: [40, 40],
          maxZoom: 17,
        });
      }
    }
    lastCamera.current = { map, key };
  }, [runtime, selected, route, locations, focusRevision]);

  return (
    <div className={styles.mapFrame}>
      <div className={styles.mapMasthead}>
        <div>
          <strong aria-hidden="true">{schoolName || '校園地圖'}</strong>
          {route && (
            <button
              className="btn"
              type="button"
              disabled={!runtime}
              onClick={() => {
                if (!runtime || !route) return;
                const { map, L } = runtime;
                map.fitBounds(L.latLngBounds(route.map((place) => [place.lat, place.lng])), {
                  padding: [40, 40],
                  maxZoom: 17,
                  animate: false,
                });
              }}
            >
              查看起終點
            </button>
          )}
        </div>
        <span className={styles.north} aria-hidden="true">N</span>
      </div>
      <div className={styles.mapSheet}>
        <div
          ref={setContainer}
          className={styles.map}
          role="region"
          aria-label="校園地點地圖"
          aria-describedby={route ? routePreviewId : undefined}
          data-map-canvas="true"
        />
      </div>
      {route && (
        <p id={routePreviewId} className={styles.routePreviewLegend}>
          虛線僅連接起終點，不是已驗證的步行路線。
        </p>
      )}
      {error && (
        <div className={styles.mapNotice} role="status">
          <p>底圖暫時無法載入。仍可使用下方地點列表與步行導航。</p>
          <button
            className="btn"
            onClick={() => {
              setRuntime(null);
              setError(false);
              setAttempt((value) => value + 1);
            }}
          >
            重新載入底圖
          </button>
        </div>
      )}
    </div>
  );
}
