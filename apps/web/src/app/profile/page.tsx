'use client';

/**
 * 我的: identity alongside the personal destinations, followed by workspaces and settings.
 * Connected accounts (the 帳號與連線 rows and the nuni
 * account panel) live in 設定 › 帳號; everything here reads the live account state.
 */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { useAuth } from '@/components/AuthGuard';
import { useTronClassLinked } from '@/components/SchoolSessionNotice';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusView } from '@/components/ui/StatusView';
import { Button, buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { useOptionalSelectedSchool, type BrowseSchool } from '@/components/SelectedSchoolProvider';
import { useNuniSession } from '@/features/nuni/Session';
import { getAuth, getDb } from '@/lib/firebase';
import { useSignInOptions } from '@/lib/signInOptions';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { getTronClassLoginSchool } from '@campus/shared/src/tronClassLoginSchools';
import { loginHref, schoolLoginHref } from '@/lib/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './profileHome.module.css';

type Profile = Partial<Record<'displayName' | 'department' | 'grade' | 'className' | 'schoolId', string>>;
type ProfileState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; profile: Profile | null };

function readProfile(data: Record<string, unknown>): Profile {
  const profile: Profile = {};
  for (const key of ['displayName', 'department', 'grade', 'className'] as const) {
    if (typeof data[key] === 'string') profile[key] = data[key].trim();
  }
  // Both school fields are written by the server, not by the profile form.
  // A browsing preference is never evidence of this account's school.
  const schools = [data.primarySchoolId, data.schoolId]
    .filter(value => value !== undefined && value !== null && value !== '');
  const schoolIds = schools.map(value => typeof value === 'string'
    ? toPublicSchoolId(value.trim()) : null);
  if (schoolIds.length && schoolIds.every(id => id !== null && /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(id)) &&
    schoolIds.every(id => id === schoolIds[0])) profile.schoolId = schoolIds[0]!;
  return profile;
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="8" fill="currentColor" />
      <path
        d="m6.5 10.2 2.3 2.3 4.7-4.8"
        stroke="var(--on-brand)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SavedGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4V4Z" />
    </svg>
  );
}

function Identity({ name, affiliation }: { name: string; affiliation?: string }) {
  return (
    <div className={styles.identity}>
      <span className={styles.avatar} aria-hidden="true">
        {Array.from(name)[0] ?? <CampusIcon name="profile" size={34} />}
      </span>
      <div className={styles.identityText}>
        <h2 className={styles.name}>{name}</h2>
        {affiliation ? <p className={styles.affiliation}>{affiliation}</p> : null}
      </div>
    </div>
  );
}

function CardSkeleton({ label }: { label: string }) {
  return (
    <div className={styles.card} role="status">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.identity} aria-hidden="true">
        <Skeleton width="56px" height="56px" style={{ borderRadius: '50%' }} />
        <span className={styles.identityText} style={{ flex: 1 }}>
          <Skeleton width="45%" height="24px" />
          <Skeleton width="60%" height="14px" />
        </span>
      </div>
    </div>
  );
}

function SchoolProfileCard({
  user,
  schools,
  href,
}: {
  user: User;
  schools: readonly BrowseSchool[];
  href: (path: string) => string;
}) {
  const [state, setState] = useState<ProfileState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const current = () => active && getAuth()?.currentUser?.uid === user.uid;
    async function load() {
      try {
        const db = getDb();
        if (!db) throw new Error('Account service unavailable');
        const snapshot = await getDocFromServer(doc(db, 'users', user.uid));
        if (current())
          setState({
            status: 'ready',
            profile: snapshot.exists() ? readProfile(snapshot.data()) : null,
          });
      } catch (error) {
        if (current()) setState({ status: 'error', error });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user.uid, attempt]);

  if (state.status === 'loading') return <CardSkeleton label="正在讀取個人資料…" />;
  if (state.status === 'error')
    return (
      <div className={styles.card}>
        <StatusView
          kind="error"
          size="inline"
          headingLevel={2}
          title="暫時無法讀取個人資料"
          description={`${loadFailureCopy(state.error, { online: navigator.onLine })}。`}
          retryLabel="重新讀取"
          onRetry={() => {
            setState({ status: 'loading' });
            setAttempt((value) => value + 1);
          }}
        />
      </div>
    );
  const profile = state.profile;
  const name = profile?.displayName || user.displayName?.trim() || '我的帳號';
  const schoolName = profile?.schoolId
    ? schools.find(({ id }) => toPublicSchoolId(id) === profile.schoolId)?.name ||
      getTronClassLoginSchool(profile.schoolId)?.name
    : undefined;
  const affiliation = [schoolName, profile?.department, profile?.grade, profile?.className].filter(Boolean).join('・');
  return (
    <div className={styles.card}>
      <Identity name={name} affiliation={affiliation} />
      <p className={styles.status} data-tone={schoolName ? 'verified' : undefined}>
        {schoolName ? <CheckGlyph /> : null}
        {schoolName ? '校園身分已確認' : '尚未確認校園身分'}
      </p>
      <Link
        className={buttonClassName({ variant: 'default', size: 'action' })}
        href={href('/settings?section=account')}
        transitionTypes={['nav-forward']}
      >
        {profile ? '編輯個人資料' : '填寫個人資料'}
      </Link>
    </div>
  );
}

