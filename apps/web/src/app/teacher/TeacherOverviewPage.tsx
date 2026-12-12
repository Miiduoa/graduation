'use client';

import Link from 'next/link';
import { useState } from 'react';
import { buildPersonalToday } from '@campus/shared';
import { CampusIcon } from '@/components/CampusIcon';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { parseAssignmentFocusId, teacherSubmissionListHref } from '@/components/teaching/assignmentDeepLink';
import { parseSessionFocusId } from '@/components/classroom/sessionDeepLink';
import { isTeacherOverviewId, type TeacherOverviewCourse } from '@/lib/teacherOverview';
import { useTeacherOverview } from '@/lib/useTeacherOverview';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { useDemoRole } from '@/lib/demoRole';
import { TeacherAssignments, type GradeDraftCache } from '@/components/teaching/TeacherAssignments';
import { TeacherRequests } from './TeacherRequests';
import styles from './teacherOverview.module.css';

const PAGE_TITLE = '授課工作台';
const timestamp = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function courseHref(courseId: string, schoolId: string, tail = '') {
  return `/teacher/course/${encodeURIComponent(courseId)}${tail}?campus=${encodeURIComponent(schoolId)}`;
}

export function TeacherOverviewPage({ leaveApiEnabled }: { leaveApiEnabled: boolean }) {
  const { user, loading } = useAuth();
  const school = useSelectedSchool();
  const [demoRole] = useDemoRole();
  const schoolId = school.selectedSchoolId ?? '';
  const ready = !school.loading && school.catalogStatus !== 'loading' && school.catalogStatus !== 'error'
    && isTeacherOverviewId(schoolId) && schoolId !== 'all';
  if (loading) return <SiteShell title={PAGE_TITLE}><p role="status">正在確認登入狀態…</p></SiteShell>;
  if (!ready) return <SiteShell title={PAGE_TITLE}><SchoolScopePlaceholder /></SiteShell>;
  if (!user || !isTeacherOverviewId(user.uid)) return <SiteShell title={PAGE_TITLE}>
    <SchoolAccountRequired returnUrl={`/teacher?campus=${encodeURIComponent(schoolId)}`} alternative="請從課程與作業開啟你負責的課程。" />
    <Link className="btn" href={`/classroom?campus=${encodeURIComponent(schoolId)}`}>課程與作業</Link>
  </SiteShell>;
  return <TeacherOverviewContent key={JSON.stringify([user.uid, schoolId, demoRole])} uid={user.uid} schoolId={schoolId}
    schoolName={school.selectedSchool?.name ?? ''} leaveApiEnabled={leaveApiEnabled} />;
}

type Scope = { uid: string; schoolId: string };
type Courses = { courses: TeacherOverviewCourse[]; schoolId: string };

function TodayClasses({ uid, schoolId, courses, now }: Scope & Courses & { now: Date }) {
  const records = usePersonalTodayRecords();
  const timetable = `/timetable?campus=${encodeURIComponent(schoolId)}`;
  const scoped = records.schoolId === schoolId && records.context.scope.owner === `school:${uid}`;
  const loading = records.context.loading || (scoped && !records.loaded);
  const verified = new Map(courses.map(course => [course.id, course]));
  // A timetable title, even if unique, does not establish a course link or teacher access.
  const meetings = !scoped || loading || records.error ? [] : buildPersonalToday(
    [...records.imported.records, ...(records.manual ?? [])], { schoolId, now },
  ).today.flatMap(entry => {
    const course = verified.get(entry.row.linkedCourseId ?? '');
    return course ? [{ ...entry, course }] : [];
  });
  return <section className={styles.panel} aria-labelledby="teacher-today">
    <div className={styles.heading}>
      <h2 id="teacher-today">今天授課</h2>
      <Link href={timetable}>課表</Link>
    </div>
    {loading ? <p role="status">正在讀取課表…</p>
      : !scoped ? <p>目前無法確認授課帳號的課表。</p>
      : records.error ? <div className={styles.heading}>
        <p role="alert">目前無法讀取課表。</p>
        <Button onClick={records.retry}>重新讀取課表</Button>
      </div>
      : meetings.length === 0 ? <p>今天沒有已連結的授課時段。</p>
      : meetings.map(({ course, row, startTime, startAt }) => (
        <Link className={styles.meeting} key={JSON.stringify([row.id, startAt])}
          href={courseHref(course.id, schoolId)}>
          <time dateTime={new Date(startAt).toISOString()}>{startTime}</time>
          <span>{course.name}
            {(row.className || row.location) && <span>{[row.className, row.location].filter(Boolean).join('・')}</span>}
          </span>
        </Link>
      ))}
  </section>;
}

