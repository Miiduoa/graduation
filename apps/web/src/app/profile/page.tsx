'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { NuniAccountPanel } from '@/components/NuniAccountPanel';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusView } from '@/components/ui/StatusView';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useNuniSession } from '@/features/nuni/Session';
import { getAuth, getDb } from '@/lib/firebase';
import { useSignInOptions } from '@/lib/signInOptions';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import { loginHref, schoolLoginHref } from '@/lib/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { MySocialProfile } from './MySocialProfile';
import { ProfileServiceLink, type PersonalService } from './ProfileServiceLink';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './profile.module.css';

type Profile = Partial<
  Record<'displayName' | 'studentId' | 'department' | 'grade' | 'phone' | 'bio', string>
>;
type ProfileState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; profile: Profile | null };

function readProfile(data: Record<string, unknown>): Profile {
  const profile: Profile = {};
  for (const key of ['displayName', 'studentId', 'department', 'grade', 'phone', 'bio'] as const) {
    if (typeof data[key] === 'string') profile[key] = data[key].trim();
  }
  return profile;
}

const DETAIL_LABELS = ['學號', '系所', '年級', '電話'] as const;

/** The summary card's final shape, so the account and profile reads resolve without a jump. */
function ProfileSummarySkeleton({ label }: { label: string }) {
  return (
    <div className={styles.summary} role="status">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.identity} aria-hidden="true">
        <span className={styles.skeletonText}>
          <Skeleton width="45%" height="26px" />
          <Skeleton width="70%" height="26px" />
        </span>
      </div>
    </div>
  );
}

