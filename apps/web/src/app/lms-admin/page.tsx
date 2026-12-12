'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { RequireAdmin } from '@/components/RequireAdmin';
import { CampusIcon } from '@/components/CampusIcon';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { AdminTable } from './AdminTable';
import styles from './workbench.module.css';

const groups = [
  [
    '課程與單元',
    [
      ['/lms-admin/courses', '課程列表'],
      ['/lms-admin/members', '課程成員'],
      ['/lms-admin/role-matrix', '課程角色與權限'],
      ['/lms-admin/bulk-import', '課程成員批次匯入'],
      ['/lms-admin/dashboard', '學習活動與預警'],
    ],
  ],
  [
    '紀錄與匯出',
    [
      ['/lms-admin/audit', '操作紀錄'],
      ['/lms-admin/export-jobs', '匯出工作'],
      ['/lms-admin/push-logs', '通知紀錄'],
      ['/lms-admin/notify', '發送課程通知'],
      ['/lms-admin/reports', '成績統計與 CSV 匯出'],
    ],
  ],
  [
    '教學工具',
    [
      ['/lms-admin/wave5', '行事曆、問卷、小組與徽章'],
      ['/lms-admin/wave6', '教學工具、直播與工作量'],
      ['/lms-admin/ai-compliance', '資料處理與保留設定'],
    ],
  ],
] as const;

export default function AdminHomePage() {
  return (
    <RequireAdmin>
      <Directory />
    </RequireAdmin>
  );
}

function Directory() {
  const campus = useCampusNavigationSearch(useSearchParams());
  return (
    <>
      <AdminTable kind="term" />
      <div className={styles.groups}>
        {groups.map(([title, pages]) => (
          <section className={styles.panel} key={title}>
            <h2>{title}</h2>
            <ul className={styles.directory}>
              {pages.map(([href, label]) => (
                <li key={href}>
                  <Link href={campusServiceHref(href, campus)} prefetch={false}>
                    {label}
                    <CampusIcon name="chevron" size={18} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
