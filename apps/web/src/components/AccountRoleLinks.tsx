import Link from 'next/link';
import { ACCOUNT_TERMS, SCHOOL_STAFF_SIGN_IN_PATH } from '@campus/shared/src/accountWork';
import styles from './AccountRoleLinks.module.css';

export function AccountRoleLinks({ showSchool = false }: { showSchool?: boolean }) {
  return (
    <details className={styles.roles} aria-label={ACCOUNT_TERMS.workAccessGuide}>
      <summary className={styles.summary}>
        <strong>{ACCOUNT_TERMS.workAccessGuide}</strong>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
          <path
            d="m9 5 7 7-7 7"
            stroke="currentColor"
            strokeWidth="1.5"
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
            <Link href="/merchant/apply">第一次申請店家進駐</Link>
          </li>
          <li>
            <Link href="/merchant/workspace">查看申請或進入門市</Link>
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
