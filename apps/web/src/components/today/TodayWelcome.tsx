import Link from 'next/link';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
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
}: {
  importHref: string;
  timetableHref: string;
  hasTimetable?: boolean;
  needsSchool?: boolean;
  unsigned?: boolean;
  needsCourse?: boolean;
  /** Public services follow the browsing campus, independently of the personal timetable. */
  campusSearch?: string;
}) {
  const params = new URL(timetableHref, 'https://campus.local').searchParams;
  const campusSearch = serviceSearch ?? buildCampusNavigationSearch(params);
  const title = needsSchool ? '選擇課表所屬校園' : hasTimetable ? '本週課表' : '建立第一份課表';

  return (
    <section className={styles.welcome} aria-labelledby="today-welcome-title">
      <div className={styles.intro}>
        <p className={styles.eyebrow}>{hasTimetable ? '接著安排這一週' : '從自己的課表開始'}</p>
        <h2 id="today-welcome-title">{title}</h2>
        <p className={styles.description}>
          {needsSchool
            ? '選擇學校後就能建立課表。校園服務也開放訪客使用。'
            : hasTimetable
              ? '查看本週的上課時間與教室。'
              : TODAY_TIMETABLE_SETUP_DETAIL}
        </p>
        <div className={styles.actions}>
          <Link
            href={needsSchool || hasTimetable ? timetableHref : importHref}
            className={styles.primary}
          >
            <CampusIcon name={needsSchool || hasTimetable ? 'timetable' : 'import'} size={18} />
            {needsSchool ? '選校園、整理課表' : hasTimetable ? '查看這週課表' : '匯入我的課表'}
          </Link>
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
      <TodayServiceShortcuts campusSearch={campusSearch} />
      {unsigned ? (
        <div className={styles.accountStep}>
          <div className={styles.accountCopy}>
            <CampusIcon name="course" size={20} />
            <p>課表與公開資訊可以先用；登入後再查看自己的作業與通知。</p>
          </div>
          <Link href={loginHref(campusServiceHref('/', campusSearch))}>登入查看作業與通知</Link>
        </div>
      ) : needsCourse ? (
        <div className={styles.accountStep}>
          <div className={styles.accountCopy}>
            <CampusIcon name="course" size={20} />
            <p>加入 nuni 課程後，作業期限也會出現在首頁與行事曆。</p>
          </div>
          <div className={styles.courseActions}>
            <Link href={campusServiceHref('/classroom', campusSearch)}>加入 nuni 課程</Link>
            <Link href={campusServiceHref('/calendar', campusSearch)}>查看行事曆</Link>
          </div>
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
  return (
    <nav
      className={styles.shortcuts + (standalone ? ' ' + styles.standalone : '')}
      aria-label="常用校園服務"
    >
      <div className={styles.shortcutHeading}>
        <Heading>校園服務</Heading>
        {!standalone && <p>先查公開資訊，也能開始使用。</p>}
      </div>
      <div className={styles.shortcutGrid}>
        {TODAY_SERVICE_SHORTCUTS.map((item) => (
          <Link
            key={item.destination}
            href={campusServiceHref(item.destination, campusSearch)}
            className={styles.shortcut}
          >
            <CampusIcon name={shortcutIcons[item.destination]} size={22} />
            <span>
              <strong>{item.label}</strong>
              <small>{item.detail}</small>
            </span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
