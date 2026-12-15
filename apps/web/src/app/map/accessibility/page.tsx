'use client';

import Link from 'next/link';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { ExternalMark } from '@/components/ExternalMark';
import { SiteShell } from '@/components/SiteShell';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { loadMapLocations, type MapLocation } from '../mapService';
import { hasBundledCampusPlaces, withProvidenceCampusPlaces } from '../providenceCampus';
import { campusFacilities, facilityTypes, matchFacilities, type FacilityType } from './facilities';
import styles from './directory.module.css';

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default function AccessibilityPage({ searchParams }: { searchParams?: Promise<Params> }) {
  const raw = searchParams ? use(searchParams) : {};
  const { schoolId, schoolName, status } = useCampusBrowseContext({
    school: first(raw.school),
    schoolId: first(raw.schoolId),
    campus: first(raw.campus),
  });
  const query = (first(raw.query) ?? first(raw.q) ?? '').slice(0, 120);
  const type = first(raw.type);
  const category = type && Object.hasOwn(facilityTypes, type) ? (type as FacilityType) : 'all';
  if (!schoolId || status !== 'ready')
    return (
      <SiteShell title="無障礙設施" schoolName={schoolName} compactHeading>
        {status === 'loading' ? (
          <p role="status">正在讀取校園目錄…</p>
        ) : status === 'error' ? (
          <p role="alert">無法取得校園目錄</p>
        ) : (
          <SchoolQuickPicker />
        )}
      </SiteShell>
    );
  return (
    <FacilityDirectory
      key={JSON.stringify([schoolId, category, query])}
      schoolId={schoolId}
      schoolName={schoolName}
      initialQuery={query}
      initialType={category}
      selected={first(raw.facility)}
    />
  );
}

function FacilityDirectory({
  schoolId,
  schoolName,
  initialQuery,
  initialType,
  selected,
}: {
  schoolId: string;
  schoolName: string;
  initialQuery: string;
  initialType: FacilityType;
  selected?: string;
}) {
  const publicId = toPublicSchoolId(schoolId) ?? schoolId;
  const queryField = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [type, setType] = useState(initialType);
  const [revision, setRevision] = useState(0);
  const [load, setLoad] = useState<{ status: 'ready' | 'error'; locations: MapLocation[] } | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    void loadMapLocations(schoolId).then(
      (locations) => {
        if (active) setLoad({ status: 'ready', locations });
      },
      () => {
        if (active) setLoad({ status: 'error', locations: [] });
      },
    );
    return () => {
      active = false;
    };
  }, [schoolId, revision]);

  const rows = useMemo(() => {
    if (!load && !hasBundledCampusPlaces(publicId)) return [];
    return campusFacilities(schoolId, withProvidenceCampusPlaces(publicId, load?.locations ?? []));
  }, [schoolId, publicId, load]);
  const visible = matchFacilities(rows, type, query);
  const current = selected ? rows.find((row) => row.key === selected) : undefined;
  const scope = new URLSearchParams({ schoolId, campus: schoolId });
  const mapHref = '/map?' + scope;
  const directoryHref = (facility?: string) => {
    const params = new URLSearchParams(scope);
    if (query.trim()) params.set('query', query.trim());
    if (type !== 'all') params.set('type', type);
    if (facility) params.set('facility', facility);
    return '/map/accessibility?' + params;
  };
  const title = current ? '無障礙設施詳情' : '無障礙設施';
  // Static positions remain useful while Firestore is unavailable. Always show
  // the read status independently; an unavailable catalogue is never "empty".
  return (
    <SiteShell title={title} schoolName={schoolName} compactHeading>
      <div className={styles.directory}>
        {current ? (
          <>
            <dl className={styles.sheet}>
              <div>
                <dt>設施</dt>
                <dd>{current.label}</dd>
              </div>
              <div>
                <dt>所在地點</dt>
                <dd>{current.location.name}</dd>
              </div>
              {current.location.building && current.location.building !== current.location.name && (
                <div>
                  <dt>所在建築</dt>
                  <dd>{current.location.building}</dd>
                </div>
              )}
              {(current.position || current.location.floor) && (
                <div>
                  <dt>位置</dt>
                  <dd>{current.position || current.location.floor}</dd>
                </div>
              )}
            </dl>
            <Link
              className="btn primary"
              href={mapHref + '&focus=' + encodeURIComponent(current.location.id)}
            >
              在地圖查看
            </Link>
            {current.source && (
              <a
                className="btn secondary"
                href={current.source}
                target="_blank"
                rel="noopener noreferrer"
              >
                查看校方原表（PDF）<ExternalMark glyph={false} />
              </a>
            )}
          </>
        ) : (
          !selected && (
            <>
              <section className={styles.sheet}>
                <Input
                  ref={queryField}
                  type="search"
                  label="搜尋地點或設施"
                  value={query}
                  maxLength={120}
                  placeholder="請輸入搜尋地點或設施"
                  onChange={(event) => setQuery(event.target.value)}
                />
                <fieldset className={styles.filters}>
                  <legend>設施類型</legend>
                  {(Object.entries(facilityTypes) as [FacilityType, string][]).map(
                    ([key, label]) => (
                      <label key={key} data-active={type === key || undefined}>
                        <input
                          type="radio"
                          name="facility-type"
                          checked={type === key}
                          onChange={() => setType(key)}
                        />
                        {label}
                      </label>
                    ),
                  )}
                </fieldset>
              </section>
              {!!visible.length && (
                <ul className={styles.results}>
                  {visible.map((row) => (
                    <li key={row.key}>
                      <Link
                        prefetch={false}
                        href={directoryHref(row.key)}
                        className={styles.row}
                        aria-label={`${row.label}，${row.location.name}`}
                      >
                        <span>
                          <strong>{row.label}</strong>
                          <span>{row.location.name}</span>
                        </span>
                        <span aria-hidden="true">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )
        )}
        {!load && <p role="status">正在讀取設施資訊…</p>}
        {load?.status === 'error' && (
          <div className={styles.sheet} role="alert">
            <p>無法讀取最新設施資訊</p>
            <Button
              onClick={() => {
                setLoad(null);
                setRevision((value) => value + 1);
              }}
            >
              重新讀取
            </Button>
          </div>
        )}
        {load?.status === 'ready' && !current && (selected || !visible.length) && (
          <p role="status">
            {selected
              ? '此設施已不在校園目錄中'
              : rows.length
                ? '找不到符合的設施'
                : '尚無無障礙設施資料'}
          </p>
        )}
        {!selected && !visible.length && rows.length > 0 && (
          <Button
            onClick={() => {
              setQuery('');
              setType('all');
              queryField.current?.focus();
            }}
          >
            清除篩選
          </Button>
        )}
        {selected && (
          <Link className="btn secondary" href={directoryHref()}>
            返回設施清單
          </Link>
        )}
        <Link className="btn secondary" href={mapHref}>
          返回地圖
        </Link>
      </div>
    </SiteShell>
  );
}
