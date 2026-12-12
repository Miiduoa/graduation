import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import {
  IDENTITY_LOOKUP_FAILED_COPY,
  IDENTITY_LOOKUP_FAILED_HINT,
  IDENTITY_RETRY_COPY,
  type AccountIdentity,
  type StoreIdentity,
  type TeachingIdentity,
} from '@/lib/accountIdentity';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { merchantApplicationsHref } from '@/lib/merchantWorkspaceNavigation';
import { ADMIN_ANNOUNCEMENTS_HREF } from '@/lib/adminNav';
import { schoolAdminHref, schoolRoleLabel, type SchoolRole } from '@/lib/schoolRoles';
import {
  ACCOUNT_TERMS,
  PLATFORM_ADMIN_LABEL,
  schoolWorkLinks,
} from '@campus/shared/src/accountWork';
import styles from './AccountWorkspaces.module.css';

export type WorkSwitcher = { search: string; settled: boolean };

type Props = {
  switcher?: WorkSwitcher;
  data: AccountIdentity | null;
  loading: boolean;
  isPlatformOperator: boolean;
  /** Schools where this account was made an administrator or staff member. */
  schools?: SchoolRole[];
  includeTeaching?: boolean;
  attempted?: boolean;
  /** 目前選定學校、已確認的本校成員角色；只決定入口，目的頁仍會重新核對。 */
  schoolRole?: string | null;
  /** 伺服器確認此帳號在本校有授課指派；課務申訴入口與伺服器授權同條件。 */
  appealsAssigned?: boolean;
  onRetry: () => void;
};

const SCHOOL_WORK_HREF = { appeals: '/teacher', announcements: ADMIN_ANNOUNCEMENTS_HREF } as const;

