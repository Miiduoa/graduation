'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useClientNow } from '@/lib/useMaterialClientState';
import { AcademicPage } from '@/components/academic/AcademicPage';
import { GRADES_FEEDBACK_HREF, GradesTabs } from '@/components/academic/GradesTabs';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { CampusIcon } from '@/components/CampusIcon';
import { SchoolSemesterSummary } from '@/components/academic/SchoolSemesterSummary';
import { StudentGradesPage } from '@/features/nuni/StudentGrades';
import {
  calculateGradeSummary,
  currentSemesterCode,
  formatSemester,
  type AcademicGradeResponse,
} from '@/lib/academicRecords';
import styles from '@/components/academic/academic.module.css';
import bookStyles from './grades.module.css';

function Grades({ records, schoolId }: { records: AcademicGradeResponse; schoolId: string }) {
  const [semester, setSemester] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('semester');
  const schoolQuery = schoolId ? `?school=${encodeURIComponent(schoolId)}` : '';
  const now = useClientNow();
  const currentTerm = useMemo(
    () => (now === null ? '' : currentSemesterCode(new Date(now))),
    [now],
  );
  const selectedSemester = semester ?? currentTerm;
  const selected = useMemo(
    () => records.grades.filter((grade) => !selectedSemester || grade.semester === selectedSemester),
    [records, selectedSemester],
  );
  const summary = useMemo(() => calculateGradeSummary(selected), [selected]);
  const rows = useMemo(
    () =>
      selected
        .filter((grade) =>
          grade.courseName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
        )
        .sort((a, b) => {
          if (sort === 'name') return a.courseName.localeCompare(b.courseName, 'zh-TW');
          if (sort === 'score')
            return (
              (typeof b.score === 'number' ? b.score : -Infinity) -
                (typeof a.score === 'number' ? a.score : -Infinity) ||
              a.courseName.localeCompare(b.courseName, 'zh-TW')
            );
          return (
            b.semester.localeCompare(a.semester, undefined, { numeric: true }) ||
            a.courseName.localeCompare(b.courseName, 'zh-TW')
          );
        }),
    [selected, search, sort],
  );
  const terms = [...records.semesters].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  // A missing current semester must never surface last semester's results as current.
  const termOptions = currentTerm && selectedSemester === currentTerm && !terms.includes(currentTerm)
    ? [currentTerm, ...terms]
    : terms;
  return (
    <>
      <div className={bookStyles.shortcuts} role="group" aria-label="成績篩選">
        <button
          type="button"
          disabled={!currentTerm}
          aria-pressed={!!currentTerm && selectedSemester === currentTerm}
          onClick={() => { setSemester(selectedSemester === currentTerm ? '' : currentTerm); setSearch(''); }}
        >
          本學期
        </button>
      </div>
      <div className={`${styles.toolbar} ${bookStyles.toolbar}`}>
        <h2 id="grade-records-title">你的成績紀錄</h2>
        <label className={styles.field}>
          學期
          <select value={selectedSemester} disabled={!currentTerm} onChange={(event) => setSemester(event.target.value)}>
            <option value="">全部學期</option>
            {termOptions.map((code) => (
              <option key={code} value={code}>
                {formatSemester(code)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={`${styles.toolbar} ${bookStyles.toolbar}`}>
        <label className={styles.field}>
          搜尋科目
          <input
            type="search"
            placeholder="輸入科目名稱"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          排序
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="semester">學期，由新到舊</option>
            <option value="name">科目名稱</option>
            <option value="score">數字成績，由高到低</option>
          </select>
        </label>
      </div>
      {(search.trim() || selectedSemester) && currentTerm ? <p className={`${styles.resultCount} ${bookStyles.filterResult}`} role="status">
        目前顯示 {rows.length} 筆成績
        <button type="button" onClick={() => { setSearch(''); setSemester(''); }}>清除篩選</button>
      </p> : null}
      <section className={bookStyles.gradeBook} aria-labelledby="grade-records-title">
        {!currentTerm ? (
          <p className={bookStyles.empty} role="status">正在讀取本學期成績…</p>
        ) : (
        <div key={selectedSemester} className={bookStyles.paper} data-testid="semester-grade-paper">
          <header className={bookStyles.paperHeading}>
            <h3>{selectedSemester ? formatSemester(selectedSemester) : '所有已取得的學期'}</h3>
          </header>
          <div className={bookStyles.overview}>
            <div className={bookStyles.metric}>
              <p>課程紀錄</p>
              <strong>{summary.courseCount}</strong>
            </div>
            <div className={bookStyles.metric}>
              <p>紀錄中的修課學分</p>
              <strong>{summary.courseCount ? summary.totalCredits : '—'}</strong>
            </div>
            <div className={bookStyles.metric}>
              <p>數字成績加權平均</p>
              <strong>
                {summary.weightedAverage === null ? '—' : summary.weightedAverage.toFixed(2)}
              </strong>
            </div>
          </div>
          <div className={bookStyles.officialSummary}>
            <SchoolSemesterSummary records={records} semester={selectedSemester} />
          </div>
          {rows.length ? (
            <ul className={bookStyles.gradeRows} aria-label="學期成績明細">
              {rows.map((grade) => (
                <li
                  key={grade.id}
                  aria-label={`${grade.courseName}，${formatSemester(grade.semester)}，${grade.courseType || '類別未提供'}，${grade.credits} 學分`}
                >
                  <div className={bookStyles.course}>
                    <h3>{grade.courseName}</h3>
                  </div>
                  <div
                    className={`${bookStyles.score} ${typeof grade.score === 'string' && grade.score.length > 3 ? bookStyles.scoreText : ''}`}
                  >
                    <span className={bookStyles.scoreLabel}>成績</span>
                    <strong>{typeof grade.score === 'number' ? grade.score : grade.score || '尚未公布'}</strong>
                    {typeof grade.score === 'number' && <small>分</small>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={bookStyles.empty}>
              {currentTerm && selectedSemester === currentTerm && !selected.length
                ? '校方這次沒有提供本學期的成績紀錄。'
                : records.grades.length
                ? '沒有符合條件的成績。'
                : '本學期還沒有已公布的成績'}
            </p>
          )}
        </div>
        )}
      </section>
      <EntryGroup label="成績相關">
        <EntryRow name="作業評分與回饋" icon={<CampusIcon name="course" />} href={GRADES_FEEDBACK_HREF} />
        <EntryRow name="學分規劃" icon={<CampusIcon name="course" />} href={`/credit-planner${schoolQuery}`} />
        {/* Transcript review is only verified for pu (the planner gates it the same way). */}
        {schoolId === 'pu' ? (
          <EntryRow name="學分採計核對" icon={<CampusIcon name="course" />} href={`/credit-planner/review${schoolQuery}`} />
        ) : null}
        <EntryRow name="提出課務申訴" icon={<CampusIcon name="course" />} href="/appeals" />
        {/* The school's own record system, for checking a row against the original. */}
        {schoolId === 'pu' ? (
          <EntryRow
            name="校方原始紀錄"
            icon={<CampusIcon name="course" />}
            href="https://ecampus.pu.edu.tw/"
            external
          />
        ) : null}
      </EntryGroup>
    </>
  );
}

export default function GradesPage() {
  const tab = useSearchParams()?.get('tab');
  if (tab === 'feedback') {
    return <StudentGradesPage />;
  }
  return (
    <AcademicPage
      kind="grades"
      title="成績"
      closedAlternative="成績尚未開通"
      lead={<GradesTabs active="semester" />}
    >
      {({ records, schoolId }) => <Grades records={records} schoolId={schoolId} />}
    </AcademicPage>
  );
}
