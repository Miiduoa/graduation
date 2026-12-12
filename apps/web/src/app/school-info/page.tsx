'use client';

import { use, useState } from 'react';
import {
  getPublicSchoolInfo,
  getPublicSchoolTelHref,
  getSafePublicSchoolWebsiteUrl,
} from '@campus/shared/src/publicSchoolInfo';
import { schoolEnglishName } from '@campus/shared/src/schools';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { useCampusBrowseContext, type CampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './schoolInfo.module.css';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';

export default function SchoolInfoPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const context = useCampusBrowseContext(searchParams);
  // Include name so copy status/error remounts cleanly on same-ID identity change.
  const contentKey = [context.status, context.schoolId ?? '', context.schoolName ?? ''].join('|');
  return <SchoolInfoContent key={contentKey} {...context} />;
}

function SchoolInfoContent({ schoolId, schoolName, schoolSearch, status }: CampusBrowseContext) {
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
            onRetry={() => window.location.reload()}
            retryLabel="重新讀取"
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
        <StatusView kind="empty" title="尚無這所學校的公開資料" />
        <SchoolQuickPicker label="重新選擇學校" />
      </SiteShell>
    );
  }

  const websiteUrl = getSafePublicSchoolWebsiteUrl(info.websiteUrl);
  const telHref = getPublicSchoolTelHref(info.telephone);
  const englishName = schoolEnglishName(schoolId);
  const schoolLinked = Boolean(user);
  const identityItems: SummaryItem[] = authLoading
    ? [{ label: '學校帳號', value: '讀取中' }]
    : schoolLinked
      ? [{ label: '學校帳號', value: '已登入' }]
      : [{ label: '學校帳號', value: '尚未連結' }];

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
        <SummaryCard as="div" variant="soft" className={styles.header}>
          <div data-testid="school-info-plaque">
            <h2 className={styles.schoolName}>{info.name}</h2>
            {englishName ? <p className={styles.englishName} lang="en">{englishName}</p> : null}
          </div>
        </SummaryCard>

        <SummaryCard title="我的身分" items={identityItems}>
          {!authLoading && !schoolLinked ? (
            <EntryGroup label="學校帳號">
              <EntryRow name="連結學校帳號" href={`/login${schoolSearch}`} />
            </EntryGroup>
          ) : null}
        </SummaryCard>

        <section aria-labelledby="school-info-services" className={styles.services}>
          <h2 id="school-info-services" className={styles.sectionTitle}>服務資訊</h2>
          <EntryGroup label="服務資訊">
            <EntryRow name="學校課程" href={`/school-courses${schoolSearch}`} />
            <EntryRow name="校園服務" href={`/search${schoolSearch}`} />
            <EntryRow
              name="學校連線與登入"
              href={schoolLinked ? '/account/sign-in-methods' : `/login${schoolSearch}`}
            />
            {telHref ? (
              <EntryRow name="撥打學校總機" href={telHref} srHint={info.telephone} />
            ) : (
              <EntryRow name="複製學校總機" onClick={() => void copyTelephone()} srHint={info.telephone} />
            )}
          </EntryGroup>
          <div role="status">
            {copyState === 'copied' ? <StatusPill status="done" label="已複製學校總機" /> : null}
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
            開啟學校官方網站
          </a>
        ) : null}
      </div>
    </SiteShell>
  );
}
