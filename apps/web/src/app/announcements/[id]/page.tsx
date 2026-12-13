'use client';

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import type { Announcement } from '@/lib/firebase';
import { loadAnnouncement } from '../publicAnnouncements';
import {
  ANNOUNCEMENT_READ_FAILURE_TEXT,
  ANNOUNCEMENT_RETRY_TEXT,
  formatStaleAnnouncementNotice,
  staleAnnouncementUpdatedAt,
} from '@campus/shared/src/campusAnnouncements';
import { isAnnouncementSchoolVisibleToPublic } from '@campus/shared/src/campusAnnouncements';
import { getAnnouncementVisibilityEnv } from '@/lib/runtime';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import type { ServiceListSearchParams } from '@/lib/serviceListNavigation';
import { announcementListHref, readAnnouncementListState } from '../announcementListState';
import { SummaryList } from '@/components/ui/Summary';
import styles from '../announcements.module.css';
import { ExternalMark } from '@/components/ExternalMark';

type LoadState =
  | { status: 'loading'; schoolId: string; id: string }
  | { status: 'failed'; schoolId: string; id: string }
  | {
      status: 'ready';
      schoolId: string;
      id: string;
      announcement: Announcement | null;
      fetchedAt: string;
      stale: boolean;
    };

function detailForRequest(state: LoadState, schoolId: string, id: string): LoadState {
  return state.schoolId === schoolId && state.id === id
    ? state
    : { status: 'loading', schoolId, id };
}

