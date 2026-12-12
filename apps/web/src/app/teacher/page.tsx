'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button } from '@/components/ui/Button';
import { teacherSubmissionListHref } from '@/components/teaching/assignmentDeepLink';
import { isTeacherOverviewId } from '@/lib/teacherOverview';
import { useTeacherOverview } from '@/lib/useTeacherOverview';
import styles from './teacherOverview.module.css';

const PAGE_TITLE = '今天的教學';
function dateLabel(value: string) {
  return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}
function courseHref(courseId: string, schoolId: string, tail = '') {
  return `/teacher/course/${encodeURIComponent(courseId)}${tail}?campus=${encodeURIComponent(schoolId)}`;
}

export default function TeacherOverviewPage() {
  const { user, loading } = useAuth();
  const school = useSelectedSchool();
  const schoolId = school.selectedSchoolId ?? '';
  const ready = !school.loading && school.catalogStatus !== 'loading' && school.catalogStatus !== 'error' && !!schoolId;
  if (loading) return <SiteShell title={PAGE_TITLE}><p role="status">正在確認登入狀態…</p></SiteShell>;
  if (!ready) return <SiteShell title={PAGE_TITLE}><SchoolScopePlaceholder /></SiteShell>;
  if (!user || !isTeacherOverviewId(user.uid)) return <SiteShell title={PAGE_TITLE}>
    <SchoolAccountRequired returnUrl={`/teacher?campus=${encodeURIComponent(schoolId)}`} alternative="請從課程與作業開啟你負責的課程。" />
    <Link className="btn" href={`/classroom?campus=${encodeURIComponent(schoolId)}`}>課程與作業</Link>
  </SiteShell>;
  return <TeacherOverviewContent key={JSON.stringify([user.uid, schoolId])} schoolId={schoolId}
    schoolName={school.selectedSchool?.name ?? ''} />;
}

function TeacherOverviewContent({ schoolId, schoolName }: { schoolId: string; schoolName: string }) {
  const { state, refresh } = useTeacherOverview(schoolId);
  const [today] = useState(() => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'long',
    day: 'numeric', weekday: 'long' }).format(new Date()));
  const data = state?.status === 'ready' ? state.data : undefined;
  const pending = data?.courses.reduce((sum, course) => sum + course.assignments.reduce((count, item) => count + item.pending, 0), 0) ?? 0;
  const sessions = data?.courses.flatMap(course => course.sessions.map(session => ({ ...session, course }))) ?? [];
  const startable = data?.courses.filter(course => course.canStartAttendance && !course.sessions.length) ?? [];
  const busy = !state || state.status === 'loading';
  const count = (value: number) => data?.partial ? value > 0 ? `至少 ${value}` : '待確認' : String(value);
  return <SiteShell title={PAGE_TITLE} showAcademicNavigation={false}>
    <div className={styles.overview}>
      <div className={styles.toolbar}>
        <p>{today}{schoolName ? ` · ${schoolName}` : ''}</p>
        <div className={styles.actions}>
          <Button type="button" onClick={refresh} disabled={busy}>{busy ? '讀取中…' : '重新讀取'}</Button>
          {!!startable.length && <a className="btn primary" href="#teacher-attendance">開始點名</a>}
        </div>
      </div>
      {busy && <p role="status">正在確認授課課程與待批作業…</p>}
      {state?.status === 'error' && <p role="alert" className={styles.error}>{state.error}</p>}
      {data && <>
        {data.partial && <p role="status" className={styles.error}>部分授課資料尚未完整取得，請重新讀取。</p>}
        <dl className={styles.totals}>
          <div><dt>待批繳交</dt><dd>{count(pending)}</dd></div>
          <div><dt>點名進行中</dt><dd>{count(sessions.length)}</dd></div>
        </dl>
        <div className={styles.columns}>
          <section aria-labelledby="teacher-courses-heading" className={styles.courses}>
            <h2 id="teacher-courses-heading">授課課程</h2>
            {data.courses.length === 0 ? <p>{data.partial ? '目前無法確認完整的授課課程。' : '目前沒有可確認的授課課程。'}</p> :
              <div className={styles.courseList} role="table" aria-label="授課課程">
                <div className={styles.tableHeading} role="row"><span role="columnheader">課程</span><span role="columnheader">今天的工作</span>
                  <span role="columnheader">期限</span><span role="columnheader">操作</span></div>
                {data.courses.map(course => {
                  const work = course.assignments.find(item => item.pending > 0) ?? course.assignments[0];
                  const href = work ? teacherSubmissionListHref(course.id, work.id, `campus=${encodeURIComponent(schoolId)}`)
                    : courseHref(course.id, schoolId);
                  return <div role="row" key={course.id} className={styles.courseRow}>
                    <div role="cell"><Link href={courseHref(course.id, schoolId)}>{course.name}</Link></div>
                    <div role="cell">{work ? <>{work.title}{work.pending > 0 && <span className={styles.pending}>待批 {work.partial ? '至少 ' : ''}{work.pending}</span>}</> : '課程與作業'}</div>
                    <div role="cell">{work?.dueAt ? <time dateTime={work.dueAt}>{dateLabel(work.dueAt)}</time> : '未提供期限'}</div>
                    <div role="cell"><Link href={href} aria-label={`${course.name}${work ? `・${work.title}` : ''}：${work?.pending ? '開始批改' : work ? '查看繳交' : '開啟課程'}`}>
                      {work?.pending ? '開始批改' : work ? '查看繳交' : '開啟課程'}</Link></div>
                  </div>;
                })}
              </div>}
          </section>
          <section aria-labelledby="teacher-attendance" className={styles.attendance}>
            <h2 id="teacher-attendance" tabIndex={-1}>課堂點名</h2>
            {sessions.map(session => <article key={`${session.course.id}:${session.id}`} className={styles.session}>
              <h3>{session.course.name}</h3>
              <p className={styles.active}>點名進行中</p>
              {session.startedAt && <time dateTime={session.startedAt}>{dateLabel(session.startedAt)}</time>}
              {session.attendeeCount !== null && <p>已簽到 {session.attendeeCount} 人</p>}
              <Link className="btn primary" href={`${courseHref(session.course.id, schoolId, '/attendance')}&sessionId=${encodeURIComponent(session.id)}`}
                aria-label={`${session.course.name}：查看這次點名`}>查看點名</Link>
            </article>)}
            {startable.map(course => <div key={course.id} className={styles.startRow}>
              <h3>{course.name}</h3><Link className="btn" href={courseHref(course.id, schoolId, '/attendance')}
                aria-label={`${course.name}：開始點名`}>開始點名</Link>
            </div>)}
            {!sessions.length && !startable.length && <p>目前沒有進行中的點名。</p>}
          </section>
        </div>
      </>}
      <nav className={styles.links} aria-label="教學工作">
        <Link href={`/classroom?campus=${encodeURIComponent(schoolId)}`}>授課課程</Link>
        <Link href={`/teacher/appeals?campus=${encodeURIComponent(schoolId)}`}>課務申訴審核</Link>
        <Link href={`/timetable?campus=${encodeURIComponent(schoolId)}`}>課表</Link>
      </nav>
    </div>
  </SiteShell>;
}
