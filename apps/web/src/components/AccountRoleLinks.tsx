import Link from 'next/link';
import { ACCOUNT_TERMS, SCHOOL_STAFF_SIGN_IN_PATH } from '@campus/shared/src/accountWork';
import { merchantLocationsHref } from '@/lib/merchantWorkspaceNavigation';
import styles from './AccountRoleLinks.module.css';

export function AccountRoleLinks({ showSchool = false }: { showSchool?: boolean }) {
  return (
    <details className={styles.roles} aria-label={ACCOUNT_TERMS.workAccessGuide}>
      <summary className={styles.summary}>
        <strong>{ACCOUNT_TERMS.workAccessGuide}</strong>
        <svg
          viewBox="0 0 20 20"
          width="18"
          height="18"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="m5.5 7.75 4.5 4.5 4.5-4.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </summary>
      <nav aria-label="身分與工作入口">
        <ul>
          <li>
            <Link href="/classroom">學生與教師進入課程</Link>
          </li>
          <li>
            <Link href="/merchant/start">在 nuni 開店</Link>
          </li>
          <li>
            <Link href="/merchant/apply">第一次申請店家進駐</Link>
          </li>
          <li>
            <Link href={merchantLocationsHref}>查看申請或進入門市</Link>
          </li>
          {showSchool && (
            <li>
              <Link href={SCHOOL_STAFF_SIGN_IN_PATH}>校方人員登入</Link>
            </li>
          )}
          <li>
            <Link href="/admin/login">平台管理員登入</Link>
          </li>
        </ul>
      </nav>
    </details>
  );
}