export default function ProfilePage() {
  const { user, loading, error } = useAuth();
  const nuni = useNuniSession();
  const selection = useOptionalSelectedSchool();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const profileReturn = href('/profile');
  const options = useSignInOptions(
    selection?.selectedSchoolId,
    !selection || !selection.loading,
    'school',
  );
  const platformReady = !nuni.loading && !nuni.pendingLogout && !nuni.error && !!nuni.session;
  // A bridge notice belongs to one platform account and context. A retained
  // notice from another account must never supply this card's message or retry.
  const schoolSession = useTronClassLinked(platformReady ? nuni.session : null);
  const checkingSchoolSession = schoolSession.linked || schoolSession.status === 'syncing';
  const schoolSessionFailed = !schoolSession.busy &&
    (schoolSession.status === 'error' || schoolSession.status === 'unverified');
  const signedIn = (!loading && !error && !!user) || platformReady;
  const needsSignIn =
    !loading && !user && !nuni.loading && !nuni.session && !nuni.error && !nuni.pendingLogout;

  // Without a school account, which sign-in methods the campus offers decides the next step.
  const optionsFailure = options.error ? (
    <div className={styles.statusBlock}>
      <p role="alert" className={styles.alert}>
        無法確認登入方式
      </p>
      <Button variant="default" size="action" onClick={options.retry}>
        重新確認
      </Button>
    </div>
  ) : null;

  let card: ReactNode;
  if (loading) card = <CardSkeleton label="正在確認帳號…" />;
  // A failed account check never shows the retained user's data.
  else if (user && !error)
    card = <SchoolProfileCard key={user.uid} user={user} schools={selection?.schools ?? []} href={href} />;
  else if (error)
    card = (
      <div className={styles.card}>
        {/* Sign-in state is restored when the page loads; reloading is the retry. */}
        <StatusView
          kind="error"
          size="inline"
          headingLevel={2}
          title="暫時無法確認 TronClass 帳號"
          description={`${loadFailureCopy(error, { online: navigator.onLine })}。`}
          retryLabel="重新整理"
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  else if (nuni.pendingLogout)
    card = (
      <div className={styles.card}>
        <div className={styles.statusBlock}>
          <p role="alert" className={styles.alert}>
            {nuni.error || 'nuni 帳號登出尚未完成'}
          </p>
          <Button variant="default" size="action" onClick={() => void nuni.logout()}>
            重試登出 nuni 帳號
          </Button>
        </div>
      </div>
    );
  else if (nuni.error)
    card = (
      <div className={styles.card}>
        <div className={styles.statusBlock}>
          <p role="alert" className={styles.alert}>
            {nuni.error}
          </p>
          <Button variant="default" size="action" onClick={() => void nuni.refresh()}>
            重新確認 nuni 帳號
          </Button>
        </div>
      </div>
    );
  else if (platformReady)
    card = (
      <div className={styles.card}>
        <Identity name="nuni 帳號" />
        {checkingSchoolSession ? <div className={styles.statusBlock}>
          <p role="status" className={styles.status}>
            {schoolSessionFailed
              ? schoolSession.message || '還沒取得校園身分，請重新確認。'
              : '正在確認校園身分…'}
          </p>
          {schoolSessionFailed && schoolSession.retry ? (
            <Button variant="default" size="action" onClick={schoolSession.retry}>
              重新確認校園身分
            </Button>
          ) : null}
        </div> : optionsFailure ?? <div className={styles.statusBlock}>
          <p className={styles.status}>尚未確認校園身分</p>
          <Link
            className={buttonClassName({ variant: 'default', size: 'action' })}
            href={
              options.studentId
                ? href(schoolLoginHref(profileReturn))
                : href('/settings?section=account')
            }
          >
            確認校園身分
          </Link>
        </div>}
      </div>
    );
  else if (needsSignIn)
    card = (
      <div className={styles.card}>
        <Identity name="尚未登入" />
        {optionsFailure}
        <Link
          className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
          href={href(loginHref(profileReturn))}
        >
          登入帳號
        </Link>
      </div>
    );
  else card = <CardSkeleton label="正在確認帳號…" />;

  return (
    <SiteShell title="我的">
      <div className={styles.page}>
        <section className={styles.identityPanel} aria-label="個人資料">{card}</section>
        <div className={styles.destinations}>
          {user || signedIn ? (
            <EntryGroup label="我的紀錄" className={styles.entries}>
              {user && !error ? (
                <EntryRow
                  href={href('/student-card')}
                  name="學生證"
                  icon={<CampusIcon name="profile" />}
                />
              ) : null}
              {signedIn ? (
                <EntryRow href={href('/saved')} name="我的收藏" icon={<SavedGlyph />} />
              ) : null}
              {signedIn ? (
                <EntryRow href={href('/friends')} name="朋友" icon={<CampusIcon name="friends" />} />
              ) : null}
              {signedIn ? (
                <EntryRow
                  href={href('/records')}
                  name="任務與申請紀錄"
                  icon={<CampusIcon name="orders" />}
                />
              ) : null}
              {user ? (
                <EntryRow
                  href={href('/achievements')}
                  name="成就紀錄"
                  icon={<CampusIcon name="course" />}
                />
              ) : null}
            </EntryGroup>
          ) : null}
          <EntryGroup label="帳號與工作" className={styles.entries}>
            {signedIn ? (
              <EntryRow
                href={href('/me/workspaces')}
                name="切換工作"
                icon={<CampusIcon name="services" />}
              />
            ) : null}
            <EntryRow href={href('/settings')} name="設定" icon={<CampusIcon name="settings" />} />
          </EntryGroup>
        </div>
      </div>
    </SiteShell>
  );
}
