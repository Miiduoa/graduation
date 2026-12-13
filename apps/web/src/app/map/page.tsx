'use client';

import { use } from 'react';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { PageLoadingCard } from '@/components/PageLoadingCard';
import { usePublicNavigationPort } from './usePublicNavigationPort';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';

// 使用 dynamic import 並關閉 SSR（Leaflet 需要 browser API）
const MapClient = dynamic(() => import('./MapClient'), {
  ssr: false,
  loading: () => <PageLoadingCard message="地圖載入中..." />,
});

export default function MapPage(props: {
  searchParams?: Promise<{
    school?: string;
    schoolId?: string;
    campus?: string;
    route?: string | string[];
    planner?: string | string[];
    focus?: string | string[];
    query?: string | string[];
  }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { schoolId, schoolName, schoolSearch: q, status } = useCampusBrowseContext(searchParams);
  const {
    port,
    needsSignIn,
    capabilityStatus,
    retryCapability,
    availabilityStatus,
    retryAvailability,
  } = usePublicNavigationPort(schoolId, schoolName);
  const route = Array.isArray(searchParams?.route) ? searchParams.route[0] : searchParams?.route;
  const focus = Array.isArray(searchParams?.focus) ? searchParams.focus[0] : searchParams?.focus;
  const query = Array.isArray(searchParams?.query) ? searchParams.query[0] : searchParams?.query;

  return (
    <SiteShell
      title={searchParams?.planner === '1' ? '規劃行程' : '地圖'}
      schoolName={schoolName}
      compactHeading
    >
      {status === 'ready' && schoolId ? (
        <MapClient
          key={schoolId}
          school={schoolId}
          schoolName={schoolName}
          route={route}
          planner={searchParams?.planner === '1'}
          focus={focus}
          query={query}
          publicTask={port}
        />
      ) : (
        <>
          <section className="card" role="status">
            <h2>
              {status === 'loading'
                ? '正在讀取校園目錄…'
                : status === 'error'
                  ? '無法確認所選學校'
                  : '先選擇一所學校'}
            </h2>
          </section>
          {status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}
        </>
      )}

      {needsSignIn && schoolId && (
        <p className="card">
          <Link href={`/login?returnUrl=${encodeURIComponent(`/map?campus=${schoolId}`)}`}>
            登入或註冊
          </Link>
        </p>
      )}
      {schoolId && capabilityStatus === 'unavailable' && (
        <p className="card">此校園的雲端導航尚未開放。</p>
      )}
      {schoolId && capabilityStatus === 'error' && (
        <section className="card" role="status">
          <p>暫時無法確認此校園的導航服務。</p>
          <button type="button" className="btn secondary" onClick={retryCapability}>
            重新查詢
          </button>
        </section>
      )}
      {schoolId && availabilityStatus === 'error' && (
        <section className="card" role="status">
          <p>暫時無法確認校園導航服務。</p>
          <button type="button" className="btn secondary" onClick={retryAvailability}>
            重新查詢
          </button>
        </section>
      )}
      <p>
        <Link href={`/search${q ? `${q}&` : '?'}q=${encodeURIComponent('地點')}`} className="btn secondary">
          搜尋地點
        </Link>
      </p>
    </SiteShell>
  );
}
