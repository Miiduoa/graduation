'use client';

import { SchoolCourseLink } from '@/components/academic/SchoolCourseLink';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { useSchoolLmsReadonlyEnabled, useTronClassIntegrationEnabled } from '@/components/SchoolLmsReadonlyProvider';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolLearningLinks } from '@/components/academic/SchoolLearningLinks';
import { getPublicSchoolInfo } from '@campus/shared/src/publicSchoolInfo';
import { PublicCourseSearch } from './PublicCourseSearch';
import { SiteShell } from '@/components/SiteShell';
import { SchoolCourseReconciliation } from '@/components/academic/SchoolCourseReconciliation';
import { AcademicConnectionError } from '@/lib/academicClient';
import { currentSemesterCode, formatSemester, normalizeSemesterCode } from '@/lib/academicRecords';
import { isOfficialAcademicSchool } from '@/lib/academicOfficialSchool';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSignInOptions } from '@/lib/signInOptions';
import { loadTronClassCourses, type SchoolLmsSnapshot, type TronClassCourseStatus } from '@/lib/tronClassCourses';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import styles from '@/components/academic/academic.module.css';
import courseStyles from './schoolCourses.module.css';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { ExternalMark } from '@/components/ExternalMark';

const STATUS_LABELS: Record<TronClassCourseStatus, string> = {
  ongoing: '進行中', completed: '已結束', upcoming: '未開始',
};
const COURSE_STATUSES: TronClassCourseStatus[] = ['ongoing', 'completed', 'upcoming'];
const LMS_CONNECTING_RETRY_LIMIT = 5;
const LMS_CONNECTING_RETRY_MS = 10_000;
type CourseReadState = {
  scope: string;
  status: 'loading' | 'ready' | 'error';
  snapshot?: SchoolLmsSnapshot;
  refreshing?: boolean;
  error?: unknown;
};

