'use client';

import { useEffect, useRef } from 'react';
import { currentSemesterStartUtc, rocSchoolYear } from '@campus/shared/src/campusAnnouncementQuality';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { puTimetableTerm } from '@/lib/puTimetable';
import { writeSchoolTimetableToPersonal } from '@/lib/puTimetableAutoWrite';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';

/** Login starts one shared read and persists a confirmed current-term result on any route. */
export function SchoolTimetableSyncBridge() {
  const school = useOptionalSelectedSchool();
  const ready = !!school && !school.loading && school.catalogStatus === 'ready';
  const selected = ready ? school.selectedSchoolId ?? '' : '';
  const { ecampus } = useSchoolTimetable(selected, !ready);
  const { canPrepareSchoolDraft, scope: { owner, schoolId } } = usePersonalImportScope();
  const snapshot = ecampus?.view?.snapshot;
  // A snapshot may remain in the store briefly after expiry or an identity change.
  // The hook only exposes its revision when that verified account connection is visible.
  const revision = ecampus?.revision;
  const written = useRef<string | null>(null);

  useEffect(() => {
    if (!canPrepareSchoolDraft || selected !== 'pu' || schoolId !== selected || owner === 'guest' ||
      !revision || !snapshot || snapshot.revision !== revision || snapshot.partial || !snapshot.records.length ||
      Date.parse(snapshot.expiresAt) <= Date.now()) return;
    const term = puTimetableTerm(snapshot.semester);
    const now = new Date();
    const semester = currentSemesterStartUtc(now).getUTCMonth() === 7 ? '1' : '2';
    if (!term || term.academicYear !== String(rocSchoolYear(now)) || term.semester !== semester) return;
    const key = JSON.stringify([owner, schoolId, revision]);
    if (written.current === key) return;
    const controller = new AbortController();
    void writeSchoolTimetableToPersonal({ owner, schoolId }, snapshot.records, { revision, signal: controller.signal })
      .then((result) => {
        if (result && !controller.signal.aborted) written.current = key;
      });
    return () => controller.abort();
  }, [canPrepareSchoolDraft, owner, revision, schoolId, selected, snapshot]);
  return null;
}
