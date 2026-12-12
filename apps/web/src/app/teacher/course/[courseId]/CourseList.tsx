'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { teacherSubmissionListHref } from '@/components/teaching/assignmentDeepLink';
import { Button } from '@/components/ui/Button';
import { type SchoolSearchParams } from '@/lib/pageContext';
import { isTeacherOverviewId } from '@/lib/teacherOverview';
import { watchTeacherAccess, TeacherCourseError, type TeacherScope } from '@/lib/teacherCourse';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { readCourseList, type ListKind } from './courseListData';
import styles from './teacherCourse.module.css';

export type CourseListProps = {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<SchoolSearchParams>;
};
type Result = Awaited<ReturnType<typeof readCourseList>>;

export function CourseList({ params, searchParams, kind }: CourseListProps & { kind: ListKind }) {
  const { courseId } = use(params);
  const search = searchParams ? use(searchParams) : undefined;
  const { user, loading } = useAuth();
  const { schoolId, ready, schoolSearch } = useBrowsingSchoolPageContext(search);
  const [attempt, setAttempt] = useState(0);
  const path = `/teacher/course/${encodeURIComponent(courseId)}`;
  const title = kind === 'members' ? '共同授課成員' : '測驗與題庫';
  return <SiteShell title={title}>
    {!ready ? <SchoolScopePlaceholder /> : loading ? <p role="status">正在確認登入狀態…</p>
      : !isTeacherOverviewId(courseId) ? <p role="alert">課程連結不完整。</p>
      : !user || !isTeacherOverviewId(user.uid) ? <SchoolAccountRequired alternative="請從課程與作業開啟你負責的課程。" returnUrl={`${path}/${kind}${schoolSearch}`} />
      : <>
        <nav className={styles.actions} aria-label="課程工具">
          <Link className="btn" href={`${path}${schoolSearch}`}>回課程工作台</Link>
          <Link className="btn" href={`/teacher${schoolSearch}`}>授課工作台</Link>
          <Button onClick={() => setAttempt(value => value + 1)}>重新讀取</Button>
        </nav>
        <VerifiedList key={JSON.stringify([user.uid, schoolId, courseId, kind, attempt])}
          uid={user.uid} schoolId={schoolId} courseId={courseId} kind={kind} search={schoolSearch} />
      </>}
  </SiteShell>;
}

function VerifiedList({ uid, schoolId, courseId, kind, search }: TeacherScope & { kind: ListKind; search: string }) {
  const [state, setState] = useState<Result | string | null>(null);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const scope = { uid, schoolId, courseId };
    const invalidate = () => {
      if (active) setState('授課權限已變更或無法確認，請重新讀取。');
      active = false;
    };
    void readCourseList(scope, kind, () => active).then(result => {
      if (!active) return;
      stop = watchTeacherAccess(scope, invalidate, result.course.role);
      if (active) setState(result);
    }).catch(error => {
      if (active) setState(error instanceof TeacherCourseError ? error.message : '目前無法讀取課程資料，請重新讀取。');
    });
    return () => { active = false; stop?.(); };
  }, [uid, schoolId, courseId, kind]);
  if (!state) return <p role="status">正在讀取課程資料…</p>;
  if (typeof state === 'string') return <p role="alert">{state}</p>;
  return <section aria-labelledby="list-course-name">
    <h2 id="list-course-name">{state.course.name}</h2>
    {kind === 'quizzes' && <Link className={styles.resource}
      href={`/teacher/course/${encodeURIComponent(courseId)}/question-banks${search}`}>題庫</Link>}
    {state.partial && <p role="status">僅顯示部分資料。</p>}
    {!state.rows.length && !state.partial ? <p>{kind === 'members' ? '目前沒有可確認的授課成員。' : '目前沒有測驗。'}</p> :
      <ul className={styles.toolList}>{state.rows.map(row => <li key={row.id}>
        <div>
          <strong>{row.name}</strong>
          {row.dueAt && <time dateTime={row.dueAt}>截止 {new Date(row.dueAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</time>}
        </div>
        <span>{row.status}</span>
        {row.assignmentId && <Link className={styles.resource} aria-label={`${row.name}：查看繳交`}
          href={teacherSubmissionListHref(courseId, row.assignmentId, search)}>查看繳交</Link>}
      </li>)}</ul>}
  </section>;
}
