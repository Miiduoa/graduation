'use client';

import { useOptionalNuniSession } from '@/features/nuni/Session';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import { TronClassTimetable } from '@/components/timetable/TronClassTimetable';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';

export default function TimetablePage() {
  const auth = useOptionalNuniSession();
  const signedIn = !!auth?.session && !auth.error && !auth.loading && !auth.pendingLogout;
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const signedIn = !!nuni?.session && !nuni.error && !nuni.pendingLogout;
  return (
    <SiteShell title="課表與個人行程" compactHeading>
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
      <Link className="btn" href={campusServiceHref('/classroom', campusSearch)}>
        課程教材與作業
      </Link>
      {enabled && signedIn ? (
        <Link className="btn" href={campusServiceHref('/tronclass', campusSearch)}>
          TronClass 課務
        </Link>
      ) : null}
    </SiteShell>
  );
}
