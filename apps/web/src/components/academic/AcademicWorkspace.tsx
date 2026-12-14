'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import {
  useSchoolLmsReadonlyEnabled,
  useTronClassIntegrationEnabled,
} from '@/components/SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { TRONCLASS_SECTION, academicLmsSections } from '@/lib/academicSections';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './AcademicWorkspace.module.css';

export type AcademicWorkspaceView = 'courses' | 'tasks' | 'timetable';

/**
 * 課務的三格切換（Figma M05／M66／M08）：課程、待辦、課表。
 * 在 /classroom 上「課程／待辦」是同頁切換（onSelect）；在 /timetable 上三格都是連結。
 */
export function AcademicWorkspaceTabs({
  current,
  onSelect,
}: {
  current: AcademicWorkspaceView;
  onSelect?: (view: 'courses' | 'tasks') => void;
}) {
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const views: ['courses' | 'tasks', string, string][] = [
    ['courses', '課程', '/classroom'],
    ['tasks', '待辦', '/classroom?workspace=tasks'],
  ];
  return (
    <nav className={styles.tabs} aria-label="課務工作區">
      {views.map(([view, label, path]) =>
        onSelect ? (
          <button
            key={view}
            type="button"
            aria-pressed={current === view}
            aria-controls={`academic-workspace-${view}`}
            onClick={() => onSelect(view)}
          >
            {label}
          </button>
        ) : (
          <Link
            key={view}
            href={campusServiceHref(path, campusSearch)}
            aria-current={current === view ? 'page' : undefined}
          >
            {label}
          </Link>
        ),
      )}
      <Link
        href={campusServiceHref('/timetable', campusSearch)}
        aria-current={current === 'timetable' ? 'page' : undefined}
      >
        課表
      </Link>
    </nav>
  );
}

/** `href` from the caller is used as given (it already carries its own return context). */
export type AcademicEntry = { name: string; href: string; icon: CampusIconName };

/**
 * 放不進三格的課務入口，排成一張白色清單（Figma M05 的「成績與學分」列）。
 * 原本在課務導覽橫條上的成績、學分規劃、行事曆、校方平臺與匯入資料都在這裡。
 */
function useAcademicEntries({
  before = [],
  after = [],
}: {
  before?: AcademicEntry[];
  after?: AcademicEntry[];
}) {
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const tronClassEnabled = useTronClassIntegrationEnabled();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const campus = new URLSearchParams(campusSearch).get('campus');
  const lmsSections = academicLmsSections({
    pathname: '/classroom',
    tronClassEnabled,
    schoolLmsEnabled,
    campus,
  });
  const showConnect =
    tronClassConnectEnabled && !lmsSections.some((section) => section.path === '/tronclass');
  const shared = (entry: AcademicEntry): AcademicEntry => ({
    ...entry,
    href: campusServiceHref(entry.href, campusSearch),
  });
  const entries: AcademicEntry[] = [
    ...before,
    ...[
      { name: '成績與學分', href: '/grades', icon: 'calendar' },
      { name: '課業成績與回饋', href: '/grades?tab=feedback', icon: 'calendar' },
      { name: '學分規劃', href: '/credit-planner', icon: 'course' },
      { name: '行事曆', href: '/calendar', icon: 'timetable' },
      ...[...lmsSections, ...(showConnect ? [TRONCLASS_SECTION] : [])].map(
        (section): AcademicEntry => ({
          name: section.label,
          href: section.path,
          icon: section.path === '/school-courses' ? 'library' : 'course',
        }),
      ),
    ].map((entry) => shared(entry as AcademicEntry)),
    ...after,
    shared({ name: '匯入資料', href: '/import?kind=timetable', icon: 'import' }),
  ];
  return entries;
}

export function AcademicMoreEntries(props: { before?: AcademicEntry[]; after?: AcademicEntry[] }) {
  const entries = useAcademicEntries(props);
  return (
    <EntryGroup label="其他課務" className={styles.more}>
      {entries.map((entry) => (
        <EntryRow
          key={entry.href}
          name={entry.name}
          href={entry.href}
          icon={<CampusIcon name={entry.icon} size={24} />}
        />
      ))}
    </EntryGroup>
  );
}

/** Frequently used destinations stay visible; the remaining tools open on demand. */
export function AcademicWorkspaceTools(props: {
  before?: AcademicEntry[];
  after?: AcademicEntry[];
}) {
  const entries = useAcademicEntries(props);
  const featured = entries.filter(
    (entry) =>
      props.before?.includes(entry) ||
      entry.href.split('?')[0] === '/calendar' ||
      entry.href.split('?')[0] === '/classroom/material-bookmarks' ||
      (entry.href.split('?')[0] === '/grades' &&
        !new URLSearchParams(entry.href.split('?')[1]).has('tab')),
  );
  const remaining = entries.filter((entry) => !featured.includes(entry));
  const renderEntry = (entry: AcademicEntry) => (
    <EntryRow
      key={entry.href}
      name={entry.name}
      href={entry.href}
      icon={<CampusIcon name={entry.icon} size={22} />}
    />
  );

  return (
    <section className={styles.tools} aria-labelledby="academic-tools-title">
      <h2 id="academic-tools-title">課務工具</h2>
      <EntryGroup label="常用課務" className={styles.toolEntries}>
        {featured.map(renderEntry)}
      </EntryGroup>
      <details className={styles.toolDisclosure}>
        <summary>
          更多課務
          <CampusIcon name="chevron" size={18} />
        </summary>
        <EntryGroup label="其他課務" className={styles.toolEntries}>
          {remaining.map(renderEntry)}
        </EntryGroup>
      </details>
    </section>
  );
}