function AssignmentQueue({ courses, schoolId, partial, refresh }: Courses & { partial: boolean; refresh: () => void }) {
  const [current, setCurrent] = useState('');
  const [completed, setCompleted] = useState<string[]>([]);
  const [drafts] = useState<GradeDraftCache>(() => new Map());
  const rows = courses.flatMap(course => course.assignments.map(work => ({ course, work })))
    .sort((a, b) => b.work.pending - a.work.pending || (a.work.dueAt ?? '9999').localeCompare(b.work.dueAt ?? '9999'));
  const pending = rows.reduce((count, { work }) => count + work.pending, 0);
  const keyOf = (row: typeof rows[number]) => JSON.stringify([row.course.id, row.work.id]);
  const selected = rows.find(row => keyOf(row) === current);
  const next = rows.find(row => (row.work.pending > 0 || row.work.partial) && keyOf(row) !== current && !completed.includes(keyOf(row)));
  if (selected) return <section className={styles.panel} aria-label="逐份批改">
    <div className={styles.heading}>
      <h2>批改與成績</h2>
      <Button onClick={() => { setCurrent(''); setCompleted([]); refresh(); }}>返回授課總覽</Button>
    </div>
    <Select label="選擇課程與作業" value={current} onChange={event => setCurrent(event.target.value)}
      options={rows.map(row => ({ value: keyOf(row), label: `${row.course.name}・${row.work.title}` }))} />
    <Link href={courseHref(selected.course.id, schoolId, '/gradebook')}>成績冊</Link>
    <TeacherAssignments key={current} schoolId={schoolId} courseId={selected.course.id}
      assignments={[selected.work]} refresh={refresh} continuous={{ assignmentId: selected.work.id, drafts,
        next: next ? () => { setCompleted(previous => [...previous, current]); setCurrent(keyOf(next)); } : undefined }} />
  </section>;
  return <section className={styles.panel} aria-labelledby="teacher-queue">
    <div className={styles.heading}>
      <h2 id="teacher-queue">待批改 <span>{count(pending, partial)}</span></h2>
      {courses.length === 1 ? <Link href={courseHref(courses[0].id, schoolId, '/gradebook')}>成績冊</Link>
        : <a href="#teacher-management">成績冊</a>}
    </div>
    {next && <Button variant="primary" onClick={() => setCurrent(keyOf(next))}>逐份批改</Button>}
    {!rows.length ? <p>{partial ? '目前無法確認完整的作業清單。' : '目前沒有已發布的作業。'}</p> :
      <div role="table" aria-label="授課課程" className={styles.table}>
        <div className={styles.tableHeading} role="row">
          <span role="columnheader">作業</span><span role="columnheader">課程</span>
          <span role="columnheader">收件狀態</span><span role="columnheader">處理</span>
        </div>
        {rows.map(({ course, work }) => {
          const label = work.pending > 0 ? '開始批改' : '查看繳交';
          const direct = parseAssignmentFocusId(work.id) === work.id;
          const href = direct ? teacherSubmissionListHref(course.id, work.id, `campus=${encodeURIComponent(schoolId)}`)
            : courseHref(course.id, schoolId);
          return <div role="row" key={JSON.stringify([course.id, work.id])} className={styles.courseRow}>
            <div role="cell">{work.title}
              {work.dueAt ? <time dateTime={work.dueAt}>截止 {timestamp.format(new Date(work.dueAt))}</time>
                : <span className={styles.deadline}>未提供期限</span>}
            </div>
            <div role="cell"><Link href={courseHref(course.id, schoolId)}>{course.name}</Link></div>
            <div role="cell">{work.pending > 0 ? `${count(work.pending, work.partial)} 份待批改`
              : work.partial ? '收件待確認' : '暫無待批改'}</div>
            <div role="cell"><Link className={styles.review} href={href} prefetch={false}
              aria-label={`${course.name}・${work.title}：${direct ? label : '開啟課程'}`}>{direct ? label : '開啟課程'}</Link></div>
          </div>;
        })}
      </div>}
  </section>;
}

function count(value: number, partial: boolean) {
  return partial ? value > 0 ? `至少 ${value}` : '待確認' : String(value);
}

function CourseManagement({ courses, schoolId }: Courses) {
  const [selection, setSelection] = useState('');
  const course = courses.find(item => item.id === selection) ?? courses[0];
  return <section className={styles.panel} aria-labelledby="teacher-management">
    <div className={styles.heading}>
      <h2 id="teacher-management" tabIndex={-1}>課程管理</h2>
    </div>
    {courses.length > 1 && <Select aria-label="選擇授課課程" value={course.id}
      onChange={event => setSelection(event.target.value)}
      options={courses.map(item => ({ value: item.id, label: item.name }))} />}
    <nav className={styles.tools} aria-label={`${course.name}課程工具`}>
      <Link href={courseHref(course.id, schoolId)}>
        <CampusIcon name="course" />{course.name}<CampusIcon name="chevron" size={18} />
      </Link>
      <Link href={courseHref(course.id, schoolId, '/modules')}>
        <CampusIcon name="library" />教材與單元<CampusIcon name="chevron" size={18} />
      </Link>
      {courses.length > 1 && <Link href={courseHref(course.id, schoolId, '/gradebook')}>
        <CampusIcon name="timetable" />成績冊<CampusIcon name="chevron" size={18} />
      </Link>}
      <Link href={courseHref(course.id, schoolId, '/quizzes')}>
        <CampusIcon name="orders" />測驗與題庫<CampusIcon name="chevron" size={18} />
      </Link>
      <Link href={courseHref(course.id, schoolId, '/members')}>
        <CampusIcon name="people" />共同授課成員<CampusIcon name="chevron" size={18} />
      </Link>
    </nav>
  </section>;
}

