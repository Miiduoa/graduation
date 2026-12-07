'use client';

import Link from 'next/link';
import { use } from 'react';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { useTeacherCourse } from '@/lib/useTeacherCourse';
import {
  parseAssignmentFocusId,
  teacherSubmissionListHref,
} from '@/components/teaching/assignmentDeepLink';
import { TeacherAssignments } from '@/components/teaching/TeacherAssignments';
import { PageSkeleton } from '@/components/ui/PageSkeleton';
import { StatusView } from '@/components/ui/StatusView';
import local from './teacherCourse.module.css';
import { ExternalMark } from '@/components/ExternalMark';

export default function TeacherCoursePage(props: {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<{
    school?: string;
    schoolId?: string;
    campus?: string;
    assignmentId?: string;
  }>;
}) {
  const { courseId } = use(props.params);
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { ready, schoolId, schoolSearch: q } = useBrowsingSchoolPageContext(searchParams);
  const { state, refresh, authLoading, signedIn } = useTeacherCourse(
    ready ? schoolId : '',
    courseId,
    'workspace',
  );
  const workspace =
    state?.status === 'ready' && state.data && 'modules' in state.data ? state.data : null;
  const path = `/teacher/course/${encodeURIComponent(courseId)}`;
  const assignmentId = parseAssignmentFocusId(searchParams?.assignmentId);
  const studentPath = `/course/${encodeURIComponent(courseId)}`;
  return (
    <SiteShell title={workspace?.course.name ?? '課程工作台'}>
      {!ready ? (
        <SchoolScopePlaceholder />
      ) : authLoading ? (
        <PageSkeleton label="確認登入狀態…" rows={3} toolbar={false} />
      ) : !signedIn ? (
        <SchoolAccountRequired
          returnUrl={
            assignmentId ? teacherSubmissionListHref(courseId, assignmentId, q) : `${path}${q}`
          }
          alternative="授課請先到課程空間，從你負責的那門課進去。"
        />
      ) : state?.status === 'error' ? (
        <StatusView
          kind="error"
          size="compact"
          title="無法開啟這門課"
          description={state.error}
          retryLabel="重新讀取"
          onRetry={() => void refresh()}
        />
      ) : !workspace ? (
        <PageSkeleton label="讀取課程資料…" rows={3} toolbar={false} />
      ) : (
        <>
          <nav className={local.actions} aria-label="課程工具">
            <Link className="btn primary" href={`${studentPath}${q}`}>
              開啟課程內容
            </Link>
            <a className="btn" href={`${path}/attendance${q}`}>
              課堂點名
            </a>
            <Link className="btn" href={`${path}/gradebook${q}`} transitionTypes={['nav-forward']}>
              查看成績簿
            </Link>
            <button type="button" className={`btn ${local.quiet}`} onClick={() => void refresh()}>
              更新資料
            </button>
          </nav>
          {workspace.course.description ? (
            <p className={local.description}>{workspace.course.description}</p>
          ) : null}
          <div className={local.columns}>
            <section className={local.section}>
              <div className={local.sectionHeading}>
                <h2>課程教材</h2>
                <span>{workspace.modules.length} 個單元</span>
              </div>
              {workspace.modules.length === 0 ? (
                <StatusView
                  kind="empty"
                  size="inline"
                  headingLevel={3}
                  title="目前沒有可查看的教材"
                />
              ) : (
                workspace.modules.map((module) => (
                  <article key={module.id} className={local.row}>
                    <h3>{module.title}</h3>
                    {module.description ? (
                      <p className={local.description}>{module.description}</p>
                    ) : null}
                    {module.resourceUrl ? (
                      <a
                        className={local.resource}
                        href={module.resourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {module.resourceLabel || '開啟教材'}<ExternalMark />
                      </a>
                    ) : (
                      <p className={local.muted}>此單元未附教材連結。</p>
                    )}
                  </article>
                ))
              )}
            </section>
            <section className={local.section}>
              <div className={local.sectionHeading}>
                <h2>課程作業</h2>
                <span>{workspace.assignments.length} 項</span>
              </div>
              {workspace.assignments.length === 0 ? (
                <StatusView
                  kind="empty"
                  size="inline"
                  headingLevel={3}
                  title="目前沒有可查看的作業"
                />
              ) : (
                workspace.assignments.map((assignment) => (
                  <article key={assignment.id} className={local.row}>
                    <h3>{assignment.title}</h3>
                    {assignment.description ? (
                      <p className={local.description}>{assignment.description}</p>
                    ) : null}
                    <p className={local.muted}>
                      {assignment.dueAt
                        ? `截止 ${new Date(assignment.dueAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}`
                        : '未設截止時間'}
                      {assignment.points !== null ? ` · ${assignment.points} 分` : ''}
                    </p>
                    <Link
                      className={local.resource}
                      href={`${studentPath}${q}#assignment-${encodeURIComponent(assignment.id)}`}
                    >
                      查看作業內容 →
                    </Link>
                  </article>
                ))
              )}
            </section>
          </div>
          <TeacherAssignments
            key={schoolId + ':' + courseId}
            schoolId={schoolId}
            courseId={courseId}
            assignments={workspace.assignments}
            refresh={refresh}
          />
          <p className={local.muted}>作業評分屬於單筆繳交紀錄；學期總成績仍請以課程成績簿為準。</p>
        </>
      )}
    </SiteShell>
  );
}
