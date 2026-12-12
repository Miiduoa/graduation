'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import {
  TimetablePersonalActions,
  TronClassTimetable,
} from '@/components/timetable/TronClassTimetable';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';

export default function TimetablePage() {
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  return (
    <SiteShell title="課表與個人行程" compactHeading>
      {tronClassConnectEnabled && (
        <>
          <TronClassTimetable />
          <TimetablePersonalActions
            calendarHref={campusServiceHref('/calendar', campusSearch)}
            importHref={campusServiceHref('/import?kind=timetable', campusSearch)}
          />
        </>
      )}
      <div id="timetable-share" tabIndex={-1}>
        <PersonalTimetable />
      </div>
      <Link className="btn" href={campusServiceHref('/classroom', campusSearch)}>
        課程教材與作業
      </Link>
      {tronClassConnectEnabled ? (
        <Link className="btn" href={campusServiceHref('/tronclass', campusSearch)}>
          連接 TronClass
        </Link>
      ) : null}
    </SiteShell>
  );
}
