'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { schoolEnglishNames } from '@campus/shared/src/schoolEnglishNames';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { CampusIcon } from '@/components/CampusIcon';
import { Button } from '@/components/ui/Button';
import { SchoolServiceStatus } from './SchoolServiceStatus';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import {
  PUBLIC_SCHOOL_INFO_CATALOG_URL,
  PUBLIC_SCHOOL_INFO_SNAPSHOT_DATE,
  buildPublicSchoolMapsSearchUrl,
  formatPublicSchoolAddress,
  formatPublicSchoolCity,
  getPublicSchoolInfo,
  getPublicSchoolTelHref,
  getSafePublicSchoolWebsiteUrl,
} from '@campus/shared/src/publicSchoolInfo';
import { PublicSourceNotice } from '@/components/PublicSourceNotice';
import { SiteShell } from '@/components/SiteShell';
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

function SchoolInfoContent({ schoolId, schoolName, status, detail }: CampusBrowseContext & { detail: boolean }) {
  const selection = useOptionalSelectedSchool();
  const [copyMessage, setCopyMessage] = useState('');
  const [copyError, setCopyError] = useState('');

  if (status !== 'ready' || !schoolId) {
    const loading = status === 'loading';
    const failed = status === 'error';
    return (
      <SiteShell title="學校資訊">
        <section className="card" role="status">
          <h2>{loading ? '正在讀取所選校園…' : failed ? '暫時無法確認校園' : '先選擇一所學校'}</h2>
          <p>
            {loading
              ? '確認校園後，即可查看該校公開聯絡資訊。'
              : failed
                ? '校園目錄讀取失敗，請在頁首重新取得目錄。'
                : '選好學校，即可查看該校公開的聯絡與來源資訊。'}
          </p>
        </section>
        {failed && selection?.onRetryCatalog && (
          <Button type="button" onClick={selection.onRetryCatalog}>重新讀取校園</Button>
        )}
        {status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}
      </SiteShell>
    );
  }

  const info = getPublicSchoolInfo(schoolId, schoolName);
  if (!info) {
    return (
      <SiteShell title="學校資訊">
        <section className="card">
          <h2>目前沒有這所學校的公開聯絡資料</h2>
          <p>名錄資訊尚待確認，請先從頁首重新選擇學校。</p>
        </section>
      </SiteShell>
    );
  }

  const websiteUrl = getSafePublicSchoolWebsiteUrl(info.websiteUrl);
  const telHref = getPublicSchoolTelHref(info.telephone);
  const mapsUrl = buildPublicSchoolMapsSearchUrl(info);
  const city = formatPublicSchoolCity(info);
  const address = formatPublicSchoolAddress(info);
  const services = resolveSchoolPublicServices(schoolId)?.services;
  const career = services?.career;
  const englishName = schoolEnglishNames.find(([id, name]) => id === info.id && name === info.name)?.[2];
  const selected = !!selection && !selection.loading && selection.catalogStatus === 'ready' &&
    !selection.requestedUnavailable && selection.selectedSchoolId === schoolId &&
    selection.selectedSchool?.id === schoolId && selection.selectedSchool.name === info.name;
  const availability = selected ? selection?.selectedSchool?.status : undefined;
  const identity = <SchoolServiceStatus schoolId={schoolId} schoolName={info.name}
    selected={selected} status={availability} detail={detail} website={websiteUrl} />;
  const campus = '?campus=' + encodeURIComponent(schoolId);

  if (detail) return <SiteShell title={availability === 'not-open' ? '尚未開通' : '服務資訊'}>
    <div className={styles.page}>{identity}</div>
  </SiteShell>;

  async function copyTelephone() {
    setCopyMessage('');
    setCopyError('');
    try {
      if (!navigator.clipboard?.writeText) {
        setCopyError('瀏覽器無法自動複製，請自行選取上方總機號碼後複製。');
        return;
      }
      await navigator.clipboard.writeText(info!.telephone);
      setCopyMessage('已複製學校總機號碼。');
    } catch {
      setCopyError('目前無法自動複製，請自行選取上方總機號碼後複製。');
    }
  }

  return (
    <SiteShell
      title="學校資訊"
      schoolName={info.name}
    >
      <div className={`pageStack ${styles.page}`}>
        <div className={styles.summary}>
          <div className={styles.campus}>
            <CampusIcon name="course" size={36} />
            <div>
              <h2>{info.name}</h2>
              {englishName && <p lang="en">{englishName}</p>}
            </div>
          </div>
          {identity}
        </div>
        <section className={styles.services} aria-labelledby="school-services">
          <h2 id="school-services">服務資訊</h2>
          <div className={styles.entries}>
            <Link href={'/school-info' + campus + '&section=services'}>
              <CampusIcon name="services" />
              <span>服務狀態{availability === 'not-open' ? '（尚未開通）' : ''}</span>
              <CampusIcon name="chevron" size={18} />
            </Link>
            {services && [services.courses, services.dormitory, services.health].map(service => (
              <a key={service.label} href={service.url} target="_blank" rel="noopener noreferrer">
                <CampusIcon name="arrow" />
                <span>{service.label}</span>
                <ExternalMark />
              </a>
            ))}
          </div>
        </section>
        <div className={styles.plaque} data-testid="school-info-plaque" id="contact">
          <section className={styles.identity}>
            <p className={styles.fieldLabel}>機構地址</p>
            <p className={styles.address}>
              {city}
              <br />
              {address}
            </p>
          </section>

          <section className={styles.contact}>
            <h2>聯絡方式</h2>
            <p className={styles.telephone}>學校總機：{info.telephone}</p>
            <div className={styles.actions}>
              {telHref ? (
                <a className="btn" href={telHref}>
                  撥打學校總機
                </a>
              ) : null}
              <Button type="button" onClick={() => void copyTelephone()}>複製學校總機</Button>
              <a className="btn" href={mapsUrl} target="_blank" rel="noopener noreferrer">
                用地圖搜尋校名與地址<ExternalMark />
              </a>
            </div>
            {copyMessage ? (
              <p className={styles.note} role="status">{copyMessage}</p>
            ) : null}
            {copyError ? (
              <p
                role="alert"
                className={styles.copyError}
              >
                {copyError}
              </p>
            ) : null}
          </section>
        </div>

        {career ? (
          <section className={styles.entry} aria-labelledby="school-info-career">
            <h2 id="school-info-career">校方職涯資訊</h2>
            <div className={styles.entryBody}>
              <p>
                {career.entryKind === 'student-portal-fallback'
                  ? '請在臺大學生專區查找職涯與實習資訊。'
                  : '職缺、實習與諮詢資訊請到所選學校官方網站查看。'}
              </p>
              <a className="btn" href={career.url} target="_blank" rel="noopener noreferrer">
                {career.label}<ExternalMark />
              </a>
              <p className={styles.meta}>來源：{career.sourceLabel}</p>
            </div>
          </section>
        ) : null}

        <section className={styles.entry} aria-labelledby="school-info-source">
          <h2 id="school-info-source">資料來源</h2>
          <div className={styles.entryBody}>
            <p className={styles.meta}>
              資料來自教育部統計處大專校院名錄（{info.academicYear} 學年度），快照日期{' '}
              {PUBLIC_SCHOOL_INFO_SNAPSHOT_DATE}
              。此頁提供公開聯絡方式；校務服務依學校目前開放項目使用。
            </p>
            <PublicSourceNotice
              sourceLabel={`教育部統計處大專校院名錄（${info.academicYear} 學年度）`}
              confirmedAt={PUBLIC_SCHOOL_INFO_SNAPSHOT_DATE}
              timeLabel="最後確認（名錄快照）"
              officialUrl={websiteUrl}
              officialLabel="官方網站"
            />
            <a
              className="btn"
              href={PUBLIC_SCHOOL_INFO_CATALOG_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              政府資料開放平台名錄<ExternalMark />
            </a>
          </div>
        </section>
      </div>
    </SiteShell>
  );
}
