'use client';

import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';

/** Login starts one shared read; route changes only consume its saved result. */
export function SchoolTimetableSyncBridge() {
  const school = useOptionalSelectedSchool();
  const ready = !!school && !school.loading && school.catalogStatus === 'ready';
  useSchoolTimetable(ready ? (school.selectedSchoolId ?? '') : '', !ready);
  return null;
}