/** Work destinations come from confirmed memberships, never a self-selected role. */
export function AccountWorkspaces({
  data,
  loading,
  isPlatformOperator,
  schools = [],
  includeTeaching = true,
  attempted = false,
  schoolRole = null,
  appealsAssigned = false,
  onRetry,
  switcher,
}: Props) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const teaching = includeTeaching && data?.teaching.status === 'ok' ? data.teaching.items : [];
  const stores = data?.stores.status === 'ok' ? data.stores.items : [];
  const applications = data?.applications.status === 'ok' ? data.applications.items : [];
  const failed =
    (includeTeaching && data?.teaching.status === 'error') ||
    data?.stores.status === 'error' ||
    data?.applications.status === 'error';
  const hasMerchantWork = stores.length > 0 || applications.length > 0;
  const school = schoolWorkLinks(schoolRole, { appealsAssigned });
  const hasWork =
    teaching.length > 0 ||
    hasMerchantWork ||
    school.length > 0 ||
    isPlatformOperator ||
    schools.length > 0;
  const teachingLink = (course: TeachingIdentity) => (
    <li key={course.id}>
      <Link href={course.href}>
        <span>{course.name}</span>
        <span className={styles.meta}>{course.role}</span>
      </Link>
    </li>
  );
  const storeLink = (store: StoreIdentity) => (
    <li key={`${store.tenantId}:${store.locationId}`}>
      <Link href={store.href}>
        <span>
          {store.name}／{store.locationName}
        </span>
        <span className={styles.meta}>
          {store.campus} · {store.status}
        </span>
      </Link>
    </li>
  );
  useEffect(() => {
    if (!loading && !failed && restoreFocus.current) {
      restoreFocus.current = false;
      heading.current?.focus();
    }
  }, [loading, failed]);

  // Students with no additional responsibilities keep their daily work first.
  // A failed lookup is an unknown result and must retain a recovery action.
  if (!hasWork && !failed && !attempted && !switcher?.settled) return null;

  return (
    <section
      className={styles.workspaces}
      aria-labelledby={headingId}
      aria-busy={loading}
      onBlurCapture={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node))
          restoreFocus.current = false;
      }}
    >
      <div className={styles.heading}>
        <h2 id={headingId} ref={heading} tabIndex={-1}>
          {switcher ? '工作區' : ACCOUNT_TERMS.workSection}
        </h2>
      </div>
      {loading && switcher && <p role="status">正在讀取工作區…</p>}
      {!loading && !failed && !hasWork && (!switcher || switcher.settled) && (
        <p role="status">{switcher ? '目前沒有其他可切換的工作區。' : '工作身分已確認，請繼續查看下方今天的安排。'}</p>
      )}
      <div
        className={styles.grid}
        inert={loading}
        onClickCapture={(event) => {
          if (loading) event.preventDefault();
        }}
      >
        {teaching.length > 0 && (
          <section className={styles.group} aria-label="教學工作">
            <h3>授課與協作</h3>
            <ul>{teaching.slice(0, 2).map(teachingLink)}</ul>
            {teaching.length > 2 && (
              <details>
                <summary className={styles.more}>其他授課課程（{teaching.length - 2}）</summary>
                <ul>{teaching.slice(2).map(teachingLink)}</ul>
              </details>
            )}
          </section>
        )}
        {hasMerchantWork && (
          <section className={styles.group} aria-label="門市工作">
            <h3>門市工作</h3>
            <p className={styles.meta}>
              {stores.length > 0 ? `${stores.length} 間已授權門市` : '進駐申請'}
              {stores.length > 0 && applications.length > 0
                ? ` · ${applications.length} 筆申請`
                : ''}
            </p>
            <Link className={styles.action} href="/merchant/workspace">
              {data?.merchantNextStep?.title ?? '確認門市與申請'} →
            </Link>
            <p>
              {data?.merchantNextStep?.description ??
                '部分店家資料尚未確認，請進入工作台重新讀取。'}
            </p>
            {stores.length > 0 && <ul>{stores.slice(0, 2).map(storeLink)}</ul>}
            {stores.length > 2 && (
              <details>
                <summary className={styles.more}>其他門市（{stores.length - 2}）</summary>
                <ul>{stores.slice(2).map(storeLink)}</ul>
              </details>
            )}
            {applications.length > 0 && (
              <Link className={styles.action} href={merchantApplicationsHref}>
                查看申請進度（{applications.length}）
              </Link>
            )}
          </section>
        )}
        {school.length > 0 && (
          <section className={styles.group} aria-label="校方工作">
            <h3>校方工作</h3>
            <ul>
              {schoolRole === 'admin' && (
                <li><Link href={campusServiceHref('/admin/course-verifications', switcher?.search ?? '')}>
                  <span>課程認證</span><span className={styles.meta}>審核本校課程群組</span>
                </Link></li>
              )}
              {switcher && appealsAssigned && (
                <li><Link href={campusServiceHref('/teacher', switcher.search)}>今天的教學</Link></li>
              )}
              {school.map((link) => (
                <li key={link.id}>
                  <Link href={switcher
                    ? campusServiceHref(link.id === 'appeals' ? '/teacher/appeals' : SCHOOL_WORK_HREF[link.id], switcher.search)
                    : SCHOOL_WORK_HREF[link.id]}>
                    <span>{link.label}</span>
                    <span className={styles.meta}>{link.detail}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {schools.length > 0 && (
          <section className={styles.group} aria-label="學校管理工作">
            <h3>學校管理工作</h3>
            <ul>
              {schools.map((item) => (
                <li key={item.tenantId}>
                  <Link href={schoolAdminHref(schools.length > 1 ? item.tenantId : null)}>
                    <span>{item.schoolName}</span>
                    <span className={styles.meta}>{schoolRoleLabel(item.role)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {isPlatformOperator && (
          <section className={styles.group} aria-label={PLATFORM_ADMIN_LABEL}>
            <h3>{PLATFORM_ADMIN_LABEL}</h3>
            <Link className={styles.action} href="/admin">
              開啟{PLATFORM_ADMIN_LABEL} →
            </Link>
          </section>
        )}
      </div>
      {failed && (
        <div className={styles.recovery} role="alert">
          <div>
            <p>{IDENTITY_LOOKUP_FAILED_COPY}</p>
            <p className={styles.meta}>{IDENTITY_LOOKUP_FAILED_HINT}</p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={(event) => {
              restoreFocus.current = document.activeElement === event.currentTarget;
              onRetry();
            }}
            disabled={loading}
          >
            {loading ? '確認中…' : IDENTITY_RETRY_COPY}
          </button>
        </div>
      )}
    </section>
  );
}
