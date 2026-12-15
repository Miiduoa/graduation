'use client';

import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { getSupabaseClient } from '@/lib/supabaseClient';
import { useAuth } from './AuthGuard';
import { SignInPrompt } from './TronClassSignedIn';
import Link from 'next/link';
import { Button, buttonClassName } from './ui/Button';
import { EntryGroup, EntryRow } from './ui/EntryRow';
import { StatusView } from './ui/StatusView';
import { SummaryCard } from './ui/Summary';
import styles from './RequireAdmin.module.css';

function TeachingDestinations({ signedIn }: { signedIn: boolean }) {
  const params = useSearchParams();
  const campus = useCampusNavigationSearch(params);
  const classroomHref = campusServiceHref('/classroom', campus);
  const appealsHref = campusServiceHref('/teacher/appeals', campus);
  const appealsRow = (
    <EntryRow
      name={signedIn ? '前往課務申訴審核' : '登入 TronClass 後查看課務申訴'}
      href={signedIn ? appealsHref : schoolLoginHref(appealsHref)}
      srHint="校方課務申訴需要 TronClass 帳號與該課程的審核權限。"
    />
  );
  return (
    <nav aria-label="教學工作入口">
      <EntryGroup>
        <EntryRow
          name="前往授課課程"
          href={classroomHref}
          srHint="從你負責的課程查看教材、作業與點名；各門課依成員資格開放。"
        />
        {signedIn ? appealsRow : <SignInPrompt compact>{appealsRow}</SignInPrompt>}
      </EntryGroup>
    </nav>
  );
}

function TeachingRecoveryLinks({ signedIn }: { signedIn: boolean }) {
  return (
    <Suspense fallback={<StatusView kind="loading" size="inline" title="正在確認工作入口…" />}>
      <TeachingDestinations signedIn={signedIn} />
    </Suspense>
  );
}

function TeachingPanel({
  title,
  srHint,
  children,
}: {
  title: string;
  srHint?: string;
  children: ReactNode;
}) {
  const hintId = useId();
  return (
    <section
      className={styles.panel}
      aria-labelledby={`${hintId}-title`}
      aria-describedby={srHint ? hintId : undefined}
    >
      <h2 id={`${hintId}-title`} className={styles.title}>
        {title}
      </h2>
      {srHint ? (
        <span id={hintId} className={styles.srOnly}>
          {srHint}
        </span>
      ) : null}
      {children}
    </section>
  );
}

type ClearState = 'idle' | 'clearing' | 'cleared' | 'failed';

function TeachingAccess({ unboundTitle }: { unboundTitle: string }) {
  const client = getSupabaseClient();
  const [state, setState] = useState<ClearState>('idle');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function clearSession() {
    if (!client || state === 'clearing') return;
    setState('clearing');
    try {
      const result = await client.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      if (mounted.current) setState('cleared');
    } catch {
      if (mounted.current) setState('failed');
    }
  }

  if (!client)
    return (
      <TeachingPanel
        title="教學管理尚未連結"
        srHint="學校完成服務連結後，具備權限的教職員才能使用這個入口。"
      >
        <TeachingRecoveryLinks signedIn />
      </TeachingPanel>
    );
  if (state === 'cleared')
    return (
      <TeachingPanel title="先前的教學服務登入已清除">
        <p role="status" className={styles.message}>
          只清除這個瀏覽器的舊教學服務登入。
        </p>
        <Button variant="secondary" size="action" fullWidth onClick={() => setState('idle')}>
          返回教學工作入口
        </Button>
      </TeachingPanel>
    );
  if (state === 'failed')
    return (
      <TeachingPanel title="先前的教學服務登入尚未清除">
        <p role="alert" className={styles.message} data-tone="danger">
          請重新確認連線後再試。
        </p>
        <Button variant="primary" size="action" fullWidth onClick={() => setState('idle')}>
          返回重試
        </Button>
      </TeachingPanel>
    );
  return (
    <TeachingPanel
      title={unboundTitle}
      srHint="這個帳號尚未取得教學管理授權。教材、作業與點名請從授課課程開啟；校方申訴另依授權處理。"
    >
      {/* R350D: signed in, but no verified teaching-admin binding. */}
      <SummaryCard
        as="div"
        items={[{ label: '存取狀態', value: '這個帳號目前無法開啟教學管理，請由管理員確認授權。' }]}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Button type="button" variant="primary" size="action" onClick={() => window.location.reload()}>
          重新確認權限
        </Button>
        <Link href="/teacher" className={buttonClassName({ variant: 'default', size: 'action' })}>
          返回工作台
        </Link>
      </div>
      <TeachingRecoveryLinks signedIn />
      <Button
        size="action"
        fullWidth
        loading={state === 'clearing'}
        disabled={state === 'clearing'}
        onClick={() => void clearSession()}
      >
        {state === 'clearing' ? '正在清除…' : '清除先前的教學服務登入'}
      </Button>
    </TeachingPanel>
  );
}

export function RequireAdmin({
  children,
  unboundTitle = '尚未取得教學管理權限',
}: {
  children: ReactNode;
  /** Page-specific heading for the account-unbound state (e.g. 學生資料管理尚未開放). */
  unboundTitle?: string;
}) {
  void children;
  const { user, loading } = useAuth();
  if (loading) return <StatusView kind="loading" size="inline" title="確認 TronClass 帳號…" />;
  if (!user)
    return (
      <TeachingPanel
        title="選擇要處理的教學工作"
        srHint="這個教學管理入口尚未開放。授課課程與校方申訴各自確認所需帳號及權限。"
      >
        <TeachingRecoveryLinks signedIn={false} />
      </TeachingPanel>
    );
  // No verified identity binding exists. Do not read another identity store or mount its readers.
  return <TeachingAccess key={user.uid} unboundTitle={unboundTitle} />;
}

export default RequireAdmin;
