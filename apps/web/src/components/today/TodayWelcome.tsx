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
  primaryActionRef?: Ref<HTMLAnchorElement>;
}) {
  const selection = useOptionalSelectedSchool();
  const showPicker = needsSchool && Boolean(selection);
  const params = new URL(timetableHref, 'https://campus.local').searchParams;
  const campusSearch = serviceSearch ?? buildCampusNavigationSearch(params);
  const title = needsSchool ? '選擇課表所屬校園' : hasTimetable ? '本週課表' : '建立第一份課表';

  return (
    <section className={styles.welcome} aria-labelledby="today-welcome-title">
      <div className={styles.intro}>
        <h2 id="today-welcome-title">{title}</h2>
        {!needsSchool && !hasTimetable && (
          <p className={styles.lead}>{TODAY_TIMETABLE_SETUP_DETAIL}</p>
        )}
        {showPicker && (
          <SchoolSelector variant="timetable" onChoose={onSchoolChoose} />
        )}
        {(!showPicker || !needsSchool) && (
          <div className={styles.actions}>
            {!showPicker && (
              <Link
                ref={primaryActionRef}
                href={needsSchool || hasTimetable ? timetableHref : importHref}
                className={styles.primary}
              >
                <CampusIcon name={needsSchool || hasTimetable ? 'timetable' : 'import'} size={18} />
                {needsSchool ? '選校園、整理課表' : hasTimetable ? '查看這週課表' : '匯入我的課表'}
              </Link>
            )}
            {/* 還沒選校園時，下方「校園服務」已連到全部服務，不再放第二個入口。 */}
            {!needsSchool && (
              <Link href={hasTimetable ? importHref : timetableHref} className={styles.secondary}>
                {hasTimetable ? '更新匯入紀錄' : '手動建立課表'}
              </Link>
            )}
          </div>
        )}
      </div>
      {unsigned ? (
        <div className={styles.accountStep}>
          <p>課表與公開資訊可先看；作業與通知請登入後查看。</p>
          <Link href={loginHref(campusServiceHref('/', campusSearch))}>登入查看作業與通知</Link>
        </div>
      ) : needsCourse ? (
        <div className={styles.accountStep}>
          <div className={styles.courseActions}>
            <Link href={campusServiceHref('/classroom', campusSearch)}>加入 nuni 課程</Link>
            <Link href={campusServiceHref('/calendar', campusSearch)}>查看行事曆</Link>
          </div>
        </div>
      ) : null}
      <TodayServiceShortcuts campusSearch={campusSearch} />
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
