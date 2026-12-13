'use client';

import { useOptionalNuniSession } from '@/features/nuni/Session';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { AcademicWorkspaceTabs } from '@/components/academic/AcademicWorkspace';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import {
  TimetablePersonalActions,
  LinkedSchoolTimetable,
  TronClassTimetable,
} from '@/components/timetable/TronClassTimetable';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';

export default function TimetablePage() {
  const auth = useOptionalNuniSession();
  const signedIn = !!auth?.session && !auth.error && !auth.loading && !auth.pendingLogout;
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  return (
    // Figma M08：課表是課務的第三格，跟 /classroom 用同一組「課程／待辦／課表」切換。
    <SiteShell title="課務" compactHeading showAcademicNavigation={false}>
      <AcademicWorkspaceTabs current="timetable" />
      {tronClassConnectEnabled && (
        <>
          {signedIn && !auth.session?.courseworkRevision ? <LinkedSchoolTimetable /> : <TronClassTimetable />}
          <TimetablePersonalActions
            calendarHref={campusServiceHref('/calendar', campusSearch)}
            importHref={campusServiceHref('/import?kind=timetable', campusSearch)}
          />
        </>
      )}
      <div id="timetable-share" tabIndex={-1}>
        <PersonalTimetable />
      </div>
      {tronClassConnectEnabled ? (
        <Link className="btn" href={campusServiceHref('/tronclass', campusSearch)}>
          {signedIn ? 'TronClass 課務' : '連接 TronClass'}
        </Link>
      ) : null}
    </SiteShell>
  );
}
