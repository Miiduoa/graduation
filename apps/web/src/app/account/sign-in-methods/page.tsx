'use client';

import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import styles from './signInMethods.module.css';
import { useTronClassLinked } from '@/components/SchoolSessionNotice';

function maskAccount(value: string | null | undefined): string | null {
  const account = value?.split('@')[0]?.trim();
  if (!account) return null;
  return `•••• ${account.slice(-4)}`;
}

/** M65 登入方式: school account and Google, name and status only. */
export default function SignInMethodsPage() {
  const { user, loading: authLoading } = useAuth();
  const nuni = useOptionalNuniSession();
  const tronClass = useTronClassLinked(
    nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null,
  );
  const schoolLinked = Boolean(user) || tronClass.linked;
  const platformSignedIn = Boolean(nuni?.session) && !nuni?.loading && !nuni?.error && !nuni?.pendingLogout;
  const platformUnknown = Boolean(nuni?.loading || nuni?.error || nuni?.pendingLogout);

  const schoolItems: SummaryItem[] = authLoading
    ? [{ label: 'TronClass 帳號', value: '讀取中' }]
    : schoolLinked
      ? [
          { label: 'TronClass 帳號', value: '已登入' },
          ...(maskAccount(user?.email) ? [{ label: '帳號', value: maskAccount(user?.email)! }] : []),
        ]
      : [{ label: 'TronClass 帳號', value: '尚未連結' }];

  const googleItems: SummaryItem[] = [
    platformUnknown
      ? { label: 'nuni 帳號', value: '待確認', tone: 'warning' }
      : { label: 'nuni 帳號', value: platformSignedIn ? '已登入' : '尚未登入' },
  ];

  return (
    <SiteShell title="登入方式">
      <div className={`pageStack ${styles.page}`}>
        <SummaryCard
          title="TronClass 帳號"
          titleAccessory={schoolLinked ? <StatusPill tone="brand" label="主要登入方式" /> : undefined}
          items={schoolItems}
        >
          {!authLoading && !schoolLinked ? (
            <Link className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })} href="/login">
              連結 TronClass
            </Link>
          ) : null}
        </SummaryCard>

        <SummaryCard
          title="Google"
          titleAccessory={!schoolLinked && platformSignedIn ? <StatusPill tone="brand" label="主要登入方式" /> : undefined}
          items={googleItems}
        >
          <Link
            className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
            href={platformSignedIn ? '/auth/platform/link/google' : '/auth/account?method=google'}
          >
            選擇 Google 帳號
          </Link>
        </SummaryCard>

        {schoolLinked ? (
          <Link
            className={buttonClassName({ variant: 'ghost', size: 'action', fullWidth: true })}
            href="/login?reconnect=school"
          >
            重新確認 TronClass 帳號
          </Link>
        ) : null}

        <EntryGroup label="帳號">
          <EntryRow name="隱私與資料" href="/settings?section=privacy" />
          <EntryRow name="登出或切換帳號" href="/settings?section=account" srHint="在帳號設定登出" />
        </EntryGroup>
      </div>
    </SiteShell>
  );
}
