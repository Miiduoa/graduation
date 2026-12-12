'use client';

import Link from 'next/link';
import { campusTripUrl, travelModes } from '@campus/shared/src/campusTrip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import MapCanvas from './MapCanvas';
import {
  confirmedRoutePlace,
  isSameWalkingPoint,
  isUsableMapCoordinate,
  type MapLocation,
} from './mapService';
import styles from './map.module.css';

type Props = {
  locations: MapLocation[];
  ambiguousIds: ReadonlySet<string>;
  initialDestination?: string;
  schoolName?: string;
  mapUrl: string;
  status: 'loading' | 'error' | 'ready';
  onRetry: () => void;
};

export function CampusTripPlanner({
  locations,
  ambiguousIds,
  initialDestination,
  schoolName,
  mapUrl,
  status,
  onRetry,
}: Props) {
  const places = useMemo(
    () => locations.filter((place) => !ambiguousIds.has(place.id) && isUsableMapCoordinate(place)),
    [ambiguousIds, locations],
  );
  const [origin, setOrigin] = useState<MapLocation | null>(null);
  const [destination, setDestination] = useState<MapLocation | null>();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<(typeof travelModes)[number]>(travelModes[0]);
  const [stage, setStage] = useState<'edit' | 'confirm' | 'failed'>('edit');
  const [picking, setPicking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const from = confirmedRoutePlace(places, origin);
  const selection =
    destination === undefined
      ? (places.find((place) => place.id === initialDestination) ?? null)
      : destination;
  const to = confirmedRoutePlace(places, selection);
  const invalid =
    (!!origin && !from) ||
    (!!selection && !to) ||
    (!!initialDestination && destination === undefined && !to);
  const same = !!from && !!to && isSameWalkingPoint(from, to);
  const ready = status === 'ready' && !!to && !invalid && !same;
  if (!ready && stage !== 'edit') setStage('edit');
  const review = stage !== 'edit' && ready;
  const originLabel = from?.name ?? '在 Google 地圖選擇起點';
  const keyword = query.trim().toLocaleLowerCase();
  const matches = places.filter((place) =>
    [place.name, place.category, place.building].some((value) =>
      value?.toLocaleLowerCase().includes(keyword),
    ),
  );

  useEffect(() => {
    if (moveFocus.current) {
      heading.current?.focus();
      moveFocus.current = false;
    }
  }, [stage]);

  function changeStage(next: typeof stage) {
    moveFocus.current = true;
    setStage(next);
  }
  function choose(place: MapLocation) {
    setDestination(place);
    setQuery('');
    setPicking(false);
  }
  function openDirections() {
    if (!ready || !to) return;
    let popup: Window | null = null;
    try {
      // A direct window.open with noopener returns null on success as well as on failure.
      // Detach this same-origin blank window before navigating to the external provider.
      popup = window.open('about:blank', '_blank');
      if (!popup) throw new Error('Window blocked');
      popup.opener = null;
      popup.location.replace(campusTripUrl(to, from ?? undefined, mode.value));
      if (stage === 'failed') changeStage('confirm');
    } catch {
      popup?.close();
      changeStage('failed');
    }
  }
  if (review) {
    const failed = stage === 'failed';
    return (
      <section className={`card ${styles.planner}`}>
        <h2 ref={heading} tabIndex={-1}>
          {failed ? '無法開啟地圖服務' : '確認行程地點'}
        </h2>
        <dl className={styles.planSummary}>
          <dt>起點</dt>
          <dd>{originLabel}</dd>
          <dt>終點</dt>
          <dd>{to.name}</dd>
          <dt>交通方式</dt>
          <dd>{mode.label}</dd>
        </dl>
        {failed && <p role="alert">請允許此網站開啟新分頁，再試一次。</p>}
        <div className={styles.planActions}>
          <Button variant="primary" onClick={openDirections}>
            {failed ? '重試' : '在 Google 地圖規劃'}
          </Button>
          <Button onClick={() => changeStage('edit')}>{failed ? '返回行程' : '修改地點'}</Button>
        </div>
      </section>
    );
  }
  return (
    <section className={`card ${styles.planner}`}>
      <h2 className="srOnly" ref={heading} tabIndex={-1}>
        行程地點
      </h2>
      {status === 'loading' ? (
        <p role="status">正在讀取行程地點…</p>
      ) : status === 'error' ? (
        <>
          <p role="alert">無法讀取行程地點</p>
          <Button onClick={onRetry}>重新讀取</Button>
        </>
      ) : !places.length ? (
        <p role="status">尚無可選目的地</p>
      ) : (
        <>
          <Select
            label="起點"
            value={from?.id ?? ''}
            onChange={(event) =>
              setOrigin(places.find((place) => place.id === event.target.value) ?? null)
            }
            options={[
              { value: '', label: '在 Google 地圖選擇起點' },
              ...places.map((place) => ({
                value: place.id,
                label: place.name,
              })),
            ]}
          />
          <Button aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {picking ? '收起地圖' : '在地圖中選擇'}
          </Button>
          {picking && (
            <MapCanvas
              schoolName={schoolName}
              locations={places}
              selected={from}
              route={null}
              onSelect={(place) => {
                setOrigin(place);
                setPicking(false);
              }}
            />
          )}
          <Input
            label="目的地"
            type="search"
            placeholder="請輸入目的地"
            value={query || to?.name || ''}
            onChange={(event) => {
              setDestination(null);
              setQuery(event.target.value);
            }}
          />
          <fieldset className={styles.modeOptions}>
            <legend>交通方式</legend>
            {travelModes.map((option) => (
              <label key={option.value}>
                <input
                  type="radio"
                  name="trip-mode"
                  checked={mode.value === option.value}
                  onChange={() => setMode(option)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          {(!to || query) && (
            <div className={styles.planChoices} aria-label="可選目的地">
              {!matches.length && <p role="status">尚無可選目的地</p>}
              {matches.map((place) => (
                <Button key={place.id} onClick={() => choose(place)}>
                  {place.name}
                </Button>
              ))}
            </div>
          )}
          {invalid && <p role="alert">校園地點已變更，請重新選擇。</p>}
          {same && <p role="alert">請選擇不同位置的起點與終點。</p>}
          <Button
            variant="primary"
            disabled={!ready}
            onClick={() => {
              if (!ready || !to) return;
              setDestination(to);
              setPicking(false);
              changeStage('confirm');
            }}
          >
            規劃行程
          </Button>
        </>
      )}
      <Link className="btn" href={mapUrl}>
        返回校園地圖
      </Link>
    </section>
  );
}
