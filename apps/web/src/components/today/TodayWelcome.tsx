'use client';

import type { Ref } from 'react';
import Link from 'next/link';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { SchoolSelector } from '@/components/SchoolSelector';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import {
  TODAY_SERVICE_SHORTCUTS,
  TODAY_TIMETABLE_SETUP_DETAIL,
} from '@campus/shared/src/todayServiceShortcuts';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { loginHref } from '@/lib/navigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import styles from './TodayWelcome.module.css';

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
        {!needsSchool && !hasTimetable && (
          <p className={styles.lead}>{TODAY_TIMETABLE_SETUP_DETAIL}</p>
        )}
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

/**
 * The four everyday campus services. Searching lives in the header's single
 * 「搜尋與所有服務」 entrance; this list only links onward to the full directory.
 */
export function TodayServiceShortcuts({
  campusSearch,
  standalone = false,
  headingLevel,
}: {
  campusSearch: string;
  standalone?: boolean;
  headingLevel?: 'h2' | 'h3';
}) {
  const Heading = headingLevel ?? (standalone ? 'h2' : 'h3');
  return (
    <div className={styles.shortcuts + (standalone ? ' ' + styles.standalone : '')}>
      <div className={styles.shortcutHeading}>
        <Heading>校園服務</Heading>
        <Link
          // 只帶瀏覽校園，不把其他頁面的篩選或關鍵字帶進服務目錄。
          href={campusServiceHref(
            '/life',
            buildCampusNavigationSearch(new URLSearchParams(campusSearch)),
          )}
          className={styles.directoryLink}
        >
          全部校園服務
          <CampusIcon name="arrow" size={16} />
        </Link>
      </div>
      {/* 導覽區只列四個常用服務；「全部校園服務」是通往目錄的連結，不算在內。 */}
      <nav className={styles.shortcutGrid} aria-label="常用校園服務">
        {TODAY_SERVICE_SHORTCUTS.map((item) => (
          <Link
            key={item.destination}
            href={campusServiceHref(item.destination, campusSearch)}
            className={styles.shortcut}
            aria-label={`${item.label}，${item.detail}`}
          >
            <span className={styles.shortcutIcon}>
              <CampusIcon name={shortcutIcons[item.destination]} size={20} />
            </span>
            <span className={styles.shortcutText}>
              <strong>{item.label}</strong>
              <small>{item.detail}</small>
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
