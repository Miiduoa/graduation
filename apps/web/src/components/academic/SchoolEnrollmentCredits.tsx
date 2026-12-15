'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthGuard';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';
import { savedSchoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import { currentSemesterCode, formatSemester } from '@/lib/academicRecords';
import { schoolEnrollmentCredits } from '@/lib/schoolEnrollmentCredits';
import { formatCredits } from '@/lib/creditPlanner';
import styles from './academic.module.css';

function Enrollment({ schoolId }: { schoolId: string }) {
  const timetable = useSchoolTimetable(schoolId);
  const now = useClientNow();
  const tronclass = savedSchoolTimetableRecords(timetable.view, schoolId, now ?? Number.NaN);
  const ecampus = timetable.ecampus;
  const puSnapshot = ecampus?.view.snapshot;
  const puVisible = ecampus?.connected && ecampus.revision && puSnapshot?.revision === ecampus.revision;
  const summary = now === null ? null : schoolEnrollmentCredits({
    semester: currentSemesterCode(new Date(now)),
    ecampus: puVisible ? puSnapshot : null,
    tronclass: tronclass.revision ? timetable.view.snapshot : null,
  });
  const loading = now === null || timetable.loading;
  const updating = timetable.updating || ecampus?.updating || (puSnapshot?.partial && tronclass.updating);
  const canUpdate = timetable.connected || ecampus?.connected;
  return (
    <section className={styles.section} aria-label="本學期選課學分" aria-busy={loading || updating || undefined}>
      <div className={styles.toolbar}>
        <h2>本學期選課學分</h2>
        {canUpdate ? (
          <button className="btn" type="button" disabled={loading || updating}
            onClick={() => void timetable.reload({ includeTronClass: true })}>
            {updating ? '更新中…' : '更新課表與學分'}
          </button>
        ) : <Link className="btn" href="/timetable?schoolId=pu&campus=pu">查看課表連線</Link>}
      </div>
      {loading ? <p role="status">正在讀取選課學分…</p> : summary && (
        <>
          <div className={styles.creditReadout}>
            <div>
              <p>{summary.complete ? '本學期總學分' : '已讀取學分'}</p>
              <strong>{summary.knownCredits === null ? '尚未取得' : `${formatCredits(summary.knownCredits)} 學分`}</strong>
            </div>
            <div>
              <p>學期</p>
              <strong>{formatSemester(summary.semester)}</strong>
            </div>
          </div>
          {timetable.error ? <p role="status">{timetable.error}</p>
            : !summary.complete ? <p role="status">本學期學分尚未完整讀取，請更新課表。</p> : null}
          {summary.courses.length > 0 && (
            <table className={styles.table}>
              <caption className="srOnly">本學期已讀取的選課學分</caption>
              <thead><tr><th scope="col">課程</th><th scope="col">學分</th></tr></thead>
              <tbody>{summary.courses.map(course => (
                <tr key={course.key}>
                  <th scope="row">{course.name}</th>
                  <td>{course.credit === null ? '未提供' : formatCredits(course.credit)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

export function SchoolEnrollmentCredits() {
  const auth = useAuth();
  const params = useSearchParams();
  const browse = useCampusBrowseContext({
    school: params.get('school') ?? undefined,
    schoolId: params.get('schoolId') ?? undefined,
    campus: params.get('campus') ?? undefined,
  });
  if (auth.loading || auth.error || !auth.user || auth.user.isAnonymous ||
    browse.status !== 'ready' || browse.schoolId !== 'pu') return null;
  return <Enrollment schoolId={browse.schoolId} />;
}
