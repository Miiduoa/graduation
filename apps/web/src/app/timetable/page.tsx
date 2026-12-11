'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import { TronClassTimetable } from '@/components/timetable/TronClassTimetable';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';

export default function TimetablePage() {
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const signedIn = !!nuni?.session && !nuni.error && !nuni.pendingLogout;
  return (
    <SiteShell title="我的課表" compactHeading>
      <TronClassTimetable />
      <PersonalTimetable />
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
