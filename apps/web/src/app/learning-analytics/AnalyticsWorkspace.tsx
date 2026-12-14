'use client';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { calculateLearningAnalyticsGpa } from '@campus/shared/src/learningAnalyticsGpa';
import { schoolLoginHref } from '@/lib/navigation';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { campusServiceHref } from '@/lib/campusNavigation';
import { GradeEditor } from './GradeEditor';
import { loadAnalytics, type Analytics, type Scope, type Submission } from './data';
import styles from './analytics.module.css';

const sections = [
  ['weekly', '本週學習報告', '讀取已生成週報'],
  ['submissions', '作業繳交狀況', '最近最多 50 筆'],
  ['gpa', 'GPA 軌跡', '個人成績換算'],
  ['subjects', '科目強弱', '至少 3 門有分數'],
  ['activity', '學習活動時段', '依作業繳交時間'],
  ['load', '課程負載', '依目前個人課表'],
] as const;
const labels = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span>{label}</span>
      <strong>{children}</strong>
    </div>
  );
}
function Activity({ submissions }: { submissions: Submission[] }) {
  const hours = [0, 4, 8, 10, 12, 14, 16, 18, 20, 22];
  const cells = hours.map(() => Array<number>(7).fill(0));
  for (const row of submissions) {
    const day = new Date(row.at + 8 * 3600000);
    const hour = day.getUTCHours();
    const index = hour < 8 ? Math.floor(hour / 4) : 2 + Math.floor((hour - 8) / 2);
    cells[index][day.getUTCDay()]++;
  }
  const max = Math.max(...cells.flat());
  return (
    <>
      <h2>作業繳交活動時段</h2>
      <Row label="計算來源">已取得作業的繳交時間</Row>
      <div className={styles.tableWrap}>
        <table>
          <caption>各時段繳交次數（台灣時間）</caption>
          <thead>
            <tr>
              <th>時段</th>
              {labels.map((day) => (
                <th key={day} scope="col">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((hour, i) => (
              <tr key={hour}>
                <th scope="row">
                  {String(hour).padStart(2, '0')}:00–
                  {String((hours[i + 1] ?? 24) - 1).padStart(2, '0')}:59
                </th>
                {cells[i].map((n, j) => (
                  <td key={j} data-level={n ? Math.ceil((3 * n) / max) : 0}>
                    {n}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function AnalyticsWorkspace({
  scope,
  section,
  search,
}: {
  scope: Scope;
  section: string;
  search: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState<{ attempt: number; data: Analytics } | null>(null);
  const { uid, schoolId, owner } = scope;
  useEffect(() => {
    let alive = true;
    void loadAnalytics({ uid, schoolId, owner }, () => alive).then((data) => {
      if (alive) setValue({ attempt, data });
    });
    return () => {
      alive = false;
    };
  }, [uid, schoolId, owner, attempt]);
  const href = (path: string) => campusServiceHref(path, search);
  const to = (view = '') => href('/learning-analytics' + (view ? '?view=' + view : ''));
  const back = (
    <Link className={styles.back} href={to()}>
      返回分析
    </Link>
  );
  const refresh = <button onClick={() => setAttempt((i) => i + 1)}>重新讀取</button>;
  const learn = (
    <Link className={styles.back} href={href('/classroom')}>
      返回學習
    </Link>
  );
  const edit = (
    <Link className={styles.action} href={to('edit')}>
      輸入個人成績
    </Link>
  );
  if (!value || value.attempt !== attempt)
    return (
      <>
        <h2 role="status">正在讀取學習資料</h2>
        <Row label="資料項目">作業紀錄、個人成績、已生成週報</Row>
        {learn}
      </>
    );
  const data = value.data;
  const sources = [
    ['grades', '個人成績'],
    ['submissions', '作業紀錄'],
    ['weekly', '週報'],
    ['courses', '個人課表'],
  ] as const;
  const missing = sources.filter(
    ([k]) => data[k] === null || (k === 'courses' && data.courseSourcesIncomplete),
  );
  const partial = (
    <div className={styles.notice} role="status">
      <h3>學習資料尚未完整讀取</h3>
      <p>尚未確認　{missing.map(([, label]) => label).join('、')}</p>
      {!uid && (
        <SignInPrompt compact>
          <Link href={schoolLoginHref(to(section))}>連接 TronClass</Link>
        </SignInPrompt>
      )}
      {refresh}
    </div>
  );
  if (
    section === 'edit' &&
    uid &&
    data.courseSourcesIncomplete &&
    !data.courses?.length &&
    !data.grades?.length
  ) {
    return (
      <>
        {partial}
        <Link href={href('/timetable')}>查看課表</Link>
        {back}
      </>
    );
  }
  if (section === 'edit')
    return (
      <>
        {data.courseSourcesIncomplete && partial}
        <GradeEditor
          scope={scope}
          courses={data.courses}
          grades={data.grades}
          reportHref={to('gpa')}
          selfHref={to('edit')}
          scheduleHref={href('/timetable')}
          onConfirmed={(grade) =>
            setValue((prev) =>
              prev
                ? {
                    ...prev,
                    data: {
                      ...prev.data,
                      grades: [grade, ...(prev.data.grades || []).filter((g) => g.id !== grade.id)],
                    },
                  }
                : prev,
            )
          }
        />
        {(data.courses === null || data.grades === null) && refresh}
        <Link className={styles.back} href={to()}>
          完成編輯
        </Link>
      </>
    );
  if (section === 'weekly') {
    const r = data.weekly;
    if (r === null)
      return (
        <>
          {partial}
          {back}
        </>
      );
    if (!r)
      return (
        <>
          <h2>尚未取得本週報告</h2>
          <Row label="週報">目前沒有可顯示的已生成報告</Row>
          {refresh}
          {back}
        </>
      );
    if ('unverified' in r)
      return (
        <>
          <h2>本週學習報告</h2>
          <Row label="週次">{r.week}</Row>
          <p role="status">這份既有週報的統計範圍尚未核對。</p>
          {refresh}
          {back}
        </>
      );
    return (
      <>
        <h2>本週學習報告</h2>
        <Row label="週次">{r.week}</Row>
        <Row label="報告摘要">{r.summary}</Row>
        <Row label="準時率">{r.rate === null ? '尚無資料' : `${r.rate}%`}</Row>
        <Row label="繳交作業">{r.submissions} 份</Row>
        <Row label="新成就">{r.achievements} 項</Row>
        <Link className={styles.action} href={to('submissions')}>
          查看作業紀錄
        </Link>
        {back}
      </>
    );
  }
  if (section === 'submissions' || section === 'activity') {
    const rows = data.submissions;
    if (!rows)
      return (
        <>
          {partial}
          {back}
        </>
      );
    if (!rows.length)
      return (
        <>
          <h2>沒有可計算的繳交紀錄</h2>
          <Row label="準時率">尚無資料</Row>
          <Row label="作業紀錄">0 筆</Row>
          {back}
        </>
      );
    if (section === 'activity')
      return (
        <>
          <Activity submissions={rows} />
          {back}
        </>
      );
    const known = rows.filter((r) => r.late !== null);
    const onTime = known.filter((r) => !r.late).length;
    return (
      <>
        <h2>作業繳交狀況</h2>
        <Row label="計算範圍">最近取得的 {rows.length} 筆繳交紀錄</Row>
        <Row label="準時／逾期">
          {onTime} 筆／{known.length - onTime} 筆
        </Row>
        <Row label="準時率">
          {known.length ? `${Math.round((onTime * 100) / known.length)}%` : '尚無資料'}
        </Row>
        {known.length !== rows.length && (
          <p>{rows.length - known.length} 筆尚無法判定準時或逾期。</p>
        )}
        <h3>最近繳交</h3>
        {rows.map((r) => (
          <Row key={r.id} label={r.title}>
            {r.late === null ? '時間待核對' : r.late ? '逾期' : '準時'} ·{' '}
            {r.score === null ? '尚未評分' : `${r.score} 分`}
          </Row>
        ))}
        {back}
      </>
    );
  }
  if (section === 'gpa' || section === 'subjects') {
    if (!data.grades)
      return (
        <>
          {partial}
          {back}
        </>
      );
    const grades = data.grades;
    if (section === 'subjects')
      return (
        <>
          <h2>科目強弱分布</h2>
          {grades.length < 3 ? (
            <p>至少需要 3 門有分數的課程，目前 {grades.length} 門。</p>
          ) : (
            <>
              <Row label="分析範圍">最近取得的最多 6 門有分數課程</Row>
              {grades.slice(0, 6).map((g) => (
                <div className={styles.grid} key={g.id}>
                  <Row label={g.name}>{g.grade} 分</Row>
                  <progress value={g.grade} max={100} aria-label={`${g.name} ${g.grade} 分`} />
                </div>
              ))}
            </>
          )}
          {edit}
          {back}
        </>
      );
    const gpa = calculateLearningAnalyticsGpa(
      grades.map((g) => ({ ...g, credits: g.credits ?? 0 })),
      schoolId,
    );
    const count = gpa?.semesters.length || 0;
    return (
      <>
        <h2>{count >= 2 ? '個人成績 GPA 軌跡' : 'GPA 趨勢尚未形成'}</h2>
        <Row label="換算方式">逐科 4.3 制，依學分加權</Row>
        {count < 2 && <Row label="可計算學期">{count} 個，趨勢需至少 2 個學期</Row>}
        {gpa && (
          <>
            <Row label="整體參考 GPA">{gpa.overall.toFixed(2)}</Row>
            {gpa.semesters.map((t) => (
              <Row key={t.sem} label={t.sem}>
                參考 GPA {t.gpa.toFixed(2)}
              </Row>
            ))}
          </>
        )}
        {grades.some((g) => !g.credits) && <p>缺少可計算學分的課程未計入 GPA。</p>}
        <Link className={styles.action} href={to('edit')}>
          編輯個人成績
        </Link>
        <Link href={href('/grades')}>核對正式成績</Link>
        {back}
      </>
    );
  }
  if (section === 'load') {
    const cs = data.courses;
    if (!cs)
      return (
        <>
          {partial}
          {back}
        </>
      );
    if (!cs.length && data.courseSourcesIncomplete)
      return (
        <>
          {partial}
          <Link href={href('/timetable')}>查看課表</Link>
          {back}
        </>
      );
    if (!cs.length)
      return (
        <>
          <h2>目前課表尚無課程</h2>
          <Row label="可輸入成績的課程">尚無課程</Row>
          <Link className={styles.action} href={href('/timetable')}>
            前往個人課表
          </Link>
          {back}
        </>
      );
    const complete = !data.courseSourcesIncomplete && cs.every((c) => c.credits !== null);
    return (
      <>
        <h2>本學期課程負載</h2>
        {data.courseSourcesIncomplete && partial}
        <Row label="目前課表">
          {cs.length} 門課 ·{' '}
          {complete ? `${cs.reduce((n, c) => n + (c.credits ?? 0), 0)} 學分` : '總學分待確認'}
        </Row>
        {cs.map((c) => (
          <Row key={c.id} label={c.name}>
            {c.credits === null ? '學分未提供' : `${c.credits} 學分`}
          </Row>
        ))}
        <Link className={styles.action} href={href('/timetable')}>
          查看課表
        </Link>
        {back}
      </>
    );
  }
  const empty =
    missing.length === 0 &&
    !data.grades?.length &&
    !data.submissions?.length &&
    !data.courses?.length &&
    !data.weekly;
  return (
    <>
      <Row label="範圍">目前 nuni 帳號與學校</Row>
      {!!missing.length && partial}
      {empty && (
        <div className={styles.notice}>
          <h2>還沒有個人學習紀錄</h2>
          <p>準時繳交率尚無資料可計算。</p>
        </div>
      )}
      {sections.map(([key, title, detail]) => (
        <Link key={key} href={to(key)} className={styles.card}>
          <strong>{title}</strong>
          <small>{detail}</small>
          <span aria-hidden="true">›</span>
        </Link>
      ))}
      {!missing.length && refresh}
      {edit}
      {learn}
    </>
  );
}
