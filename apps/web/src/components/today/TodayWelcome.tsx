'use client';

import type { Ref } from 'react';
import Link from 'next/link';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { SchoolSelector } from '@/components/SchoolSelector';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { TODAY_SERVICE_SHORTCUTS } from '@campus/shared/src/todayServiceShortcuts';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { loginHref } from '@/lib/navigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import styles from './TodayWelcome.module.css';

function browsingCampusSearch(campusSearch: string): string {
  const source = new URLSearchParams(campusSearch);
  const browsing = new URLSearchParams();
  for (const key of source.keys()) {
    if (key === 'school' || key === 'schoolId' || key === 'campus') {
      const value = source.get(key);
      if (value) browsing.set(key, value);
    }
  }
  return browsing.toString();
}

const shortcutIcons: Record<
  (typeof TODAY_SERVICE_SHORTCUTS)[number]['destination'],
  CampusIconName
> = {
  '/map': 'map',
  '/bus': 'bus',
  '/cafeteria': 'cafeteria',
  '/library': 'library',
};

/**
 * First use and setup. A guest without a school gets one step (choose a
 * school); with a school, a campus overview whose primary action is public
 * services, with the timetable and sign-in offered but never forced.
 */
export function TodayWelcome({
  importHref,
  timetableHref,
  hasTimetable = false,
  needsSchool = false,
  unsigned = true,
  needsCourse = false,
  campusSearch: serviceSearch,
  onSchoolChoose,
  primaryActionRef,
}: {
  importHref: string;
  timetableHref: string;
  hasTimetable?: boolean;
  needsSchool?: boolean;
  unsigned?: boolean;
  needsCourse?: boolean;
  /** Public services follow the browsing campus, independently of the personal timetable. */
  campusSearch?: string;
  onSchoolChoose?: (schoolId: string | null) => void;
  /** Receives focus after a school is chosen here. */
  primaryActionRef?: Ref<HTMLElement>;
}) {
  const selection = useOptionalSelectedSchool();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const showPicker = needsSchool && Boolean(selection);
  const params = new URL(timetableHref, 'https://campus.local').searchParams;
  const campusSearch = serviceSearch ?? buildCampusNavigationSearch(params);
  const login = loginHref(campusServiceHref('/', campusSearch));

  if (unsigned && !needsSchool && !hasTimetable) {
    return (
      <section
        className={styles.welcome + ' ' + styles.overview}
        aria-labelledby="today-welcome-title"
      >
        <div className={styles.intro}>
          <h2
            id="today-welcome-title"
            ref={primaryActionRef as Ref<HTMLHeadingElement>}
            tabIndex={-1}
          >
            {selection?.selectedSchool?.name ?? '校園服務'}
          </h2>
          <p className={styles.lede}>公開的校園服務可以直接使用。</p>
          <div className={styles.actions}>
            <Link href={campusServiceHref('/explore', campusSearch)} className={styles.primary}>
              查看所有校園服務
            </Link>
          </div>
        </div>
        <TodayServiceShortcuts campusSearch={campusSearch} />
        <div className={styles.accountStep}>
          <Link href={importHref}>匯入我的課表</Link>
          <Link href={login}>登入查看作業與通知</Link>
        </div>
      </section>
    );
  }

  const title = needsSchool
    ? unsigned
      ? '選擇你的學校'
      : '選擇課表所屬校園'
    : hasTimetable
      ? '本週課表'
      : '建立第一份課表';

  return (
    <section className={styles.welcome} aria-labelledby="today-welcome-title">
      <div className={styles.intro}>
        <h2 id="today-welcome-title">{title}</h2>
        {showPicker && <SchoolSelector variant="timetable" onChoose={onSchoolChoose} />}
        <div className={styles.actions}>
          {!showPicker && (
            <Link
              ref={primaryActionRef as Ref<HTMLAnchorElement>}
              href={needsSchool || hasTimetable ? timetableHref : importHref}
              className={styles.primary}
            >
              <CampusIcon name={needsSchool || hasTimetable ? 'timetable' : 'import'} size={18} />
              {needsSchool ? '選校園、整理課表' : hasTimetable ? '查看這週課表' : '匯入我的課表'}
            </Link>
          )}
          <Link
            href={
              needsSchool
                ? campusServiceHref('/life', campusSearch)
                : hasTimetable
                  ? importHref
                  : timetableHref
            }
            className={styles.secondary}
          >
            {needsSchool ? '先看生活服務' : hasTimetable ? '更新匯入紀錄' : '手動建立課表'}
          </Link>
        </div>
      </div>
      {unsigned && hasTimetable ? (
        <div className={styles.accountStep}>
          <Link href={login}>登入查看作業與通知</Link>
        </div>
      ) : !unsigned && needsCourse ? (
        <div className={styles.accountStep}>
          <Link href={campusServiceHref('/classroom', campusSearch)}>加入 nuni 課程</Link>
          {tronClassConnectEnabled ? (
            <Link href={campusServiceHref('/tronclass', campusSearch)}>連接 TronClass</Link>
          ) : null}
          <Link href={campusServiceHref('/calendar', campusSearch)}>查看行事曆</Link>
        </div>
      ) : null}
    </section>
  );
}

export function TodayServiceShortcuts({
  campusSearch,
  standalone = false,
}: {
  campusSearch: string;
  standalone?: boolean;
}) {
  const Heading = standalone ? 'h2' : 'h3';
  const directoryHref = campusServiceHref('/life', browsingCampusSearch(campusSearch));
  return (
    <nav
      className={styles.shortcuts + (standalone ? ' ' + styles.standalone : '')}
      aria-label="常用校園服務"
    >
      <div className={styles.shortcutHeading}>
        <Heading>校園服務</Heading>
      </div>
      <Link href={directoryHref} className={styles.directory}>
        <CampusIcon name="services" size={22} />
        <span>全部校園服務</span>
      </Link>
      <div className={styles.shortcutGrid}>
        {TODAY_SERVICE_SHORTCUTS.map((item) => (
          <Link
            key={item.destination}
            href={campusServiceHref(item.destination, campusSearch)}
            className={styles.shortcut}
            aria-label={`${item.label}，${item.detail}`}
          >
            <CampusIcon name={shortcutIcons[item.destination]} size={22} />
            <span>{item.label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
