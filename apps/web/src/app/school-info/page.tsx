'use client';

import { use, useState } from 'react';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { SchoolServiceStatus } from './SchoolServiceStatus';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import {
  buildPublicSchoolMapsSearchUrl,
  formatPublicSchoolAddress,
  getPublicSchoolInfo,
  getPublicSchoolTelHref,
  getSafePublicSchoolWebsiteUrl,
} from '@campus/shared/src/publicSchoolInfo';
import { schoolEnglishName } from '@campus/shared/src/schools';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { SiteShell } from '@/components/SiteShell';
import { ContextActions } from '@/components/ContextActions';
import { buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useCampusBrowseContext, type CampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './schoolInfo.module.css';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { ExternalMark } from '@/components/ExternalMark';

export default function SchoolInfoPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string; section?: string }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const context = useCampusBrowseContext(searchParams);
  // Include name so copy status/error remounts cleanly on same-ID identity change.
  const detail = searchParams?.section === 'services';
  const contentKey = JSON.stringify([context.status, context.schoolId, context.schoolName, detail]);
  return <SchoolInfoContent key={contentKey} {...context} detail={detail} />;
}

function SchoolInfoContent({
  schoolId,
  schoolName,
  schoolSearch,
  status,
  detail,
}: CampusBrowseContext & { detail: boolean }) {
  const selection = useOptionalSelectedSchool();
  // Figma SV977D / SV978D: copy receipt, or the manual-copy fallback.
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const { user, loading: authLoading } = useAuth();

  if (status !== 'ready' || !schoolId) {
    const loading = status === 'loading';
    const failed = status === 'error';
    return (
      <SiteShell title="學校資訊">
        {loading ? (
          <StatusView kind="loading" title="正在讀取所選校園…" />
        ) : failed ? (
          <StatusView
            kind="error"
            title="目前無法確認學校"
            details={[{ label: '狀態', value: '校園目錄讀取失敗' }]}
            onRetry={selection?.onRetryCatalog ?? (() => window.location.reload())}
            retryLabel="重新讀取校園"
            secondaryAction={{ label: '返回', href: '/' }}
          />
        ) : (
          <SchoolQuickPicker label="選擇學校" />
        )}
      </SiteShell>
    );
  }

  const info = getPublicSchoolInfo(schoolId, schoolName);
  if (!info) {
    return (
      <SiteShell title="學校資訊">
        <StatusView kind="empty" title="學校資料尚未提供" />
        <SchoolQuickPicker label="重新選擇學校" />
      </SiteShell>
    );
  }

  const websiteUrl = getSafePublicSchoolWebsiteUrl(info.websiteUrl);
  const telHref = getPublicSchoolTelHref(info.telephone);
  const englishName = schoolEnglishName(schoolId);
  const schoolLinked = Boolean(user);
  const services = resolveSchoolPublicServices(schoolId)?.services;
  const selected = !!selection && !selection.loading && selection.catalogStatus === 'ready' &&
    !selection.requestedUnavailable && selection.selectedSchoolId === schoolId &&
    selection.selectedSchool?.id === schoolId && selection.selectedSchool.name === info.name;
  const availability = selected ? selection?.selectedSchool?.status : undefined;
  // Identity rows come only from fresh server snapshots of this principal's membership and
  // profile for this exact campus (SchoolServiceStatus), never from the auth user alone.
  const identity = (
    <SchoolServiceStatus
      schoolId={schoolId}
      schoolName={info.name}
      selected={selected}
      status={availability}
      detail={detail}
      website={websiteUrl}
    />
  );
  const campus = '?campus=' + encodeURIComponent(schoolId);

  if (detail)
    return (
      <SiteShell title={availability === 'not-open' ? '尚未開通' : '服務資訊'}>
        <div className={styles.page}>{identity}</div>
      </SiteShell>
    );

  async function copyTelephone() {
    setCopyState('idle');
    try {
      if (!navigator.clipboard?.writeText) {
        setCopyState('failed');
        return;
      }
      await navigator.clipboard.writeText(info!.telephone);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  return (
    <SiteShell title="學校資訊" schoolName={info.name}>
      <div className={`pageStack ${styles.page}`}>
        <ContextActions screen="campusInfo" />
        <SummaryCard as="div" variant="soft" className={styles.header}>
          <div data-testid="school-info-plaque">
            <h2 className={styles.schoolName}>{info.name}</h2>
            {englishName ? <p className={styles.englishName} lang="en">{englishName}</p> : null}
          </div>
        </SummaryCard>

        <SummaryCard title="我的身分">
          {identity}
          {!authLoading && !schoolLinked ? (
            <SignInPrompt compact>
              <EntryGroup label="TronClass 帳號">
                <EntryRow name="連結 TronClass" href={`/login${schoolSearch}`} />
              </EntryGroup>
            </SignInPrompt>
          ) : null}
        </SummaryCard>

        <section aria-labelledby="school-info-services" className={styles.services}>
          <h2 id="school-info-services" className={styles.sectionTitle}>服務資訊</h2>
          <EntryGroup label="服務資訊">
            <EntryRow
              name={availability === 'not-open' ? '服務狀態（尚未開通）' : '服務狀態'}
              href={`/school-info${campus}&section=services`}
            />
            <EntryRow name="學校課程" href={`/school-courses${schoolSearch}`} />
            <EntryRow name="校園服務" href={`/search${schoolSearch}`} />
            <EntryRow
              name="學校連線與登入"
              href={schoolLinked ? '/account/sign-in-methods' : `/login${schoolSearch}`}
            />
            {services
              ? [services.courses, services.dormitory, services.health].map((service) => (
                  <EntryRow key={service.label} name={service.label} href={service.url} external />
                ))
              : null}
            {telHref ? (
              <EntryRow name="撥打學校總機" href={telHref} srHint={info.telephone} />
            ) : null}
            <EntryRow name="複製學校總機" onClick={() => void copyTelephone()} srHint={info.telephone} />
            <EntryRow
              name="在地圖開啟"
              href={buildPublicSchoolMapsSearchUrl(info)}
              external
              srHint={formatPublicSchoolAddress(info)}
            />
          </EntryGroup>
          <div role="status">
            {copyState === 'copied' ? <StatusPill status="done" label="已複製學校總機號碼。" /> : null}
          </div>
          {copyState === 'failed' ? (
            <div role="alert" className={styles.copyFailed}>
              <h3 className={styles.copyTitle}>請手動複製學校總機</h3>
              <p className={styles.copyError}>無法複製號碼，請選取下方總機號碼後複製。</p>
              <output className={styles.telephone} aria-label="學校總機">
                {info.telephone}
              </output>
              <button
                type="button"
                className={buttonClassName({ variant: 'secondary', size: 'action' })}
                onClick={() => void copyTelephone()}
              >
                重試複製
              </button>
            </div>
          ) : null}
        </section>

        {websiteUrl ? (
          <a
            className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
            href={websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            開啟學校官方網站<ExternalMark glyph={false} />
          </a>
        ) : null}
      </div>
    </SiteShell>
  );
}