function TeacherOverviewContent({ uid, schoolId, schoolName, leaveApiEnabled }: Scope & {
  schoolName: string; leaveApiEnabled: boolean;
}) {
  const { state, refresh } = useTeacherOverview(schoolId);
  const [now, setNow] = useState(() => new Date());
  const today = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'long',
    day: 'numeric', weekday: 'long' }).format(now);
  const data = state?.status === 'ready' ? state.data : undefined;
  const sessions = data?.courses.flatMap(course => course.sessions.map(session => ({ ...session, course }))) ?? [];
  const startable = data?.courses.filter(course => course.canStartAttendance && !course.sessions.length) ?? [];
  const busy = !state || state.status === 'loading';
  const campus = `?campus=${encodeURIComponent(schoolId)}`;
  return <SiteShell showAcademicNavigation={false}>
    <div className={styles.overview}>
      <header className={styles.toolbar}>
        <div>
          <h1>{PAGE_TITLE}</h1>
          <p>{today}{schoolName ? ` · ${schoolName}` : ''}</p>
        </div>
        <div className={styles.actions}>
          <Button type="button" onClick={() => { setNow(new Date()); refresh(); }} disabled={busy}>
            {busy ? '讀取中…' : '重新讀取'}
          </Button>
          {startable.length === 1 && !sessions.length
            ? <Link className="btn primary" href={courseHref(startable[0].id, schoolId, '/attendance')}>開啟點名</Link>
            : (startable.length > 0 || sessions.length > 0) && <a className="btn primary" href="#teacher-attendance">開啟點名</a>}
        </div>
      </header>
      {busy && <p role="status">正在確認授課課程與待批作業…</p>}
      {state?.status === 'error' && <p role="alert" className={styles.error}>{state.error}</p>}
      {data?.partial && <p role="status" className={styles.error}>部分授課資料尚未完整取得，請重新讀取。</p>}
      {data && data.courses.length === 0 && <p>{data.partial ? '目前無法確認完整的授課課程。' : '目前沒有可確認的授課課程。'}</p>}
      {data && data.courses.length > 0 ? <div className={styles.columns}>
        <div className={styles.stack}>
          <TodayClasses uid={uid} schoolId={schoolId} courses={data.courses} now={now} />
          <AssignmentQueue schoolId={schoolId} courses={data.courses} partial={data.partial} refresh={refresh} />
        </div>
        <div className={styles.stack}>
          <TeacherRequests uid={uid} schoolId={schoolId} leaveApiEnabled={leaveApiEnabled} />
          <CourseManagement courses={data.courses} schoolId={schoolId} />
          <section className={styles.panel} aria-labelledby="teacher-attendance">
            <h2 id="teacher-attendance" tabIndex={-1}>點名進行中 <span>{count(sessions.length, data.partial)}</span></h2>
            {sessions.map(session => {
              const direct = parseSessionFocusId(session.id) === session.id;
              const href = courseHref(session.course.id, schoolId, '/attendance') +
                (direct ? `&sessionId=${encodeURIComponent(session.id)}` : '');
              return <article key={JSON.stringify([session.course.id, session.id])} className={styles.session}>
                <h3>{session.course.name}</h3>
                {session.startedAt && <time dateTime={session.startedAt}>{timestamp.format(new Date(session.startedAt))}</time>}
                {session.attendeeCount !== null && <p>已簽到 {session.attendeeCount} 人</p>}
                <Link className="btn primary" href={href}
                  aria-label={`${session.course.name}：${direct ? '查看這次點名' : '點名紀錄'}`}>{direct ? '查看點名' : '點名紀錄'}</Link>
              </article>;
            })}
            {startable.map(course => <div key={course.id} className={styles.startRow}>
              <h3>{course.name}</h3><Link className="btn" href={courseHref(course.id, schoolId, '/attendance')}
                aria-label={`${course.name}：開始點名`}>開始點名</Link>
            </div>)}
            {!sessions.length && !startable.length && <p>{data.partial ? '目前無法確認所有點名場次。' : '目前沒有進行中的點名。'}</p>}
          </section>
        </div>
      </div> : null}
      <nav className={styles.actions} aria-label="教學工作">
        <Link className="btn" href={`/classroom${campus}&courses=teaching`}>
          <CampusIcon name="course" size={20} />授課課程<span aria-hidden="true">→</span>
        </Link>
        <Link className="btn" href={`/classroom/review${campus}&courses=teaching`}>
          <CampusIcon name="calendar" size={20} />批閱工作台<span aria-hidden="true">→</span>
        </Link>
        {!data?.courses.length && <>
          <Link className="btn" href={`/teacher/appeals${campus}`}>課務申訴審核</Link>
          <Link className="btn" href={`/leave/review${campus}`}>請假核閱</Link>
          <Link className="btn" href={`/timetable${campus}`}>課表</Link>
        </>}
      </nav>
    </div>
  </SiteShell>;
}