function AnnouncementDetail({ schoolId, id, schoolOnly }: {
  schoolId: string;
  id: string;
  schoolOnly: boolean;
}) {
  const [state, setState] = useState<LoadState>({ status: 'loading', schoolId, id });
  const [notice, setNotice] = useState('');
  // LA1356 / LA1357: the copy result is its own state, shown only after the clipboard answered.
  const [copied, setCopied] = useState<{ ok: true; href: string } | { ok: false } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  const refreshLock = useRef(false);
  const view = detailForRequest(state, schoolId, id);
  const load = useCallback(() => {
    const request = ++generation.current;
    return loadAnnouncement(schoolId, id, schoolOnly)
      .then(
        (announcement) => {
          if (mounted.current && request === generation.current) {
            setState({
              status: 'ready',
              schoolId,
              id,
              announcement,
              fetchedAt: new Date().toISOString(),
              stale: false,
            });
          }
        },
        () => {
          if (!mounted.current || request !== generation.current) return;
          setState((current) =>
            current.schoolId === schoolId &&
            current.id === id &&
            current.status === 'ready' &&
            current.announcement
              ? { ...current, stale: true }
              : { status: 'failed', schoolId, id },
          );
        },
      )
      .finally(() => {
        if (mounted.current && request === generation.current) {
          refreshLock.current = false;
          setRefreshing(false);
        }
      });
  }, [schoolId, id, schoolOnly]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  function refresh() {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    setNotice('');
    setState((current) =>
      current.schoolId === schoolId &&
      current.id === id &&
      current.status === 'ready' &&
      current.announcement
        ? current
        : { status: 'loading', schoolId, id },
    );
    void load();
  }

  async function copyLink() {
    const request = generation.current;
    const url = new URL(`/announcements/${encodeURIComponent(id)}`, window.location.origin);
    url.searchParams.set('schoolId', schoolId);
    if (schoolOnly) url.searchParams.set('source', 'school-announcement');
    setNotice('');
    setCopied(null);
    try {
      await navigator.clipboard.writeText(url.href);
      if (mounted.current && request === generation.current)
        setCopied({ ok: true, href: url.href });
    } catch {
      if (mounted.current && request === generation.current) setCopied({ ok: false });
    }
  }

  if (view.status === 'loading')
    return (
      <p className={styles.status} role="status">
        正在讀取公告…
      </p>
    );
  if (view.status === 'failed') {
    return (
      <section className={styles.status}>
        <h2>{ANNOUNCEMENT_READ_FAILURE_TEXT}</h2>
        <button className="btn" type="button" onClick={refresh}>
          {ANNOUNCEMENT_RETRY_TEXT}
        </button>
      </section>
    );
  }
  if (!view.announcement) {
    return (
      <section className={styles.status}>
        <h2>找不到這則公告</h2>
        <p>公告可能已移除，或不屬於目前查看的學校。</p>
      </section>
    );
  }
  const announcement = view.announcement;
  const body = announcement.body?.trim() || announcement.summary?.trim();
  return (
    <article className={`${styles.announcement} ${styles.detail}`} aria-busy={refreshing}>
      <div className={styles.meta}>
        {announcement.pinned && <span className={styles.pinned}>置頂</span>}
        <span>公開公告</span>
        {announcement.source && <span>{announcement.source}</span>}
        {announcement.publishedAt ? (
          <time dateTime={announcement.publishedAt}>
            {new Date(announcement.publishedAt).toLocaleDateString('zh-TW', {
              timeZone: 'Asia/Taipei',
              year: 'numeric',
              month: 'numeric',
              day: 'numeric',
            })}
          </time>
        ) : (
          <span>未提供發布日期</span>
        )}
      </div>
      {view.stale ? (
        <p role="status" className={styles.notice}>
          {formatStaleAnnouncementNotice(
            staleAnnouncementUpdatedAt(
              [{ status: 'unavailable', lastSuccessAt: view.fetchedAt }],
              [announcement],
            ),
            'firestore',
          )}
        </p>
      ) : null}
      <h2>{announcement.title}</h2>
      {announcement.startsAt && announcement.endsAt && (
        <p>講座時間（台灣時間）{' '}
          {new Intl.DateTimeFormat('zh-TW', {
            timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
          }).formatRange(new Date(announcement.startsAt), new Date(announcement.endsAt))}
        </p>
      )}
      {body && <p className={styles.body}>{body}</p>}
      {announcement.originalUrl && (
        <a
          className={styles.share}
          href={announcement.originalUrl}
          rel="noreferrer"
          target="_blank"
        >
          看原文<ExternalMark glyph={false} />
        </a>
      )}
      <div className={styles.detailActions}>
        <button className="btn" onClick={() => void copyLink()}>
          複製連結
        </button>
        <button className="btn" onClick={refresh} disabled={refreshing}>
          {refreshing ? '正在更新…' : '更新公告'}
        </button>
      </div>
      {notice && (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      )}
      {copied?.ok ? (
        <section role="status" className={styles.notice} aria-labelledby="announcement-copied">
          <h2 id="announcement-copied">公告連結已複製</h2>
          <SummaryList items={[{ label: '連結內容', value: copied.href }]} />
        </section>
      ) : copied ? (
        <section role="alert" className={styles.notice} aria-labelledby="announcement-copy-failed">
          <h2 id="announcement-copy-failed">無法複製公告連結</h2>
          <SummaryList items={[{ label: '替代方式', value: '從網址列複製連結' }]} />
          <button className="btn" type="button" onClick={() => void copyLink()}>
            再次複製
          </button>
        </section>
      ) : null}
    </article>
  );
}

export default function AnnouncementDetailPage(props: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<ServiceListSearchParams>;
}) {
  const { id } = use(props.params);
  const params = props.searchParams ? use(props.searchParams) : undefined;
  const schoolOnly = params?.source === 'school-announcement';
  const context = useCampusBrowseContext(params);
  const schoolId = context.schoolId;
  const visible =
    context.status === 'ready' &&
    Boolean(
      schoolId && isAnnouncementSchoolVisibleToPublic({ schoolId }, getAnnouncementVisibilityEnv()),
    );
  const { user, loading } = useAuth();
  return (
    <SiteShell schoolName={visible ? context.schoolName : undefined} title="公告詳情">
      <div className={styles.page}>
        <Link
          className={styles.back}
          href={
            visible && schoolId
              ? announcementListHref(schoolId, readAnnouncementListState(params), params)
              : '/announcements'
          }
        >
          ← 返回公告列表
        </Link>
        {!visible ? (
          <section className={styles.status}>
            <h2>
              {context.status === 'loading'
                ? '正在確認所選校園…'
                : context.status === 'error'
                  ? '無法取得校園目錄'
                  : context.status === 'unselected'
                    ? '先選擇一所學校'
                    : '目前沒有公開公告'}
            </h2>
          </section>
        ) : loading ? (
          <p className={styles.status} role="status">
            正在準備公告…
          </p>
        ) : (
          <AnnouncementDetail
            key={JSON.stringify([schoolId, id, schoolOnly, user?.uid ?? null])}
            schoolId={schoolId!}
            id={id}
            schoolOnly={schoolOnly}
          />
        )}
      </div>
    </SiteShell>
  );
}
