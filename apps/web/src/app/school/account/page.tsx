'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ACCOUNT_TERMS,
  SCHOOL_STAFF_SIGN_IN_PATH,
  schoolWorkLinks,
} from '@campus/shared/src/accountWork';
import { AccountIdentity } from '@/components/AccountIdentity';
import { AccountRoleLinks } from '@/components/AccountRoleLinks';
import { AccountWorkspaces } from '@/components/AccountWorkspaces';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import { useAppealReviewAssignment, useSchoolRole } from '@/lib/useSchoolRole';
import { logoutSchoolAccount, readSchoolAccountSession, type SchoolAccountSession } from '../../auth/account/legacyLogin';
import styles from '../../auth/account/accountEntry.module.css';

/** 登入 nuni 帳號後回首頁，「我的工作」在那裡依帳號資格顯示。 */
const NUNI_SIGN_IN_HREF = loginHref('/');

/**
 * 校方帳號（campus-account）本身不帶任何工作資格。「我的工作」沿用首頁同一套伺服器證據：
 * nuni 帳號確認授課、店家與平台管理；學校連線的本校成員角色確認課務申訴與校園公告。
 * 兩者都沒有時只說明取得途徑，不推測工作。
 */
function SchoolAccountWork() {
  const { user, loading: schoolConnectionLoading } = useAuth();
  const nuni = useNuniSession();
  const selection = useOptionalSelectedSchool();
  const uid = user?.uid ?? null;
  const schoolId = selection?.selectedSchoolId ?? null;
  const role = useSchoolRole(uid ?? undefined, schoolId);
  // 校方工作只看目前選定學校、已確認的本校成員角色；沒有學校連線時不推測。
  const schoolRole = uid ? role : null;
  const appealsAssigned = useAppealReviewAssignment(uid, schoolId, schoolRole);
  const nuniSession =
    nuni.session && !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null;
  const hasSchoolWork = schoolWorkLinks(schoolRole, { appealsAssigned }).length > 0;
  return (
    <>
      {nuniSession ? (
        <AccountIdentity
          context={nuniSession.context}
          accountId={nuniSession.platformAccountId}
          variant="home"
          isPlatformOperator={nuniSession.isPlatformOperator === true}
          schoolRole={schoolRole}
          appealsAssigned={appealsAssigned}
        />
      ) : !nuni.loading && hasSchoolWork ? (
        <AccountWorkspaces
          data={{
            teaching: { status: 'ok', items: [] },
            stores: { status: 'ok', items: [] },
            applications: { status: 'ok', items: [] },
          }}
          isPlatformOperator={false}
          loading={false}
          schoolRole={schoolRole}
          appealsAssigned={appealsAssigned}
          onRetry={() => undefined}
        />
      ) : null}
      {!schoolConnectionLoading && !uid && (
        <section aria-labelledby="school-account-connection">
          <h2 id="school-account-connection" className={styles.school}>校方工作</h2>
          <p className={styles.note}>
            課務申訴與校園公告等校方工作，依{ACCOUNT_TERMS.schoolConnection}確認本校成員資格；只登入校方帳號不會開啟這些工作。
          </p>
          <Link className="btn" href={SCHOOL_STAFF_SIGN_IN_PATH}>校方人員登入</Link>
        </section>
      )}
      <section aria-labelledby="school-account-nuni">
        <h2 id="school-account-nuni" className={styles.school}>{ACCOUNT_TERMS.platformAccount}</h2>
        {nuni.loading ? (
          <p className={styles.note} role="status">正在確認 {ACCOUNT_TERMS.platformAccount}…</p>
        ) : nuni.pendingLogout ? (
          <>
            <p className={styles.error} role="alert">{ACCOUNT_TERMS.platformAccount}上次登出尚未完成。</p>
            <button type="button" className="btn" onClick={() => void nuni.logout()}>
              重試登出 {ACCOUNT_TERMS.platformAccount}
            </button>
          </>
        ) : nuni.error ? (
          <>
            <p className={styles.error} role="alert">暫時無法確認 {ACCOUNT_TERMS.platformAccount}。</p>
            <button type="button" className="btn" onClick={() => void nuni.refresh()}>
              重新確認 {ACCOUNT_TERMS.platformAccount}
            </button>
          </>
        ) : nuniSession ? (
          <p className={styles.note}>
            已登入 {ACCOUNT_TERMS.platformAccount}。授課、店家與平台管理工作依這個帳號確認；它和校方帳號分開管理。
          </p>
        ) : (
          <>
            <p className={styles.note}>
              授課、店家與平台管理工作依 {ACCOUNT_TERMS.platformAccount}確認。{ACCOUNT_TERMS.platformAccountHint}它和校方帳號分開管理，登入後不會合併。
            </p>
            <Link className="btn primary" href={NUNI_SIGN_IN_HREF}>{ACCOUNT_TERMS.platformAccountSignIn}</Link>
          </>
        )}
      </section>
      <AccountRoleLinks />
    </>
  );
}

type AccountState =
  | { status: 'loading' | 'signed-out' | 'ending' }
  | { status: 'active' | 'pending'; session: SchoolAccountSession }
  | { status: 'error'; message: string };

export default function SchoolAccountPage() {
  const [state, setState] = useState<AccountState>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void readSchoolAccountSession(request.signal).then((session) => {
      if (!request.signal.aborted) setState(session ? { status: session.status, session } : { status: 'signed-out' });
    }).catch(() => {
      if (!request.signal.aborted) setState({ status: 'error', message: '目前無法確認校方帳號，請重新查詢。' });
    });
    return () => request.abort();
  }, [revision]);

  async function logout() {
    if (state.status !== 'active' && state.status !== 'pending') return;
    setState({ status: 'ending' });
    try {
      await logoutSchoolAccount(state.session);
      setState({ status: 'signed-out' });
    } catch {
      setState({ status: 'error', message: '尚未確認登出結果，請重新查詢帳號狀態。' });
    }
  }

  return (
    <main className={styles.main}>
      <h1 className={styles.title}>校方帳號</h1>
      {state.status === 'active' && (
        <>
          <h2 className={styles.school}>已登入校方帳號</h2>
          <p className={styles.note}>在學校資訊選擇所屬學校，可查看官網與聯絡方式。承辦業務與授課權限請向校內負責單位確認。</p>
          <Link className="btn primary" href="/school-info">查看學校資訊與官網</Link>
          <button type="button" className="btn" onClick={() => void logout()}>登出或切換校方帳號</button>
          <SchoolAccountWork />
        </>
      )}
      {state.status === 'pending' && (
        <>
          <p role="alert" className={styles.error}>上次登出尚未完成。請先完成登出，再切換校方帳號。</p>
          <button type="button" className="btn" onClick={() => void logout()}>重試登出校方帳號</button>
        </>
      )}
      {state.status === 'signed-out' && (
        <>
          <p className={styles.note}>目前未登入校方帳號。</p>
          <Link className="btn primary" href="/auth/account?method=school">使用校方帳號登入</Link>
        </>
      )}
      {state.status === 'error' && (
        <>
          <p className={styles.error} role="alert">{state.message}</p>
          <button type="button" className="btn" onClick={() => {
            setState({ status: 'loading' });
            setRevision((value) => value + 1);
          }}>重新查詢</button>
        </>
      )}
      {(state.status === 'loading' || state.status === 'ending') && (
        <p className={styles.note} role="status">{state.status === 'loading' ? '正在確認校方帳號…' : '正在登出校方帳號…'}</p>
      )}
    </main>
  );
}
