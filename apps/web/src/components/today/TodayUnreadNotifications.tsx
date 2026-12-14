'use client';

import { useEffect, useState } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import {
  notificationDestination,
  watchAccountNotifications,
  watchMessagingSession,
  type AccountNotification,
} from '@/lib/privateMessages';
import {
  TODAY_NOTIFY_EMPTY,
  TODAY_NOTIFY_ERROR,
  TODAY_NOTIFY_TITLE,
  TODAY_NOTIFY_UNSIGNED,
} from '@/lib/todayCourseWork';
import { isFirebaseConfigured } from '@/lib/firebase';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { notificationInboxPath } from '@/lib/notificationInboxNavigation';
import styles from './StudentToday.module.css';

type FeedState =
  | { status: 'loading' }
  | { status: 'ready'; items: AccountNotification[] }
  | { status: 'error' | 'membership' };

export function TodayUnreadNotifications({ unsigned }: { unsigned: boolean }) {
  const { user, loading: authLoading } = useAuth();
  const school = useOptionalSelectedSchool();
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const schoolId = school?.selectedSchool?.id || '';
  if (!unsigned && !authLoading && !user) return null;
  return (
    <UnreadFeed
      key={JSON.stringify([user?.uid, schoolId, unsigned, authLoading])}
      uid={user?.uid}
      schoolId={schoolId}
      unsigned={unsigned}
      authLoading={authLoading}
      campusSearch={campusSearch}
    />
  );
}

function UnreadFeed({
  uid,
  schoolId,
  unsigned,
  authLoading,
  campusSearch,
}: {
  uid?: string;
  schoolId: string;
  unsigned: boolean;
  authLoading: boolean;
  campusSearch: string;
}) {
  const inboxHref = campusServiceHref('/messages', campusSearch);
  const allHref = campusServiceHref(notificationInboxPath('all'), campusSearch);
  const unreadHref = campusServiceHref(notificationInboxPath('unread'), campusSearch);
  const [feed, setFeed] = useState<FeedState>({ status: 'loading' });
  const [retryKey, setRetryKey] = useState(0);

  const configured = isFirebaseConfigured();
  const canWatch = !unsigned && !authLoading && !!uid && !!schoolId && configured;

  useEffect(() => {
    if (!canWatch || !uid) return;
    let active = true;
    let generation = 0;
    let stopFeed: (() => void) | undefined;
    let stopMembership: (() => void) | undefined;
    const invalidateFeed = () => {
      generation++;
      stopFeed?.();
      stopFeed = undefined;
    };
    try {
      stopMembership = watchMessagingSession(
        uid,
        (session) => {
          if (!active) return;
          invalidateFeed();
          if (
            session.uid !== uid ||
            toPublicSchoolId(session.schoolId) !== toPublicSchoolId(schoolId)
          ) {
            setFeed({ status: 'membership' });
            return;
          }
          setFeed({ status: 'loading' });
          const current = generation;
          stopFeed = watchAccountNotifications(
            session,
            (next) => {
              if (active && current === generation)
                setFeed({ status: 'ready', items: next.notifications.filter((row) => !row.read) });
            },
            () => {
              if (active && current === generation) setFeed({ status: 'error' });
            },
          );
        },
        (reason) => {
          if (!active) return;
          invalidateFeed();
          setFeed({
            status:
              reason === 'stale' ? 'loading' : reason === 'permission' ? 'membership' : 'error',
          });
        },
      );
    } catch {
      queueMicrotask(() => {
        if (active) setFeed({ status: 'error' });
      });
    }
    return () => {
      active = false;
      invalidateFeed();
      stopMembership?.();
    };
  }, [canWatch, uid, schoolId, retryKey]);

  const unread = feed.status === 'ready' ? feed.items : [];
  const visible = unread.slice(0, 3);
  // Keep a requested reminder visible among the three previews.
  const watched = unread.find(item =>
    (item.type === 'announcement' && (item.data?.assistantWatch === 'announcement-topic' || item.data?.assistantWatch === 'free-lecture')) ||
    (item.type === 'assignment' && item.data?.assistantWatch === 'assignment-due-tomorrow'));
  if (watched && !visible.includes(watched)) visible[visible.length - 1] = watched;
  const extra = feed.status === 'ready' ? Math.max(0, feed.items.length - visible.length) : 0;

  return (
    <section
      className={styles.section}
      aria-labelledby="today-notify-title"
      data-testid="today-notifications"
    >
      <div className={styles.sectionHeading}>
        <h2 id="today-notify-title" className={styles.sectionTitle}>
          {TODAY_NOTIFY_TITLE}
        </h2>
        {/* Signed-in only: the guest state carries its own inbox link. */}
        {unsigned ? null : (
          <Link
            className={styles.sectionLink}
            href={allHref}
            aria-label={`${TODAY_NOTIFY_TITLE}，全部`}
          >
            全部
          </Link>
        )}
      </div>
      {unsigned ? (
        <p className={styles.empty}>
          {TODAY_NOTIFY_UNSIGNED} <Link href={inboxHref}>前往通知匣</Link>
        </p>
      ) : !configured && !authLoading ? (
        <p className={styles.empty}>目前無法取得校園通知。</p>
      ) : !schoolId ? (
        <p className={styles.empty}>
          先選擇校園後，就能在這裡看到該校的未讀通知。 <Link href={inboxHref}>前往通知匣</Link>
        </p>
      ) : feed.status === 'loading' || authLoading ? (
        <div className={styles.skeleton} aria-busy="true">
          <span className={styles.bone} />
          <span className={styles.bone} />
        </div>
      ) : feed.status === 'membership' ? (
        <p className={styles.empty}>
          請使用已連結這個校園的 TronClass 帳號查看通知。 <Link href={inboxHref}>前往通知匣</Link>
        </p>
      ) : feed.status === 'error' ? (
        <>
          <p className={styles.empty} role="alert">
            {TODAY_NOTIFY_ERROR}
          </p>
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              setFeed({ status: 'loading' });
              setRetryKey((n) => n + 1);
            }}
          >
            重試
          </button>
          <Link className={styles.import} href={inboxHref}>
            前往通知匣
          </Link>
        </>
      ) : visible.length === 0 ? (
        <p className={styles.empty}>{TODAY_NOTIFY_EMPTY}</p>
      ) : (
        <ul className={styles.list}>
          {visible.map((item) => {
            const destination = notificationDestination(item);
            const href = destination?.href || unreadHref;
            // Reload the document so attendance receives its camera permissions policy.
            const DestinationLink = item.type === 'live_session' ? 'a' : Link;
            return (
              <li key={`${item.source}:${item.id}`}>
                {/* Name only (DEVELOPMENT.md); the destination page shows the body. */}
                <DestinationLink href={href} className={styles.row}>
                  <span className={styles.rowBody}>
                    <span className={styles.rowTitle}>{item.title || destination?.label || '通知'}</span>
                  </span>
                </DestinationLink>
              </li>
            );
          })}
          {/* More unread than the previews open the unread inbox; 全部 above opens everything. */}
          {extra > 0 ? (
            <li>
              <Link className={styles.more} href={unreadHref}>
                其他未讀
              </Link>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
