'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalCalendar } from '@/components/calendar/PersonalCalendar';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './calendarScope.module.css';

// 課表與今天已在同一畫面的課務分頁與主要導覽，這裡只區分兩種行事曆。
const DESTINATIONS = [
  { href: '/events', label: '校園活動', description: '公開活動與講座' },
  { href: '/calendar', label: '個人行程', description: '個人行程與課程期限' },
] as const;

function CalendarScopeNavigation() {
  const params = useSearchParams();
  const schoolSearch = useCampusNavigationSearch(params);

  return (
    <nav className={styles.navigation} aria-label="行事曆類型">
      <ul className={styles.destinations}>
        {DESTINATIONS.map(({ href, label, description }) => (
          <li key={href}>
            {href === '/calendar' ? (
              <span className={styles.destination} aria-current="page">
                <span className={styles.label}>{label}</span>
                <span className={styles.description}>{description}</span>
              </span>
            ) : (
              <Link href={campusServiceHref(href, schoolSearch)} className={styles.destination}>
                <span className={styles.label}>{label}</span>
                <span className={styles.description}>{description}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function CalendarPage() {
  return (
    <SiteShell
      title="個人行事曆"
      subtitle="在同一天查看個人行程、作業與測驗期限。每週上課時間在「課表」分頁。"
    >
      <CalendarScopeNavigation />
      <PersonalCalendar />
    </SiteShell>
  );
}
