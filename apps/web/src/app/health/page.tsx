'use client';

import Link from 'next/link';
import { use, useEffect, useState, type MouseEvent } from 'react';
import { PROVIDENCE_HEALTH_SERVICES } from '@campus/shared/src/schoolHealth';
import {
  resolveSchoolPublicServices,
  type SchoolPublicServices,
} from '@campus/shared/src/schoolPublicServices';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { ExternalMark } from '@/components/ExternalMark';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { SiteShell } from '@/components/SiteShell';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './health.module.css';

type Topic = (typeof PROVIDENCE_HEALTH_SERVICES)[number]['id'] | 'center';
const icons: Record<Topic, CampusIconName> = {
  counselling: 'people',
  hospitals: 'support',
  checkup: 'calendar',
  aed: 'map',
  center: 'services',
};

type Query = { campus?: string; schoolId?: string; service?: string };

export default function HealthPage({ searchParams }: { searchParams?: Promise<Query> }) {
  const params = searchParams ? use(searchParams) : undefined;
  // An isolated visit with no campus must not use the legacy default school.
  const target = params?.campus || params?.schoolId;
  const campus = useCampusBrowseContext({
    campus: typeof target === 'string' && target.trim() ? target : 'all',
  });
  const selection = useOptionalSelectedSchool();
  const profile =
    campus.status === 'ready' && !selection?.requestedUnavailable
      ? resolveSchoolPublicServices(campus.schoolId)
      : null;
  if (!profile || !campus.schoolId) {
    return (
      <SiteShell title="校園健康" showAcademicNavigation={false}>
        {campus.status === 'ready' && campus.schoolId && !selection?.requestedUnavailable ? (
          <section className={styles.panel}>
            <h2>學校健康服務尚未提供</h2>
            <Link className="btn" href={campusServiceHref('/school-info', campus.schoolSearch)}>
              查看學校資訊
            </Link>
          </section>
        ) : selection ? (
          <SchoolQuickPicker label="選擇學校" />
        ) : campus.status === 'loading' ? (
          <p role="status">正在讀取學校目錄…</p>
        ) : campus.status === 'error' ? (
          <section className={styles.panel} role="alert">
            <h2>無法取得校園目錄</h2>
            <Link className="btn" href="/school-info?campus=all">
              選擇學校
            </Link>
          </section>
        ) : (
          <Link className="btn" href="/school-info?campus=all">
            選擇學校
          </Link>
        )}
      </SiteShell>
    );
  }
  const sameSchool =
    !target ||
    (typeof target === 'string' &&
      resolveSchoolPublicServices(target)?.schoolId === profile.schoolId);
  const topic = sameSchool && typeof params?.service === 'string' ? params.service : undefined;
  return (
    <HealthDirectory
      key={JSON.stringify([campus.schoolId, topic])}
      profile={profile}
      search={campus.schoolSearch}
      topic={topic}
    />
  );
}

function HealthDirectory({
  profile,
  search,
  topic,
}: {
  profile: SchoolPublicServices;
  search: string;
  topic?: string;
}) {
  const health = profile.services.health;
  const providence = profile.schoolId === 'pu';
  const services = [
    ...(providence ? PROVIDENCE_HEALTH_SERVICES : []),
    {
      id: 'center' as const,
      label: providence ? '諮商暨健康中心' : '學校健康服務',
      title: health.label,
      url: health.url,
      action: providence ? '前往中心網站' : '開啟校方網站',
      description: providence
        ? '查看中心服務時間、聯絡方式與最新消息。'
        : health.entryKind === 'student-portal-fallback'
          ? '請在臺大學生專區查找諮商相關資訊。'
          : '查看校方諮商服務與聯絡方式。',
    },
  ];
  const detail = services.find((item) => item.id === topic);
  return (
    <SiteShell
      title={detail?.label ?? '校園健康'}
      schoolName={profile.schoolName}
      showAcademicNavigation={false}
    >
      {detail ? (
        <div className={styles.detail}>
          <section className={styles.panel}>
            {detail.title !== detail.label && <h2>{detail.title}</h2>}
            <p>{detail.description}</p>
            <SchoolLink label={detail.action} url={detail.url} />
          </section>
          <Link href={campusServiceHref('/health', search)} className={styles.back}>
            返回校園健康
          </Link>
        </div>
      ) : (
        <nav aria-label="學校健康服務" className={styles.list}>
          {services.map((service) => (
            <Link
              key={service.id}
              className={styles.row}
              href={campusServiceHref('/health?service=' + service.id, search)}
            >
              <CampusIcon name={icons[service.id]} size={22} />
              <span>{service.label}</span>
              <CampusIcon name="chevron" size={18} />
            </Link>
          ))}
        </nav>
      )}
    </SiteShell>
  );
}

function SchoolLink({ url, label }: { url: string; label: string }) {
  const [state, setState] = useState<'ready' | 'opening' | 'blocked'>('ready');
  useEffect(() => {
    if (state !== 'opening') return;
    // Hand-off is synchronous. Only show progress while the browser takes focus,
    // and never claim to know whether the external page finished loading.
    const frame = window.requestAnimationFrame(() => setState('ready'));
    return () => window.cancelAnimationFrame(frame);
  }, [state]);

  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (state === 'opening') return;
    let tab: Window | null = null;
    try {
      // window.open with noopener returns null even on success. Detach the blank tab
      // before navigation so blocked popups and navigation errors are recoverable.
      tab = window.open('about:blank', '_blank');
      if (!tab || tab.closed) throw new Error('Blocked');
      tab.opener = null;
      tab.location.replace(url);
      setState('opening');
    } catch {
      tab?.close();
      setState('blocked');
    }
  }
  return (
    <>
      <a
        className="btn primary"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={open}
        aria-disabled={state === 'opening' ? true : undefined}
      >
        {label}<ExternalMark />
      </a>
      {state === 'opening' && <p role="status">正在開啟校方服務…</p>}
      {state === 'blocked' && (
        <div role="alert" className={styles.error}>
          <p>校方網頁無法開啟</p>
          <a className="btn" href={url} rel="noreferrer">
            在此分頁開啟
          </a>
        </div>
      )}
    </>
  );
}