function PersonalProfile({
  user,
  navigationSearch,
  children,
}: {
  user: User;
  navigationSearch: string;
  children: ReactNode;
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

  if (state.status === 'loading')
    return (
      <>
        <ProfileSummarySkeleton label="正在讀取個人資料…" />
        {children}
      </>
    );
  if (state.status === 'error')
    return (
      <>
        <div className={styles.summary}>
          <StatusView
            kind="error"
            size="inline"
            headingLevel={3}
            className={styles.state}
            title="暫時無法讀取個人資料"
            description={`${loadFailureCopy(state.error, { online: navigator.onLine })}。這次未取得資料。`}
            retryLabel="重新讀取"
            onRetry={() => {
              setState({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          />
        </div>
        {children}
      </>
    );
  const profile = state.profile;
  const displayName = profile?.displayName || user.displayName || '我的帳號';
  const details: Record<(typeof DETAIL_LABELS)[number], string | undefined> = {
    學號: profile?.studentId,
    系所: profile?.department,
    年級: profile?.grade,
    電話: profile?.phone,
  };
  return (
    <>
      <section className={styles.summary} aria-label="帳號資料">
        <div className={styles.identity}>
          <div className={styles.identityText}>
            <h3>{displayName}</h3>
            {profile?.department && <p className={styles.department}>{profile.department}</p>}
          </div>
          <Link
            href={campusServiceHref('/settings?section=account', navigationSearch)}
            className={styles.editProfile}
            transitionTypes={['nav-forward']}
          >
            編輯個人資料
          </Link>
        </div>
        {!profile && <p className={styles.currentState}>尚未填寫個人資料</p>}
      </section>
      {children}
      <details className={styles.personalDetails}>
        <summary>個人資料</summary>
        {user.email && <p className={styles.email}>{user.email}</p>}
        <dl className={styles.details}>
          {DETAIL_LABELS.map((label) => {
            const value = details[label];
            return (
              <div key={label}>
                <dt>{label}</dt>
                <dd data-empty={value ? undefined : 'true'}>{value || '未提供'}</dd>
              </div>
            );
          })}
        </dl>
        {profile?.bio && (
          <div className={styles.bio}>
            <h4>關於我</h4>
            <p>{profile.bio}</p>
          </div>
        )}
      </details>
    </>
  );
}

type Tone = 'ok' | 'pending' | 'off' | 'error';

/** One connected account: its real session state and at most one next step. */
function StatusRow({
  title,
  state,
  tone,
  action,
}: {
  title: string;
  state: string;
  tone: Tone;
  action?: ReactNode;
}) {
  return (
    <li className={styles.statusRow} data-tone={tone}>
      <span className={styles.statusText}>
        <strong>{title}</strong>
        <span className={styles.statusState}>
          <span className={styles.statusDot} aria-hidden="true" />
          {state}
        </span>
      </span>
      {action}
    </li>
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
  const hasCourseAccount = !nuni.loading && !nuni.pendingLogout && !nuni.error && !!nuni.session;
  const hasSchoolAccount = !loading && !error && !!user;
  const needsSignIn =
    !loading && !user && !nuni.loading && !nuni.session && !nuni.error && !nuni.pendingLogout;
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const services: PersonalService[] = [
    { href: '/profile/saved', label: '收藏', icon: 'library' },
    { href: '/friends/qr', label: 'QR 碼', icon: 'people' },
    { href: '/profile/work', label: '切換工作', icon: 'people' },
    { href: '/services', label: '全部服務', icon: 'services' },
    { href: '/explore', label: '探索', icon: 'search' },
    { href: '/life', label: '校園生活', icon: 'map' },
    { href: '/timetable', label: '我的課表', icon: 'timetable' },
    ...(tronClassConnectEnabled ? [{ href: '/tronclass', label: nuni.session?.courseworkRevision ? 'TronClass 課務' : '玩課雲課程' }] : []),
    { href: '/events?saved=1', label: '收藏的活動', icon: 'calendar' },
    ...(hasSchoolAccount
      ? [
          { href: '/community/me', label: '我的社群頁' },
          { href: '/grades?tab=semester', label: '成績紀錄' },
          { href: '/credit-planner', label: '學分規劃' },
        ]
      : hasCourseAccount
        ? [
            { href: '/grades?tab=feedback', label: '課堂成績與回饋' },
            { href: '/import?kind=grades', label: '匯入成績' },
          ]
        : [{ href: '/import?kind=grades', label: '匯入成績' }]),
    { href: '/library', label: '圖書館', icon: 'library' },
  ];
  const preferences: PersonalService[] = [
    ...(hasSchoolAccount || hasCourseAccount
      ? [
          {
            href: `/settings?section=assistant#${hasCourseAccount ? 'agent-memory-settings' : 'agent-perception-memory'}`,
            label: '記憶',
          },
        ]
      : []),
    { href: '/settings?section=assistant#agent-perception-settings', label: '持續留意' },
    ...(hasSchoolAccount || hasCourseAccount
      ? [{ href: '/settings?section=assistant', label: '助理權限' }]
      : []),
    ...(hasCourseAccount ? [{ href: '/settings?section=platform', label: '平台服務權限' }] : []),
    ...(hasSchoolAccount ? [{ href: '/settings?section=notifications', label: '通知偏好' }] : []),
    { href: '/settings?section=appearance', label: '外觀與閱讀' },
    { href: '/settings?section=privacy', label: '隱私與資料' },
    { href: '/privacy/manage', label: '個人資料申請與政策', icon: 'profile' },
  ];
  const identityLinks = (
    <div className={styles.identityLinks}>
      <ProfileServiceLink
        service={{
          href: '/student-card',
          label: '數位學生證',
          icon: 'profile',
          accessibilityLabel: hasSchoolAccount ? '數位學生證' : '數位學生證，需學校帳號',
        }}
        navigationSearch={campusSearch}
      />
      <ProfileServiceLink
        service={{ href: '/settings?section=account', label: '學校帳號' }}
        navigationSearch={campusSearch}
      />
    </div>
  );
  let googleRow: { state: string; tone: Tone; action?: ReactNode };
  if (nuni.pendingLogout) googleRow = { state: '正在登出', tone: 'pending' };
  else if (nuni.loading) googleRow = { state: '正在確認…', tone: 'pending' };
  else if (nuni.error) googleRow = { state: '無法確認', tone: 'error' };
  else if (nuni.session) googleRow = { state: '已登入', tone: 'ok' };
  else
    googleRow = {
      state: '未登入',
      tone: 'off',
      action: hasSchoolAccount ? (
        <Link className="btn" href={href(loginHref(profileReturn))}>
          用 Google 登入平台服務
        </Link>
      ) : undefined,
    };
  let schoolRow: { state: string; tone: Tone; action?: ReactNode };
  if (loading) schoolRow = { state: '正在確認…', tone: 'pending' };
  else if (error) schoolRow = { state: '無法確認', tone: 'error' };
  else if (user)
    schoolRow = {
      state: '已登入',
      tone: 'ok',
      action: (
        <Link
          className="btn"
          href={href('/settings?section=account')}
          transitionTypes={['nav-forward']}
        >
          管理學校帳號
        </Link>
      ),
    };
  else if (options.loading) schoolRow = { state: '正在確認登入方式…', tone: 'pending' };
  else if (options.error)
    schoolRow = {
      state: '無法確認登入方式',
      tone: 'error',
      action: (
        <button type="button" className="btn" onClick={options.retry}>
          重新確認
        </button>
      ),
    };
  else if (options.studentId)
    schoolRow = {
      state: '未連線',
      tone: 'off',
      action: (
        <Link className="btn" href={href(schoolLoginHref(profileReturn))}>
          連線學校帳號
        </Link>
      ),
    };
  else if (!selection?.selectedSchoolId) schoolRow = { state: '尚未選擇學校', tone: 'off' };
  else schoolRow = { state: '這個校園尚未開放', tone: 'off' };
  return (
    <SiteShell title="我的">
      <div className={styles.layout}>
        <section
          id="profile-personal"
          className={`${styles.card} ${styles.identityCard}`}
          aria-labelledby="profile-personal-title"
        >
          <h2 id="profile-personal-title" className={styles.srOnly}>
            個人資料
          </h2>
          {loading ? (
            <ProfileSummarySkeleton label="正在確認帳號…" />
          ) : user && !error ? (
            <PersonalProfile
              key={`profile:${user.uid}`}
              user={user}
              navigationSearch={campusSearch}
            >
              {identityLinks}
            </PersonalProfile>
          ) : error ? (
            <div className={styles.summary}>
              {/* Sign-in state is restored when the page loads; reloading is the retry. */}
              <StatusView
                kind="error"
                size="inline"
                headingLevel={3}
                className={styles.state}
                title="暫時無法確認學校帳號"
                description={`${loadFailureCopy(error, { online: navigator.onLine })}。`}
                retryLabel="重新整理"
                onRetry={() => window.location.reload()}
              />
            </div>
          ) : hasCourseAccount ? (
            <section className={styles.summary}>
              <h3>我的公開交流</h3>
              <Link className="btn" href={href('/social')} transitionTypes={['nav-forward']}>
                前往跨校交流
              </Link>
            </section>
          ) : needsSignIn ? (
            <section className={styles.summary}>
              <h3>登入後，查看你的資料</h3>
              <Link className="btn primary" href={href(loginHref(profileReturn))}>
                登入帳號
              </Link>
            </section>
          ) : (
            <p className={styles.currentState} role="status">
              正在確認帳號…
            </p>
          )}
          {(loading || error || !user) && identityLinks}
        </section>
        <section
          className={`${styles.card} ${styles.connectionCard}`}
          aria-labelledby="profile-links-title"
        >
          <h2 id="profile-links-title" className={styles.sectionTitle}>
            連結
          </h2>
          <div className={styles.links}>
            {(
              [
                { href: '/connect', label: '社群與訊息', icon: 'social' },
                { href: '/friends', label: '好友與邀約', icon: 'people' },
                { href: '/dormitory', label: '宿舍服務', icon: 'services' },
                { href: '/dms?inbox=platform', label: '平台私訊', icon: 'people' },
                { href: '/dms?inbox=school', label: '校內私訊', icon: 'people' },
              ] satisfies PersonalService[]
            ).map((service) => (
              <ProfileServiceLink
                key={service.href}
                service={service}
                navigationSearch={campusSearch}
              />
            ))}
          </div>
        </section>
        <section
          id="profile-preferences"
          className={`${styles.card} ${styles.preferencesCard}`}
          aria-labelledby="profile-preferences-title"
        >
          <h2 id="profile-preferences-title" className={styles.sectionTitle}>
            偏好與權限
          </h2>
          <div className={styles.links}>
            {preferences.map((service) => (
              <ProfileServiceLink
                key={service.href}
                service={service}
                navigationSearch={campusSearch}
              />
            ))}
            <ProfileServiceLink
              service={{ href: '/settings', label: '所有設定' }}
              navigationSearch={campusSearch}
            />
          </div>
        </section>
        <section
          className={`${styles.card} ${styles.servicesCard}`}
          aria-labelledby="personal-services"
        >
          <h2 id="personal-services" className={styles.sectionTitle}>
            常用入口
          </h2>
          <div className={styles.links}>
            {services.map((service) => (
              <ProfileServiceLink
                key={service.href}
                service={service}
                navigationSearch={campusSearch}
              />
            ))}
          </div>
        </section>
        <section
          id="profile-connections"
          className={`${styles.section} ${styles.accountsCard}`}
          aria-labelledby="profile-connections-title"
          aria-describedby="profile-connections-note"
        >
          <h2 id="profile-connections-title" className={styles.sectionTitle}>
            帳號與連線
          </h2>
          <p id="profile-connections-note" className={styles.srOnly}>
            兩個帳號目前分別管理：學校帳號查看校務紀錄，{ACCOUNT_TERMS.platformAccount}
            用於平台課程與店家服務。
          </p>
          <ul className={styles.statusList}>
            <StatusRow title={ACCOUNT_TERMS.platformAccount} {...googleRow} />
            <StatusRow title="學校帳號" {...schoolRow} />
          </ul>
          <NuniAccountPanel />
        </section>
        {hasSchoolAccount && user && (
          <div className={styles.socialArea}>
            <MySocialProfile
              key={`social:${user.uid}`}
              uid={user.uid}
              name={user.displayName?.trim() || '我的帳號'}
              navigationSearch={campusSearch}
            />
          </div>
        )}
      </div>
    </SiteShell>
  );
}
