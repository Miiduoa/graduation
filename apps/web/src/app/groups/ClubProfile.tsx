'use client';
import { normalizeClubProfileText } from '@campus/shared/src/clubProfile';
import { clubEnabled } from './clubService';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { loadClubProfile } from './clubProfileService';
import { StateCard } from '@/components/ui/StateCard';
import styles from './groups.module.css';
import { ExternalMark } from '@/components/ExternalMark';

export function ClubProfile({
  uid,
  schoolId,
  groupId,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
}) {
  const [group, setGroup] = useState<Awaited<ReturnType<typeof loadClubProfile>> | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    const request = ++generation.current;
    setGroup(null);
    setError('');
    loadClubProfile(uid, schoolId, groupId).then(
      (result) => {
        if (generation.current === request) setGroup(result);
      },
      () => {
        if (generation.current === request) setError('無法讀取社團資料，請確認資格與連線後重試。');
      },
    );
    return () => {
      generation.current++;
    };
  }, [uid, schoolId, groupId, revision]);
  const meetingTime = normalizeClubProfileText(group?.meetingTime);
  const description = normalizeClubProfileText(group?.description);
  return (
    <section className={styles.group} aria-label="社團頁">
      <Link href={`/clubs?schoolId=${encodeURIComponent(schoolId)}`}>回我的社團</Link>
      {error ? (
        <p role="alert">{error}</p>
      ) : !group ? (
        <p role="status">正在讀取社團資料…</p>
      ) : (
        <>
          <h1 style={{ fontSize: 28 }}>{group.name}</h1>
          <p>
            類別未提供 ·{' '}
            {group.memberCount === null ? '社員數未提供' : `${group.memberCount} 位社員`} ·{' '}
            {meetingTime || '社課時間未提供'}
          </p>
          {clubEnabled() && ['owner', 'admin'].includes(group.role) && !meetingTime && (
            <Link
              className="btn"
              href={`/groups/${encodeURIComponent(groupId)}/club?schoolId=${encodeURIComponent(schoolId)}`}
            >
              填寫社課時間
            </Link>
          )}
          <button className="btn" style={{ minHeight: 44 }} disabled>
            已加入
          </button>
          <p>這是你已加入的社團群組；本頁不代表課外組已核可，也不提供入社或申請。</p>
          <section>
            <h2>近期活動</h2>
            {!group.feed ? (
              <>
                <p role="alert">活動資料目前讀不到，請稍後再試。</p>
                <button className="btn" onClick={() => setRevision((v) => v + 1)}>
                  重試活動與官方連結
                </button>
              </>
            ) : group.feed.events.length ? (
              group.feed.events.map((event) => (
                <article key={event.id}>
                  <h3>{event.title}</h3>
                  <p>
                    {new Date(event.startsAt).toLocaleString('zh-TW')} ～{' '}
                    {new Date(event.endsAt).toLocaleString('zh-TW')}
                  </p>
                  {event.location && <p>{event.location}</p>}
                </article>
              ))
            ) : (
              <p>目前沒有排定的活動。</p>
            )}
          </section>
          <section>
            <h2>公告</h2>
            {group.announcements.length ? (
              group.announcements.map((post) => (
                <article key={post.id}>
                  <h3>{post.title}</h3>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{post.body}</p>
                </article>
              ))
            ) : (
              <p>近期沒有公告。</p>
            )}
            <p>顯示最近 20 則討論中的最新 3 則公告。</p>
            <Link
              className="btn"
              href={`/groups/${encodeURIComponent(groupId)}?schoolId=${encodeURIComponent(schoolId)}`}
            >
              查看社團討論與更多公告
            </Link>
          </section>
          <section>
            <h2>介紹</h2>
            <p style={{ whiteSpace: 'pre-wrap' }}>{description || '社團介紹待補齊'}</p>
            {clubEnabled() && ['owner', 'admin'].includes(group.role) && !description && (
              <Link
                className="btn"
                href={`/groups/${encodeURIComponent(groupId)}/club?schoolId=${encodeURIComponent(schoolId)}`}
              >
                填寫社團介紹
              </Link>
            )}
            <p>僅供現有社員閱讀。</p>
            {!group.feed ? (
              <p>官方連結目前讀不到，請稍後再試。</p>
            ) : (
              <>
                {group.feed.instagram ? (
                  <p>
                    <a href={group.feed.instagram} target="_blank" rel="noopener noreferrer">
                      IG<ExternalMark glyph={false} />
                    </a>
                  </p>
                ) : (
                  <p>社團尚未提供 IG 官方連結。</p>
                )}
                {group.feed.line ? (
                  <p>
                    <a href={group.feed.line} target="_blank" rel="noopener noreferrer">
                      LINE<ExternalMark glyph={false} />
                    </a>
                  </p>
                ) : (
                  <p>社團尚未提供 LINE 官方連結。</p>
                )}
              </>
            )}
          </section>
          {!clubEnabled() && ['owner', 'admin'].includes(group.role) && (
            <StateCard
              kind="unavailable"
              title="本校尚未開放社團管理"
              rows={[{ label: '服務狀態', value: '校方尚未開啟社團管理服務' }]}
              secondaryAction={{
                label: '返回工作台',
                href: `/clubs?schoolId=${encodeURIComponent(schoolId)}`,
              }}
            />
          )}
        </>
      )}
      <button className="btn" onClick={() => setRevision((v) => v + 1)}>
        重新讀取社團資料
      </button>
    </section>
  );
}
