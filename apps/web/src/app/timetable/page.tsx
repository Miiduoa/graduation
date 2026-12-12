'use client';

import { useOptionalNuniSession } from '@/features/nuni/Session';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalTimetable } from '@/components/timetable/PersonalTimetable';
import {
  TimetablePersonalActions,
  LinkedSchoolTimetable,
  TronClassTimetable,
} from '@/components/timetable/TronClassTimetable';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { TronClassTimetable } from '@/components/timetable/TronClassTimetable';

export default function TimetablePage() {
  const auth = useOptionalNuniSession();
  const signedIn = !!auth?.session && !auth.error && !auth.loading && !auth.pendingLogout;
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  return (
    <SiteShell title="我的課表" compactHeading>
      <TronClassTimetable />
      <PersonalTimetable />
      <Link className="btn" href={campusServiceHref('/classroom', campusSearch)}>
        課程教材與作業
      </Link>
    </SiteShell>
  );
}
