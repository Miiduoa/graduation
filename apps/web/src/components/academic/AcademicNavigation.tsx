'use client';

import {
  useSchoolLmsReadonlyEnabled,
  useTronClassIntegrationEnabled,
} from '@/components/SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef } from 'react';
import {
  ACADEMIC_SECTIONS,
  TRONCLASS_SECTION,
  academicLmsSections,
  academicNavigationPath,
} from '@/lib/academicSections';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { CampusIcon } from '@/components/CampusIcon';
import { GRADES_SEMESTER_HREF } from './GradesTabs';
import styles from './AcademicNavigation.module.css';

const academicLabels: Record<string, string> = {
  '/timetable': 'Timetable', '/classroom': 'Courses and assignments', '/grades': 'Grades', '/calendar': 'Calendar',
  '/credit-planner': 'Credit planner', '/school-courses': 'School courses', '/school-lms': 'School coursework', '/tronclass': 'Connect TronClass',
};
function revealSection(list: HTMLUListElement, link: HTMLElement | null) {
  if (!link || !list.contains(link) || list.clientWidth === 0) return;
  // Leave room for the focus ring. Adjust only this strip: scrollIntoView can
  // also move the page and disturb a restored reading position.
  const gutter = 6;
  const listBounds = list.getBoundingClientRect();
  const linkBounds = link.getBoundingClientRect();
  const left = listBounds.left + list.clientLeft + gutter;
  const right = listBounds.left + list.clientLeft + list.clientWidth - gutter;
  const offset =
    linkBounds.width > right - left || linkBounds.left < left
      ? linkBounds.left - left
      : linkBounds.right > right
        ? linkBounds.right - right
        : 0;
  if (Math.abs(offset) < 1) return;
  list.scrollLeft = Math.max(
    0,
    Math.min(list.scrollWidth - list.clientWidth, list.scrollLeft + offset),
  );
}

function AcademicLinks({
  pathname,
  schoolLmsEnabled,
  tronClassEnabled,
  tronClassConnectEnabled,
}: {
  pathname: string;
  schoolLmsEnabled: boolean;
  tronClassEnabled: boolean;
  tronClassConnectEnabled: boolean;
}) {
  const t = useWebLanguage();
  const sectionsRef = useRef<HTMLUListElement>(null);
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const term = params?.get('term');
  const validTerm = term === 'manual' || (term && /^\d{2,4}\|[^|]{1,30}$/u.test(term));
  const timetablePath =
    term && validTerm ? `/timetable?${new URLSearchParams({ term })}` : '/timetable';
  // 成績從第一個分段「本學期」開始，跟服務目錄的「成績」一致。
  const sectionHref = (path: string) =>
    path === '/timetable' ? timetablePath : path === '/grades' ? GRADES_SEMESTER_HREF : path;
  const requestedKind = params?.get('kind');
  const importKind =
    pathname === '/calendar'
      ? 'events'
      : pathname === '/grades' || pathname === '/credit-planner'
        ? 'grades'
        : pathname === '/import' && ['timetable', 'grades', 'events'].includes(requestedKind || '')
          ? requestedKind
          : 'timetable';
  // 校方作業只留一個入口：玩課雲工作區啟用時取代唯讀的「校方作業與教材」；
  // 唯讀入口僅在自己的旗標開啟時顯示，避免導向已 redirect 的死路。
  const campus = new URLSearchParams(campusSearch).get('campus');
  const lmsSections = academicLmsSections({
    pathname,
    tronClassEnabled,
    schoolLmsEnabled,
    campus,
  });
  const showConnect =
    tronClassConnectEnabled && !lmsSections.some((section) => section.path === '/tronclass');
  const sections = [
    ...ACADEMIC_SECTIONS,
    ...lmsSections,
    ...(showConnect ? [TRONCLASS_SECTION] : []),
  ];

  useLayoutEffect(() => {
    const list = sectionsRef.current;
    if (!list) return;
    const revealCurrent = () => {
      const focused = document.activeElement;
      revealSection(
        list,
        focused instanceof HTMLAnchorElement && list.contains(focused)
          ? focused
          : list.querySelector<HTMLAnchorElement>('[aria-current="page"]'),
      );
    };
    revealSection(list, list.querySelector<HTMLAnchorElement>('[aria-current="page"]'));
    // Observing the links also catches larger text and font changes that move
    // a later section without changing the strip's own width.
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(revealCurrent);
    observer?.observe(list);
    list.querySelectorAll('a').forEach((link) => observer?.observe(link));
    window.addEventListener('resize', revealCurrent);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', revealCurrent);
    };
  }, [pathname, schoolLmsEnabled, tronClassEnabled, tronClassConnectEnabled, campus]);

  return (
    <nav className={styles.navigation} aria-label="課務導覽">
      <ul
        ref={sectionsRef}
        className={styles.sections}
        data-scroll-row=""
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLAnchorElement) {
            revealSection(event.currentTarget, event.target);
          }
        }}
      >
        {sections.map(({ path, label }) => (
          <li key={path}>
            <Link
              href={campusServiceHref(sectionHref(path), campusSearch)}
              className={styles.section}
              aria-current={pathname === path ? 'page' : undefined}
            >
              {t(label, academicLabels[path] ?? label)}
            </Link>
          </li>
        ))}
      </ul>
      {/* 課業助理會離開課務，所以放在分段外，跟匯入資料一樣是動作。 */}
      <div className={styles.actions}>
        <Link
          href={campusServiceHref('/ai-assistant?' + new URLSearchParams({ taskProfile: 'student', q: t('幫我整理接下來要準備的課程與作業', 'Help me plan my upcoming coursework and assignments') }), campusSearch)}
          className={styles.importAction}
        >
          <CampusIcon name="social" size={17} />
          {t('課業助理', 'Study assistant')}
        </Link>
        <Link
          href={campusServiceHref(`/import?kind=${importKind}`, campusSearch)}
          className={styles.importAction}
          aria-current={pathname === '/import' ? 'page' : undefined}
        >
          <CampusIcon name="import" size={17} />
          {t('匯入資料', 'Import records')}
        </Link>
      </div>
    </nav>
  );
}

export function AcademicNavigation() {
  const currentPath = usePathname();
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const tronClassEnabled = useTronClassIntegrationEnabled();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const pathname = academicNavigationPath(currentPath);
  if (!pathname) return null;
  return (
    <AcademicLinks
      pathname={pathname}
      schoolLmsEnabled={schoolLmsEnabled}
      tronClassEnabled={tronClassEnabled}
      tronClassConnectEnabled={tronClassConnectEnabled}
    />
  );
}
