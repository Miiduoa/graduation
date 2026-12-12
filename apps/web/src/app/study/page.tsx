'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SegmentedTabs, tabPanelId, tabId } from '@/components/ui/SegmentedTabs';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './study.module.css';

type StudySegment = 'timetable' | 'courses' | 'work';

const SEGMENTS: ReadonlyArray<{ id: StudySegment; label: string }> = [
  { id: 'timetable', label: '課表' },
  { id: 'courses', label: '課程' },
  { id: 'work', label: '作業' },
];

const PREFIX = 'study';

function segmentFrom(value: string | null): StudySegment {
  return SEGMENTS.some((segment) => segment.id === value) ? (value as StudySegment) : 'timetable';
}

/** 課務 hub (M05/M06 on the web): 課表／課程／作業 segments over the existing pages. */
export default function StudyPage() {
  const router = useRouter();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const tronClassEnabled = useTronClassConnectEnabled();
  const segment = segmentFrom(params.get('seg'));
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const select = (next: StudySegment) => {
    const query = new URLSearchParams(params.toString());
    query.set('seg', next);
    router.replace(`/study?${query.toString()}`, { scroll: false });
  };

  return (
    <SiteShell title="課務" compactHeading>
      <div className={styles.page}>
        <SegmentedTabs
          tabs={SEGMENTS}
          selected={segment}
          onSelect={select}
          label="課務分區"
          idPrefix={PREFIX}
        />
        <section
          id={tabPanelId(PREFIX, segment)}
          role="tabpanel"
          aria-labelledby={tabId(PREFIX, segment)}
          className={styles.panel}
        >
          {segment === 'timetable' ? (
            <>
              <PersonalTimetable />
              <EntryGroup label="課表相關">
                  <EntryRow
                    name="行事曆"
                    icon={<CampusIcon name="calendar" />}
                    href={href('/calendar')}
                    srHint="學校行事曆與自己的安排"
                  />
                  <EntryRow name="專注計時" icon={<CampusIcon name="timetable" />} href={href('/study/focus')} />
                  <EntryRow name="成績與學分" icon={<CampusIcon name="course" />} href={href('/grades')} />
                  <EntryRow name="匯入課表" icon={<CampusIcon name="import" />} href={href('/import')} />
              </EntryGroup>
            </>
          ) : segment === 'courses' ? (
            <EntryGroup label="課程">
                <EntryRow name="我的課程" icon={<CampusIcon name="course" />} href={href('/classroom')} />
                <EntryRow name="學校課程" icon={<CampusIcon name="library" />} href={href('/school-courses')} />
              {tronClassEnabled ? (
                  <EntryRow name="靜宜玩課雲課程" icon={<CampusIcon name="course" />} href={href('/tronclass')} />
              ) : null}
                <EntryRow name="收藏" icon={<CampusIcon name="library" />} href={href('/saved')} />
            </EntryGroup>
          ) : (
            <EntryGroup label="作業">
                <EntryRow name="課程作業與測驗" icon={<CampusIcon name="course" />} href={href('/classroom')} />
              {tronClassEnabled ? (
                  <EntryRow name="靜宜玩課雲作業" icon={<CampusIcon name="course" />} href={href('/tronclass')} />
              ) : null}
            </EntryGroup>
          )}
        </section>
      </div>
    </SiteShell>
  );
}
