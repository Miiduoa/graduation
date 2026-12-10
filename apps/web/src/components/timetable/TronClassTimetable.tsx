'use client';

import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { TronClassScheduleList } from './TronClassScheduleList';

export function TronClassTimetable() {
  const auth = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const session = auth?.session;
  const revision = session?.courseworkRevision;
  const { view, load } = useTronClassCoursework({
    session: session && revision ? { accountId: session.platformAccountId, context: session.context } : null,
    schoolId: school?.requestedUnavailable ? null : school?.selectedSchoolId ?? (revision ? 'pu' : null),
    paused: auth?.loading || !!auth?.error || auth?.pendingLogout || school?.loading,
    loginRevision: revision,
  });
  if (!revision || view.phase === 'disabled') return null;
  return (
    <section aria-label="TronClass 課表">
      <h2>TronClass 課表</h2>
      {view.phase === 'checking' || view.phase === 'reading' ? <p role="status">正在讀取校方課表…</p> : null}
      {view.message && <p role="status">{view.message}</p>}
      {view.snapshot && <TronClassScheduleList courses={view.snapshot.courses} />}
      {!view.snapshot && (view.phase === 'ready' || view.phase === 'error') && (
        <button type="button" className="btn" onClick={() => void load(view.phase === 'ready')}>重新讀取課表</button>
      )}
    </section>
  );
}
