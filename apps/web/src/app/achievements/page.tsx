'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { SiteShell } from '@/components/SiteShell';
import { StateCard } from '@/components/ui/StateCard';
import { loadMyAchievements, type AchievementRecord } from '@/lib/achievements';
import { loginHref } from '@/lib/navigation';
import styles from './achievements.module.css';

type View =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'no-school' }
  | { status: 'ready'; schoolId: string; rows: AchievementRecord[]; partial: boolean };

const COURSES_HREF = '/today';
const PROFILE_HREF = '/profile';

/** LA1161D–LA1165D: 我的成就紀錄 with distinct loading, empty, failed and signed-out states. */
export default function AchievementsPage() {
  const { user, loading } = useAuth();
  const uid = user?.uid ?? null;
  return (
    <SiteShell title="我的成就紀錄">
      {loading ? (
        <StateCard
          kind="pending"
          title="正在讀取成就紀錄"
          status="讀取中"
          rows={[{ label: '範圍', value: '目前帳號與學校' }]}
        />
      ) : uid ? (
        <AchievementList key={uid} uid={uid} />
      ) : (
        <SignInPrompt>
          <StateCard
            title="登入後查看個人成就"
            rows={[{ label: '目前帳號與學校', value: '尚未登入' }]}
            primaryAction={{ label: '登入 nuni', href: loginHref('/achievements') }}
            secondaryAction={{ label: '繼續公開瀏覽', href: '/' }}
          />
        </SignInPrompt>
      )}
    </SiteShell>
  );
}

function AchievementList({ uid }: { uid: string }) {
  const [view, setView] = useState<View>({ status: 'loading' });
  const generation = useRef(0);
  const load = useCallback(
    async (quiet = false) => {
      const request = ++generation.current;
      if (!quiet) setView({ status: 'loading' });
      try {
        const result = await loadMyAchievements(uid);
        if (request !== generation.current) return;
        if (result.status === 'no-school' || result.status === 'error')
          setView(result.status === 'error' ? { status: 'error' } : result);
        else if (result.status === 'partial' && !result.rows.length) setView({ status: 'error' });
        else
          setView({
            status: 'ready',
            schoolId: result.schoolId,
            rows: result.rows,
            partial: result.status === 'partial',
          });
      } catch {
        if (request === generation.current) setView({ status: 'error' });
      }
    },
    [uid],
  );
  useEffect(() => {
    void load();
    // The account's school is read from the profile on every load; coming back to the tab
    // re-reads it so a school switch elsewhere replaces the list instead of keeping old rows.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      generation.current += 1;
    };
  }, [load]);

  if (view.status === 'loading')
    return (
      <StateCard
        kind="pending"
        title="正在讀取成就紀錄"
        status="讀取中"
        rows={[{ label: '範圍', value: '目前帳號與學校' }]}
      />
    );
  if (view.status === 'error')
    return (
      <StateCard
        kind="error"
        title="成就紀錄暫時無法讀取"
        primaryAction={{ label: '重新讀取', onClick: () => void load() }}
        secondaryAction={{ label: '繼續課程與待辦', href: COURSES_HREF }}
      />
    );
  if (view.status === 'no-school')
    return (
      <StateCard
        title="確認學校後查看個人成就"
        rows={[{ label: '目前帳號與學校', value: '尚未確認學校' }]}
        primaryAction={{ label: '返回個人頁面', href: PROFILE_HREF }}
        secondaryAction={{ label: '繼續公開瀏覽', href: '/' }}
      />
    );
  if (!view.rows.length)
    return (
      <StateCard
        title="目前沒有可顯示的成就紀錄"
        primaryAction={{ label: '繼續課程與待辦', href: COURSES_HREF }}
        secondaryAction={{ label: '返回個人頁面', href: PROFILE_HREF }}
      />
    );
  return (
    <div className={styles.stack} key={`${uid}|${view.schoolId}`} data-school={view.schoolId}>
      {view.partial ? (
        <StateCard
          kind="error"
          title="部分成就紀錄暫時無法讀取"
          primaryAction={{ label: '重新讀取', onClick: () => void load() }}
        />
      ) : null}
      <ul className={styles.list} aria-label="我的成就紀錄">
        {view.rows.map((row) => (
          <li key={row.id} className={styles.item}>
            <div className={styles.heading}>
              <h2 className={styles.name}>{row.name}</h2>
              <span className={styles.pill} data-tone={row.completed ? 'success' : 'neutral'}>
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                  {row.completed ? (
                    <path
                      d="m5 12.5 4.5 4.5L19 7.5"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : (
                    <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
                  )}
                </svg>
                {row.completed ? '已完成' : '已記錄'}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Link className="btn" href={PROFILE_HREF}>
          返回個人頁面
        </Link>
        <Link className="btn primary" href={COURSES_HREF}>
          繼續課程與待辦
        </Link>
      </div>
    </div>
  );
}