function Courses({ uid, schoolId, returnUrl }: { uid: string; schoolId: 'pu'; returnUrl: string }) {
  const integrated = useTronClassIntegrationEnabled();
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const options = useSignInOptions(undefined, true, 'school');
  const [status, setStatus] = useState<TronClassCourseStatus>('ongoing');
  const [search, setSearch] = useState('');
  const [reload, setReload] = useState(0);
  const [autoTries, setAutoTries] = useState(0);
  const [state, setState] = useState<CourseReadState | null>(null);
  const scope = JSON.stringify([uid, schoolId, status, reload]);

  useEffect(() => {
    let active = true;
    void loadTronClassCourses(uid, status, schoolId).then((snapshot) => {
      if (!active) return;
      if (snapshot.ownerUid !== uid || snapshot.schoolId !== schoolId || snapshot.status !== status) {
        throw new AcademicConnectionError('unavailable');
      }
      setState({ scope, status: 'ready', snapshot });
    }).catch((error: unknown) => {
      if (active) setState({ scope, status: 'error', error });
    });
    return () => { active = false; };
  }, [uid, schoolId, status, scope, reload]);

  const visible = state?.scope === scope ? state : null;
  const snapshot = visible?.status === 'ready' ? visible.snapshot : undefined;
  const { rows, otherTermRows } = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const currentTerm = currentSemesterCode();
    const current: NonNullable<typeof snapshot>['courses'] = [];
    const otherTerms: NonNullable<typeof snapshot>['courses'] = [];
    for (const course of snapshot?.courses ?? []) {
      if (query && ![course.name, course.code, ...course.teachers]
        .some((value) => value.toLocaleLowerCase().includes(query))) continue;
      // 進行中先列本學期的課；TronClass 仍標進行中的舊學期課（109、112 的舊課、展示課）
      // 收進下方「其他學期」，不混進本學期清單，也不藏起來。學期未提供的課程留在本學期。
      const term = normalizeSemesterCode(course.semester);
      (status === 'ongoing' && term && term !== currentTerm ? otherTerms : current).push(course);
    }
    return { rows: current, otherTermRows: otherTerms };
  }, [snapshot, search, status]);
  const error = visible?.error;
  const courseCard = (course: (typeof rows)[number]) => <li key={course.id}>
    <p className={courseStyles.code}>{course.code || '課程代碼未提供'}</p>
    <h2>{course.name}</h2>
    <dl>
      <div><dt>授課教師</dt><dd>{course.teachers.length ? course.teachers.join('、') : '未提供'}</dd></div>
      <div><dt>學期</dt><dd>{formatSemester(course.semester)}</dd></div>
    </dl>
    <div className={courseStyles.cardActions}>
      <SchoolCourseLink id={course.id} name={course.name} status={status} />
      {schoolLmsEnabled && (!integrated || status === 'completed') && (
        <Link href={`/school-lms?course=${course.id}&campus=${schoolId}`}>本課作業與教材</Link>
      )}
    </div>
  </li>;
  const reason = error instanceof AcademicConnectionError ? error.reason : 'unavailable';
  const connecting = reason === 'connecting';
  const needsLogin = reason === 'reconnect' || reason === 'permission';
  useEffect(() => {
    if (!connecting || autoTries >= LMS_CONNECTING_RETRY_LIMIT) return;
    const timer = window.setTimeout(() => {
      setAutoTries((value) => value + 1);
      setReload((value) => value + 1);
    }, LMS_CONNECTING_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [connecting, autoTries, scope]);
  function selectStatus(next: TronClassCourseStatus) {
    if (next === status) return;
    setStatus(next);
    setAutoTries(0);
    setReload((value) => value + 1);
  }
  function refreshCourses() {
    const next = reload + 1;
    const nextScope = JSON.stringify([uid, schoolId, status, next]);
    setState((previous) => previous?.scope === scope && previous.status === 'ready'
      ? { ...previous, scope: nextScope, refreshing: true }
      : { scope: nextScope, status: 'loading' });
    setReload(next);
  }

  const workspaceEntry = integrated
    ? <Link className="btn" href={tronClassWorkspaceHref()}>開啟我的玩課雲課程</Link>
    : <a className="btn" href="https://tronclass.pu.edu.tw/" target="_blank" rel="noopener noreferrer">前往 WOW Class<ExternalMark /></a>;
  return (
    <>
      <div className={courseStyles.toolbar}>
        <div className={styles.segment} role="tablist" aria-label="WOW Class 課程狀態">
          {(Object.entries(STATUS_LABELS) as [TronClassCourseStatus, string][]).map(([value, label]) => (
            <button key={value} id={`courses-tab-${value}`} type="button" role="tab"
              aria-selected={status === value} aria-controls="school-course-results"
              tabIndex={status === value ? 0 : -1}
              onKeyDown={(event) => {
                const index = COURSE_STATUSES.indexOf(value);
                const next = event.key === 'ArrowRight' ? COURSE_STATUSES[(index + 1) % COURSE_STATUSES.length]
                  : event.key === 'ArrowLeft' ? COURSE_STATUSES[(index + COURSE_STATUSES.length - 1) % COURSE_STATUSES.length]
                  : event.key === 'Home' ? COURSE_STATUSES[0]
                  : event.key === 'End' ? COURSE_STATUSES[COURSE_STATUSES.length - 1] : null;
                if (!next) return;
                event.preventDefault();
                selectStatus(next);
                document.getElementById(`courses-tab-${next}`)?.focus();
              }}
              onClick={() => selectStatus(value)}>{label}</button>
          ))}
        </div>
        <label className={styles.field}>
          搜尋課程、代碼或老師
          <input type="search" placeholder="例如：統計學、王老師" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      <section id="school-course-results" role="tabpanel" aria-labelledby={`courses-tab-${status}`}>
        {!visible || visible.status === 'loading' ? (
          <div className={styles.status} role="status">正在讀取 WOW Class 課程…</div>
        ) : visible.status === 'error' ? (
          connecting ? (
            <section className={styles.status} role="status">
              <h2>正在連線 WOW Class</h2>
              <p>{autoTries >= LMS_CONNECTING_RETRY_LIMIT
                ? '尚未連上 WOW Class。可以手動重新讀取，或稍後再到這頁查看。'
                : '正在連線 WOW Class，約需 1 分鐘。連線完成後會自動再讀取課程。'}</p>
              <div className={styles.actions}>
                <button type="button" className="btn primary" onClick={refreshCourses}>重新讀取課程</button>
                {workspaceEntry}
              </div>
            </section>
          ) : needsLogin && !options.loading && !options.studentId && integrated ? (
            // 已用 TronClass 登入的學校身分沒有學號登入的 WOW Class 連線；同一份課程在玩課雲頁讀得到。
            <section className={styles.status} role="status">
              <h2>課程在玩課雲頁查看</h2>
              <div className={styles.actions}>
                <Link className="btn primary" href={tronClassWorkspaceHref()}>開啟我的玩課雲課程</Link>
              </div>
            </section>
          ) : needsLogin && !options.loading && !options.studentId ? (
            <>
              <SchoolAccountRequired returnUrl={returnUrl} alternative="可從玩課雲查看課程。" />
              {workspaceEntry}
            </>
          ) : (
            <section className={styles.status} role="alert">
              <h2>{needsLogin ? '請重新連線 WOW Class' : '暫時無法讀取 WOW Class 課程'}</h2>
              <p>{needsLogin
                ? '這次學號登入未能建立 WOW Class 連線，或連線已到期。請重新連線，或從玩課雲課程入口查看課堂。'
                : `${loadFailureCopy(error, { online: navigator.onLine })}。成績與學分可從 e 校園資料頁分別查看。`}</p>
              <div className={styles.actions}>
                {needsLogin && options.studentId ? (
                  <Link className="btn primary" href={`/login?reconnect=school&returnUrl=${encodeURIComponent(returnUrl)}`}>重新連線 TronClass</Link>
                ) : <button type="button" className="btn primary" onClick={refreshCourses}>重新讀取課程</button>}
                {workspaceEntry}
              </div>
            </section>
          )
        ) : snapshot ? (
          <>
            <div className={courseStyles.source} aria-busy={visible.refreshing || undefined}>
              <div>
                <p className={courseStyles.count}>{STATUS_LABELS[status]} · {rows.length} 門課程</p>
                <p>來源：靜宜大學 WOW Class · {new Date(snapshot.fetchedAt).toLocaleString('zh-TW', {
                  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })} 讀取</p>
              </div>
              <button type="button" className="btn" disabled={visible.refreshing} onClick={refreshCourses}>
                {visible.refreshing ? '更新中…' : '更新課程'}
              </button>
            </div>
            {!visible.refreshing ? <SchoolCourseReconciliation
              key={`${snapshot.status}:${snapshot.fetchedAt}`}
              uid={uid} schoolId={schoolId} lms={snapshot} returnUrl={returnUrl}
              canReconnect={Boolean(!options.loading && options.studentId)}
            /> : null}
            {search.trim() && <p className={styles.resultCount} role="status">
              找到 {rows.length + otherTermRows.length} 門課程
              <button type="button" onClick={() => setSearch('')}>清除搜尋</button>
            </p>}
            {rows.length ? <ul className={courseStyles.courses}>
              {rows.map(courseCard)}
            </ul> : otherTermRows.length ? null : <div className={styles.status} role="status">
              <h2>{snapshot.courses.length ? '沒有符合搜尋條件的課程' : `WOW Class 這次未回傳${STATUS_LABELS[status]}課程`}</h2>
              <p>{snapshot.courses.length ? '試試課程名稱、四碼代碼或老師姓名。' : '可以切換課程狀態，或至學校平臺核對；這不表示沒有正式選課紀錄。'}</p>
            </div>}
            {otherTermRows.length ? <details className={courseStyles.otherTerms} open={!rows.length || undefined}>
              <summary>其他學期 · {otherTermRows.length} 門課程</summary>
              <ul className={courseStyles.courses}>{otherTermRows.map(courseCard)}</ul>
            </details> : null}
          </>
        ) : null}
      </section>
      {visible?.status === 'error' ? <SchoolCourseReconciliation
        key={`academic-only:${scope}`}
        uid={uid} schoolId={schoolId} lms={null} returnUrl={returnUrl}
        canReconnect={Boolean(!options.loading && options.studentId)}
      /> : null}
      <p className={styles.note}>跨課程的作業、公告與教材請到「作業與教材」。</p>
    </>
  );
}

export default function SchoolCoursesPage() {
  const integrated = useTronClassIntegrationEnabled();
  const { user, loading, error } = useAuth();
  const path = usePathname();
  const params = useSearchParams();
  const browse = useCampusBrowseContext({
    school: params.get('school') ?? undefined,
    schoolId: params.get('schoolId') ?? undefined,
    campus: params.get('campus') ?? undefined,
  });
  const returnUrl = `${path}${browse.schoolSearch}`;
  return (
    <SiteShell title="校方課程">
      {browse.status === 'loading' || (isOfficialAcademicSchool(browse.schoolId) && loading) ? (
        <div className={styles.status} role="status">正在確認學校與帳號…</div>
      ) : browse.status === 'error' || (isOfficialAcademicSchool(browse.schoolId) && error) ? (
        <section className={styles.status} role="alert"><h2>暫時無法確認學校與帳號</h2><p>請重新整理後再讀取課程。</p></section>
      ) : browse.status !== 'ready' || !browse.schoolId ? (
        <section className={styles.status}><h2>請先選擇一所學校</h2><p>選好學校後，再連線該校的學習平臺。</p>
          {browse.status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}</section>
      ) : !isOfficialAcademicSchool(browse.schoolId) ? (
        <>
          {(browse.schoolId === 'ncnu' || browse.schoolId === 'nthu') && getPublicSchoolInfo(browse.schoolId, browse.schoolName) && (
            <PublicCourseSearch key={browse.schoolId} schoolId={browse.schoolId} schoolName={browse.schoolName}
              schoolSearch={browse.schoolSearch} queryParameters={params.getAll('q')}
              weekdayParameters={params.getAll('weekday')} creditsParameters={params.getAll('credits')} />
          )}
          <SchoolLearningLinks schoolId={browse.schoolId} schoolName={browse.schoolName} courseSearch={browse.schoolSearch} integrated={integrated} />
        </>
      ) : !user ? (
        <>
          <SchoolLearningLinks schoolId={browse.schoolId} schoolName={browse.schoolName} courseSearch={browse.schoolSearch} integrated={integrated} />
          {integrated ? (
            <details className={styles.status}>
              <summary>查看校方課表對照與歷年課程</summary>
              <SchoolAccountRequired returnUrl={returnUrl} alternative="連線後可查詢校方課表對照與歷年課程。" />
            </details>
          ) : <SchoolAccountRequired returnUrl={returnUrl} alternative="請先至 WOW Class 查看課程。" />}
        </>
      ) : <Courses key={`${user.uid}:${browse.schoolId}`} uid={user.uid} schoolId={browse.schoolId} returnUrl={returnUrl} />}
    </SiteShell>
  );
}
