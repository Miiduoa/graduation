'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useSignInOptions } from '@/lib/signInOptions';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { campusLoginDestination } from '@/lib/accountDestination';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import { SchoolScopePlaceholder } from './SchoolScopePlaceholder';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { useTronClassLinked } from './SchoolSessionNotice';
import { useTronClassSignIn } from './TronClassSignedIn';
import styles from '@/components/academic/academic.module.css';

export const SCHOOL_FEATURE_CLOSED_COPY = '這個功能還沒接通';
export const SCHOOL_ACCOUNT_REQUIRED_COPY = '這個功能要用 TronClass 登入才能用';
// TronClass 登入只換掉 TronClass 那一邊的身分，不會動到 nuni 帳號；課表另外記在這台瀏覽器
export const SWITCH_TO_SCHOOL_COPY =
  `改用 TronClass 登入不會登出你的 ${ACCOUNT_TERMS.platformAccount}，這台瀏覽器上的課表也會留著。`;

/**
 * 申訴、找人、空堂邀約、老師工作台這些要 TronClass 身分的功能。TronClass 登入後
 * 由 TronClassSchoolSessionBridge 換成登入身分。兩種登入都沒開時才說功能還沒接通。
 */
export function SchoolAccountRequired({
  returnUrl,
  alternative,
  headingLevel = 2,
}: {
  returnUrl: string;
  /** Optional fallback line; omit it when the page has nothing more to say. */
  alternative?: string;
  headingLevel?: 2 | 3;
}) {
  const nuni = useOptionalNuniSession();
  const selection = useOptionalSelectedSchool();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const schoolReady = !selection || (
    !selection.loading && selection.catalogStatus === 'ready' && Boolean(selection.selectedSchoolId)
  );
  const options = useSignInOptions(selection?.selectedSchoolId ?? null, schoolReady, 'school');
  const destination = campusServiceHref(returnUrl, campusSearch);
  const google = !!nuni?.session;
  const tronClass = useTronClassLinked(
    nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null,
  );
  // The bridge also knows the TronClass sign-in when this subtree has no session context.
  const tronClassSignIn = useTronClassSignIn();
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  if (selection && !schoolReady) return <SchoolScopePlaceholder />;
  // TronClass is already linked; the school session is still syncing or failed
  // to sync. Never tell this user to sign in or connect TronClass again.
  if (tronClass.linked || tronClassSignIn.linked) {
    // Either source may be the one that holds the bridge state for this session.
    const status = tronClass.status ?? tronClassSignIn.status;
    const message = tronClass.message || tronClassSignIn.message;
    const retry = tronClass.retry ?? tronClassSignIn.retry;
    const failed = status === 'error' || status === 'unverified' || (status === 'idle' && Boolean(retry));
    return (
      <section className={styles.panel} aria-label="校園身分同步">
        <Heading>TronClass 已登入</Heading>
        <p className={styles.notice} role="status">
          {failed && message ? message : '校園身分同步中，完成後就能使用這個功能。'}
        </p>
        {failed && retry ? (
          <button type="button" className="btn primary" onClick={retry}>重新確認校園身分</button>
        ) : null}
      </section>
    );
  }
  if (options.loading) {
    return (
      <section className={styles.panel} aria-label="需要 TronClass 帳號">
        <p className={styles.notice} role="status">
          正在確認這項功能…
        </p>
      </section>
    );
  }
  if (options.error) {
    return (
      <section className={styles.panel} role="alert">
        <Heading>暫時無法確認學校服務</Heading>
        <p className={styles.notice}>沒有取得登入服務的回應，還不能確認這項功能是否開放。</p>
        <button type="button" className="btn" onClick={options.retry}>重新確認</button>
      </section>
    );
  }
  if (options.campusAccountLogin) {
    const platformSession = nuni && !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null;
    // 已登入 nuni 卻沒有學校身分：帳號還沒連 TronClass，或連線需要重新確認，都在 TronClass 頁處理。
    const schoolId = selection?.selectedSchoolId ?? 'pu';
    const href = platformSession
      ? `/tronclass?${new URLSearchParams({ campus: schoolId })}`
      : `/auth/platform/campus?${new URLSearchParams({
        returnUrl: campusLoginDestination(destination),
        school: schoolId,
      })}`;
    return (
      <section className={styles.panel} aria-label="需要 TronClass 帳號">
        <Heading>{SCHOOL_ACCOUNT_REQUIRED_COPY}</Heading>
        <Link className="btn primary" href={href}>
          {platformSession ? '連接 TronClass' : '使用 TronClass 登入'}
        </Link>
      </section>
    );
  }
  if (!options.studentId) {
    return (
      <section className={styles.panel} aria-label="功能還沒接通">
        <Heading>{SCHOOL_FEATURE_CLOSED_COPY}</Heading>
        {alternative ? <p className={styles.notice}>{alternative}</p> : null}
      </section>
    );
  }
  return (
    <section className={styles.panel} aria-label="需要 TronClass 帳號">
      <Heading>{SCHOOL_ACCOUNT_REQUIRED_COPY}</Heading>
      {google && <p className={styles.notice}>{SWITCH_TO_SCHOOL_COPY}</p>}
      <Link className="btn primary" href={schoolLoginHref(destination)}>
        {google ? '改用 TronClass 登入' : '用 TronClass 登入'}
      </Link>
    </section>
  );
}
