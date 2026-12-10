'use client';

import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { TronClassScheduleList } from './TronClassScheduleList';

export function TronClassTimetable({ embedded = false }: { embedded?: boolean } = {}) {
  const auth = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const session = auth?.session;
  const revision = session?.courseworkRevision;
  const { view, load } = useTronClassCoursework({
    session: session && revision ? { accountId: session.platformAccountId, context: session.context } : null,
    schoolId: school?.requestedUnavailable ? null : school?.selectedSchoolId ?? (revision ? 'pu' : null),
    paused: auth?.loading || !!auth?.error || auth?.pendingLogout || school?.loading,
    loginRevision: revision,
    timetableOnly: true,
  });
  if (!revision || view.phase === 'disabled') return null;
  const courses = view.connection?.revision === revision
    ? view.courseIndex?.courses ?? view.snapshot?.courses : undefined;
  const incomplete = view.courseIndex?.partial ?? view.snapshot?.errors.some(issue => issue.area === 'courses');
  const message = embedded && view.message === '顯示上次讀取的課務，可重新讀取以更新。' ? '' : view.message;
  const content = (
    <>
      {view.phase === 'checking' || view.phase === 'reading' ? <p role="status">正在讀取校方課表…</p> : null}
      {message && <p role="status">{message}</p>}
      {incomplete && !view.courseIndex && <p role="status">部分校方課程尚未取得。</p>}
      {courses && (courses.length > 0 || !incomplete) && <TronClassScheduleList courses={courses} />}
      {(!courses || incomplete) && (view.phase === 'ready' || view.phase === 'error') && (
        <button type="button" className="btn" onClick={() => void load(view.phase === 'ready')}>重新讀取課表</button>
      )}
    </>
  );
  return embedded ? <div>{content}</div> : (
    <section aria-label="TronClass 課表">
      <h2>TronClass 課表</h2>
      {content}
    </section>
  );
}
