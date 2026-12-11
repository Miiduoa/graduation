'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { ServiceIcon, type ServiceIconName } from '@/components/services/ServiceWorkspace';
import { NuniAccountPanel } from '@/components/NuniAccountPanel';
import { Skeleton, SkeletonAvatar } from '@/components/ui/Skeleton';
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

// Bones sit inside real line boxes, so each row keeps its final height.
const INLINE_BONE = { display: 'inline-block', verticalAlign: 'middle' } as const;

/** The summary card's final shape, so the account and profile reads resolve without a jump. */
function ProfileSummarySkeleton({ label }: { label: string }) {
  return (
    <div className={styles.summary} role="status">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.identity} aria-hidden="true">
        <SkeletonAvatar size={52} />
        <span className={styles.skeletonText}>
          <Skeleton width="30%" height="12px" />
          <Skeleton width="55%" height="24px" />
          <Skeleton width="45%" height="12px" />
        </span>
        <Skeleton width="128px" height="44px" />
      </div>
      <dl className={styles.details} aria-hidden="true">
        {DETAIL_LABELS.map((detail) => (
          <div key={detail}>
            <dt>
              <Skeleton width="36px" height="12px" style={INLINE_BONE} />
            </dt>
            <dd>
              <Skeleton width="60%" height="14px" style={INLINE_BONE} />
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.note} aria-hidden="true">
        <Skeleton width="85%" height="12px" style={INLINE_BONE} />
      </p>
    </div>
  );
}

function PersonalProfile({ user, navigationSearch }: { user: User; navigationSearch: string }) {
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

  if (state.status === 'loading') return <ProfileSummarySkeleton label="正在讀取個人資料…" />;
  if (state.status === 'error')
    return (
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
    <section className={styles.summary} aria-label="帳號資料">
      <div className={styles.identity}>
        <span className={styles.avatar} aria-hidden="true">
          {Array.from(displayName)[0]}
        </span>
        <div className={styles.identityText}>
          <h3>{displayName}</h3>
          {user.email && <p className={styles.email}>{user.email}</p>}
        </div>
        <Link
          href={campusServiceHref('/settings?section=account', navigationSearch)}
          className="btn"
          transitionTypes={['nav-forward']}
        >
          編輯個人資料
        </Link>
      </div>
      {!profile && <p className={styles.currentState}>尚未填寫個人資料</p>}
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
    </section>
  );
}

type PersonalService = { href: string; label: string; icon?: ServiceIconName };

function ChevronGlyph() { return <ServiceIcon name="arrow" />; }

function PersonalServiceLink({ service, navigationSearch }: { service: PersonalService; navigationSearch: string }) {
  return (
    <Link
      href={campusServiceHref(service.href, navigationSearch)}
      className={styles.service}
      transitionTypes={['nav-forward']}
    >
      <ServiceIcon name={service.icon ?? 'services'} />
      <span className={styles.serviceName}>{service.label}</span>
      <ChevronGlyph />
    </Link>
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
  const options = useSignInOptions(selection?.selectedSchoolId, !selection || !selection.loading, 'school');
  const hasCourseAccount = !nuni.loading && !nuni.pendingLogout && !nuni.error && !!nuni.session;
  const hasSchoolAccount = !loading && !error && !!user;
  const needsSignIn = !loading && !user && !nuni.loading && !nuni.session && !nuni.error && !nuni.pendingLogout;
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const services: PersonalService[] = [
    { href: '/timetable', label: '我的課表', icon: 'timetable' },
    ...(tronClassConnectEnabled ? [{ href: '/tronclass', label: '連接 TronClass' }] : []),
    { href: '/events?saved=1', label: '收藏的活動', icon: 'calendar' },
    ...(hasSchoolAccount ? [
      { href: '/community/me', label: '我的社群頁' },
      { href: '/grades?tab=semester', label: '成績紀錄' },
      { href: '/credit-planner', label: '學分規劃' },
    ] : hasCourseAccount ? [
      { href: '/grades?tab=feedback', label: '課堂成績與回饋' },
      { href: '/import?kind=grades', label: '匯入成績' },
    ] : [
      { href: '/import?kind=grades', label: '匯入成績' },
    ]),
    { href: '/library', label: '圖書館', icon: 'library' },
  ];
  const preferences: PersonalService[] = [
    ...(hasSchoolAccount || hasCourseAccount ? [
      { href: '/settings?section=assistant', label: '助理權限' },
    ] : []),
    ...(hasCourseAccount ? [
      { href: '/settings?section=platform', label: '平台服務權限' },
    ] : []),
    ...(hasSchoolAccount ? [
      { href: '/settings?section=notifications', label: '通知偏好' },
    ] : []),
    { href: '/settings?section=appearance', label: '外觀與閱讀' },
    { href: '/settings?section=privacy', label: '隱私與資料' },
    { href: '/privacy/manage', label: '個人資料申請與政策', icon: 'profile' },
  ];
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
        <div className={styles.accountStack}>
          <section id="profile-personal" className={styles.section} aria-labelledby="profile-personal-title">
            <h2 id="profile-personal-title" className={styles.srOnly}>個人資料</h2>
            {loading ? (
              <ProfileSummarySkeleton label="正在確認帳號…" />
            ) : user ? (
              <>
                <PersonalProfile key={`profile:${user.uid}`} user={user} navigationSearch={campusSearch} />
                <MySocialProfile key={`social:${user.uid}`} uid={user.uid} name={user.displayName?.trim() || '我的帳號'} navigationSearch={campusSearch} />
              </>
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
                <Link className="btn primary" href={href(loginHref(profileReturn))}>登入帳號</Link>
              </section>
            ) : (
              <p className={styles.currentState} role="status">正在確認帳號…</p>
            )}
          </section>
          <Link
            href={href('/student-card')}
            className={styles.studentCard}
            transitionTypes={['nav-forward']}
            aria-label={hasSchoolAccount ? '數位學生證' : '數位學生證，需學校帳號'}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
              <rect x="2" y="5" width="20" height="14" rx="3" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="8" cy="10" r="1.5" fill="currentColor" />
              <path
                d="M5.5 15c0-3 5-3 5 0M14 10h4M14 14h4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <strong>數位學生證</strong>
            <span className={styles.cardAction}>{hasSchoolAccount ? '開啟卡片' : ''}</span>
            <ChevronGlyph />
          </Link>
          <section
            id="profile-connections"
            className={styles.section}
            aria-labelledby="profile-connections-title"
            aria-describedby="profile-connections-note"
          >
            <h2 id="profile-connections-title" className={styles.sectionTitle}>帳號與連線</h2>
            <p id="profile-connections-note" className={styles.srOnly}>
              兩個帳號目前分別管理：學校帳號查看校務紀錄，{ACCOUNT_TERMS.platformAccount}用於平台課程與店家服務。
            </p>
            <ul className={styles.statusList}>
              <StatusRow title={ACCOUNT_TERMS.platformAccount} {...googleRow} />
              <StatusRow title="學校帳號" {...schoolRow} />
            </ul>
            <NuniAccountPanel />
          </section>
        </div>
        <div className={styles.sideStack}>
          <section className={styles.section} aria-labelledby="profile-services-title">
            <h2 id="profile-services-title" className={styles.sectionTitle}>服務</h2>
            <div className={styles.links}>
              {([
                { href: '/services', label: '全部服務', icon: 'services' },
                { href: '/dms?inbox=platform', label: '平台私訊', icon: 'people' },
                { href: '/dms?inbox=school', label: '校內私訊', icon: 'people' },
                { href: '/friends', label: '好友與邀約', icon: 'people' },
                { href: '/explore', label: '探索', icon: 'search' },
                { href: '/life', label: '校園生活', icon: 'map' },
                { href: '/connect', label: '社群與交流', icon: 'people' },
              ] satisfies PersonalService[]).map((service) => <PersonalServiceLink key={service.href} service={service} navigationSearch={campusSearch} />)}
            </div>
          </section>
          <section id="profile-preferences" className={styles.section} aria-labelledby="profile-preferences-title">
            <h2 id="profile-preferences-title" className={styles.sectionTitle}>偏好與權限</h2>
            <div className={styles.links}>
              {preferences.map((service) => <PersonalServiceLink key={service.href} service={service} navigationSearch={campusSearch} />)}
              <PersonalServiceLink service={{ href: '/settings', label: '所有設定' }} navigationSearch={campusSearch} />
            </div>
          </section>
          <section className={styles.section} aria-labelledby="personal-services">
            <h2 id="personal-services" className={styles.sectionTitle}>常用入口</h2>
            <div className={styles.links}>
              {services.map((service) => <PersonalServiceLink key={service.href} service={service} navigationSearch={campusSearch} />)}
            </div>
          </section>
        </div>
      </div>
    </SiteShell>
  );
}
