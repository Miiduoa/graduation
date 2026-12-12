'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { currentSemesterStartUtc, rocSchoolYear } from '@campus/shared/src/campusAnnouncementQuality';
import { useClientNow } from '@/lib/useMaterialClientState';
import { AcademicPage } from '@/components/academic/AcademicPage';
import { GradesTabs } from '@/components/academic/GradesTabs';
import { SchoolSemesterSummary } from '@/components/academic/SchoolSemesterSummary';
import { StudentGradesPage } from '@/features/nuni/StudentGrades';
import {
  calculateGradeSummary,
  formatSemester,
  type AcademicGradeResponse,
} from '@/lib/academicRecords';
import styles from '@/components/academic/academic.module.css';
import bookStyles from './grades.module.css';
import { ExternalMark } from '@/components/ExternalMark';

function Grades({ records, schoolId }: { records: AcademicGradeResponse; schoolId: string }) {
  const [semester, setSemester] = useState('');
  const now = useClientNow();
  const current = now === null ? null : new Date(now);
  const currentTerm = current
    ? `${rocSchoolYear(current)}${currentSemesterStartUtc(current).getUTCMonth() === 7 ? '1' : '2'}`
    : '';
  const terms = [...records.semesters].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  // A missing current semester must never surface last semester's results as current.
  if (currentTerm && semester === currentTerm && !terms.includes(currentTerm)) terms.unshift(currentTerm);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('semester');
  const selected = useMemo(
    () => records.grades.filter((grade) => !semester || grade.semester === semester),
    [records, semester],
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
  return (
    <>
      <div className={bookStyles.shortcuts} role="group" aria-label="成績與學分">
        <button
          type="button"
          disabled={!currentTerm}
          aria-pressed={!!currentTerm && semester === currentTerm}
          onClick={() => { setSemester(semester === currentTerm ? '' : currentTerm); setSearch(''); }}
        >
          本學期
        </button>
        {schoolId === 'pu' && (
          <>
            <Link href="/credit-planner?school=pu">學分規劃</Link>
            <Link href="/credit-planner/review?school=pu">學分採計核對</Link>
          </>
        )}
      </div>
      <div className={`${styles.toolbar} ${bookStyles.toolbar}`}>
        <h2 id="grade-records-title">你的成績紀錄</h2>
        <label className={styles.field}>
          學期
          <select value={semester} onChange={(event) => setSemester(event.target.value)}>
            <option value="">全部學期</option>
            {terms.map((code) => (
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
      {(search.trim() || semester) && <p className={`${styles.resultCount} ${bookStyles.filterResult}`} role="status">
        目前顯示 {rows.length} 筆成績
        <button type="button" onClick={() => { setSearch(''); setSemester(''); }}>清除篩選</button>
      </p>}
      <section className={bookStyles.gradeBook} aria-labelledby="grade-records-title">
        <div key={semester} className={bookStyles.paper} data-testid="semester-grade-paper">
          <header className={bookStyles.paperHeading}>
            <p>學期成績紀錄</p>
            <h3>{semester ? formatSemester(semester) : '所有已取得的學期'}</h3>
          </header>
          <div className={bookStyles.overview}>
            <div className={bookStyles.metric}>
              <p>課程紀錄</p>
              <strong>{summary.courseCount}</strong>
              <small>{semester ? formatSemester(semester) : '所有已取得的學期'}</small>
            </div>
            <div className={bookStyles.metric}>
              <p>紀錄中的修課學分</p>
              <strong>{summary.courseCount ? summary.totalCredits : '—'}</strong>
              <small>含未通過與重修紀錄，不是畢業採計學分</small>
            </div>
            <div className={bookStyles.metric}>
              <p>數字成績加權平均</p>
              <strong>
                {summary.weightedAverage === null ? '—' : summary.weightedAverage.toFixed(2)}
              </strong>
              <small>僅計 {summary.numericCredits} 學分的數字成績</small>
            </div>
          </div>
          <div className={bookStyles.officialSummary}>
            <SchoolSemesterSummary records={records} semester={semester} />
          </div>
          {rows.length ? (
            <ul className={bookStyles.gradeRows} aria-label="學期成績明細">
              {rows.map((grade) => (
                <li key={grade.id}>
                  <div className={bookStyles.course}>
                    <h3>{grade.courseName}</h3>
                    <p>
                      {formatSemester(grade.semester)} · {grade.courseType || '類別未提供'} ·{' '}
                      {grade.credits} 學分
                    </p>
                    {grade.class && <p>{grade.class}</p>}
                    <a href="https://ecampus.pu.edu.tw/" target="_blank" rel="noopener noreferrer">查看校方原始紀錄<ExternalMark glyph={false} /></a>
                  </div>
                  <div
                    className={`${bookStyles.score} ${typeof grade.score === 'string' && grade.score.length > 3 ? bookStyles.scoreText : ''}`}
                  >
                    <span className={bookStyles.scoreLabel}>成績</span>
                    <strong>{typeof grade.score === 'number' ? grade.score : grade.score || '未提供'}</strong>
                    {typeof grade.score === 'number' && <small>分</small>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={bookStyles.empty}>
              {currentTerm && semester === currentTerm && !selected.length
                ? '校方這次沒有提供本學期的成績紀錄。'
                : records.grades.length
                ? '沒有符合條件的成績。'
                : '學校這次回傳的成績清單是空的，請稍後更新或至 e 校園確認。'}
            </p>
          )}
          <p className={bookStyles.note}>
            成績按學校回傳內容顯示。「通過」、未定成績與其他文字結果保留原文，不換算成零分或
            GPA。平均＝數字成績乘學分的總和 ÷ 有數字成績的學分總和；沒有可計算學分時顯示「—」。平均分數僅供查看紀錄，正式平均、排名與畢業資格請以學校公告為準。
          </p>
        </div>
      </section>
    </>
  );
}

export default function GradesPage() {
  const tab = useSearchParams()?.get('tab');
  if (tab !== 'semester') {
    return <StudentGradesPage />;
  }
  return (
    <AcademicPage
      kind="grades"
      title="成績"
      closedAlternative="成績請先到學校的 e 校園查看。"
      lead={<GradesTabs active="semester" />}
    >
      {({ records, schoolId }) => <Grades records={records} schoolId={schoolId} />}
    </AcademicPage>
  );
}
