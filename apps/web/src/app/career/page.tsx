'use client';
import { useEffect, useState } from 'react';
import {
  CAREER_JOBS_UNAVAILABLE,
  CAREER_LINKS,
  careerCalendarUrl,
  careerSoon,
  CAREER_FEED_UNAVAILABLE,
  CAREER_SOURCES_STALE,
  fetchCareerFeed,
  type CareerFeed,
} from '@campus/shared/src/career';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import { SiteShell } from '@/components/SiteShell';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './career.module.css';
import { CareerHost } from '@/components/career/CareerHost';
import { ExternalMark, NEW_TAB_LABEL } from '@/components/ExternalMark';
function CareerContent({ schoolId, schoolName }: { schoolId: string; schoolName: string }) {
  const [view, setView] = useState<'career' | 'internship'>('career');
  const internship = view === 'internship';
  const [feed, setFeed] = useState<CareerFeed | null>(null);
  const [feedFailed, setFeedFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const official = resolveSchoolPublicServices(schoolId)?.services.career;
  useEffect(() => {
    const controller = new AbortController();
    fetchCareerFeed(schoolId, '', controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setFeed(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFeedFailed(true);
      });
    return () => controller.abort();
  }, [schoolId, retry]);
  return (
    <>
      <div role="group" aria-label="職涯與實習" className={styles.switcher}>
        <button type="button" aria-pressed={!internship} onClick={() => setView('career')}>
          職涯資訊
        </button>
        <button type="button" aria-pressed={internship} onClick={() => setView('internship')}>
          我的實習
        </button>
      </div>
      <section className={styles.panel} hidden={internship}>
        <h2>接下來</h2>
        {feedFailed ? (
          <p role="alert">{CAREER_FEED_UNAVAILABLE}</p>
        ) : !feed ? (
          <p role="status">正在讀取公開職涯資訊…</p>
        ) : !feed.timeline.length ? (
          <p>目前沒有可確認日期的近期截止日或活動。</p>
        ) : (
          <ul className={styles.timeline}>
            {feed.timeline.map((item) => (
              <li key={item.url} className={careerSoon(item.date) ? styles.soon : ''}>
                <a
                  aria-label={`${item.date} ${item.title}，加入行事曆，開啟 Google 日曆${NEW_TAB_LABEL}`}
                  href={careerCalendarUrl(item)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <time dateTime={item.date}>{item.date.slice(5).replace('-', '/')}</time>
                  <span>
                    <strong>{item.title}</strong>
                    <span>{item.source}</span>
                    <span>加入 Google 日曆<ExternalMark /></span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {feed?.sourceSettingsStale && <p role="status">{CAREER_SOURCES_STALE}</p>}
        {feed?.announcementsUnavailable && (
          <p role="status">部分校方公告暫時讀不到，仍可前往官方網站。</p>
        )}
        <button
          onClick={() => {
            setFeed(null);
            setFeedFailed(false);
            setRetry((v) => v + 1);
          }}
        >
          重新整理
        </button>
      </section>
      <section className={styles.panel}>
        {!internship && <h2>校內工讀與實習</h2>}
        {!internship && official && (
          <a href={official.url} target="_blank" rel="noopener noreferrer">
            {official.label}<ExternalMark />
          </a>
        )}
        <CareerHost schoolId={schoolId} view={view} />
      </section>
      {!internship && (
        <>
          <section className={styles.panel}>
            <h2>校方職涯公告</h2>
            <p>{schoolName}</p>
            {feed && !feed.supported && (
              <p>目前尚未接上這所學校的公告來源，請從校方職涯入口查詢。</p>
            )}
            {feed?.announcements.length ? (
              <ul className={styles.announcements}>
                {feed.announcements.map((a) => (
                  <li key={a.url}>
                    <span>
                      {a.source} · {a.date || '未提供公告日期'}
                    </span>
                    <a href={a.url} target="_blank" rel="noopener noreferrer">
                      {a.title}<ExternalMark />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              feed && <p>目前沒有可顯示的公告。</p>
            )}
            {official && (
              <p>
                <a href={official.url} target="_blank" rel="noopener noreferrer">
                  前往校方職涯資源<ExternalMark />
                </a>
              </p>
            )}
          </section>
          <section className={styles.panel}>
            <h2>校外職缺</h2>
            {feed?.supported && (
              <a href="https://data.gov.tw/dataset/44062" target="_blank" rel="noopener noreferrer">
                台灣就業通開放資料 · 沙鹿<ExternalMark />
              </a>
            )}
            {feed?.jobsUnavailable ? (
              <p role="status">{CAREER_JOBS_UNAVAILABLE}</p>
            ) : feed?.supported && !feed.jobs.length ? (
              <p>目前沒有沙鹿地區的補充職缺。</p>
            ) : null}
            {!!feed?.jobs.length && (
              <ul className={styles.announcements}>
                {feed.jobs.map((j) => (
                  <li key={j.url}>
                    <span>台灣就業通 · {j.company}</span>
                    <a href={j.url} target="_blank" rel="noopener noreferrer">
                      {j.title}<ExternalMark />
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.actions}>
              {CAREER_LINKS.map((link) => (
                <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.label}<ExternalMark />
                </a>
              ))}
            </div>
          </section>
        </>
      )}
    </>
  );
}
export default function CareerPage() {
  const campus = useCampusBrowseContext();
  return (
    <SiteShell title="職涯與實習">
      <div className={styles.page}>
        {campus.status === 'ready' && campus.schoolId ? (
          <CareerContent
            key={campus.schoolId}
            schoolId={campus.schoolId}
            schoolName={campus.schoolName}
          />
        ) : (
          <section className={styles.panel}>
            <p role="status">
              {campus.status === 'loading'
                ? '正在確認學校…'
                : '請從頁首先選擇學校，再查看該校的職涯資訊。'}
            </p>
          </section>
        )}
      </div>
    </SiteShell>
  );
}
