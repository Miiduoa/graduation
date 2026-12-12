import Link from 'next/link';
import styles from './workbench.module.css';

const TABS = [
  { id: 'courses', label: '課程', href: '/lms-admin' },
  { id: 'members', label: '成員', href: '/lms-admin/members' },
  { id: 'notify', label: '通知', href: '/lms-admin/notify' },
  { id: 'reports', label: '報表', href: '/lms-admin/reports' },
] as const;

export type LmsAdminTab = (typeof TABS)[number]['id'];

/** D12 route tabs: each tab is its own page, the open one carries aria-current. */
export function LmsAdminTabs({ current }: { current: LmsAdminTab }) {
  return (
    <nav aria-label="教學管理分頁" className={styles.tabs}>
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          className={styles.tab}
          aria-current={tab.id === current ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
