'use client';

import Link from 'next/link';
import { AccountIdentity } from '@/components/AccountIdentity';
import { AccountRoleLinks } from '@/components/AccountRoleLinks';
import { AccountWorkspaces } from '@/components/AccountWorkspaces';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { useNuniSession } from '@/features/nuni/Session';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { loginHref } from '@/lib/navigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useAppealReviewAssignmentState, useSchoolRoleState } from '@/lib/useSchoolRole';

function WorkChoices() {
  const campus = useCampusBrowseContext();
  const auth = useAuth();
  const nuni = useNuniSession();
  const uid = !auth.loading && !auth.error ? (auth.user?.uid ?? null) : null;
  const role = useSchoolRoleState(uid, campus.schoolId);
  const appeals = useAppealReviewAssignmentState(uid, campus.schoolId, role.role);
  const schoolPending =
    auth.loading || campus.status === 'loading' || role.status === 'loading' || appeals.pending;
  const schoolError = Boolean(auth.error) || campus.status === 'error' || role.status === 'error';
  const session = !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null;
  const href = (path: string) => campusServiceHref(path, campus.schoolSearch);
  const school = {
    schoolRole: role.role,
    appealsAssigned: appeals.assigned,
    switcher: { search: campus.schoolSearch, settled: !schoolPending && !schoolError },
  };

  return (
    <>
      <section aria-labelledby="current-work">
        <h2 id="current-work">目前使用</h2>
        <Link className="btn" href={href('/')}>
          個人空間{campus.schoolName && ` · ${campus.schoolName}`}
        </Link>
      </section>
      {(schoolPending || nuni.loading) && <p role="status">正在確認工作身分…</p>}
      {schoolError && (
        <div role="alert">
          <p>無法確認校方工作身分。</p>
          {role.status === 'error' ? (
            <button className="btn" type="button" onClick={role.retry}>
              重新確認校方身分
            </button>
          ) : (
            <Link className="btn" href={href('/profile')}>
              檢查學校連線
            </Link>
          )}
        </div>
      )}
      {nuni.pendingLogout ? (
        <button className="btn" type="button" onClick={() => void nuni.logout()}>
          重試登出 nuni 帳號
        </button>
      ) : nuni.error ? (
        <div role="alert">
          <p>暫時無法確認 nuni 帳號。</p>
          <button className="btn" type="button" onClick={() => void nuni.refresh()}>
            重新確認帳號
          </button>
        </div>
      ) : (
        !nuni.loading &&
        !session && (
          <Link className="btn" href={loginHref(href('/profile/work'))}>
            登入 nuni 帳號查看工作區
          </Link>
        )
      )}
      {session ? (
        <AccountIdentity
          context={session.context}
          accountId={session.platformAccountId}
          variant="home"
          isPlatformOperator={session.isPlatformOperator === true}
          schools={session.schoolRoles}
          {...school}
        />
      ) : (
        uid &&
        !nuni.pendingLogout && (
          <AccountWorkspaces
            data={null}
            loading={false}
            isPlatformOperator={false}
            onRetry={role.retry}
            {...school}
            switcher={{ ...school.switcher, settled: false }}
          />
        )
      )}
      <AccountRoleLinks showSchool />
    </>
  );
}

export default function WorkPage() {
  return (
    <SiteShell title="切換工作" showAcademicNavigation={false}>
      <WorkChoices />
    </SiteShell>
  );
}
