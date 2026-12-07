'use client';

import Link from 'next/link';
import { use } from 'react';
import { GradebookExport } from '@/components/teaching/GradebookExport';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { useTeacherCourse } from '@/lib/useTeacherCourse';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { StatusView } from '@/components/ui/StatusView';
import local from '../teacherCourse.module.css';

export default function TeacherGradebookPage(props: {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<{ school?: string; schoolId?: string }>;
}) {
  const { courseId } = use(props.params);
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { ready, schoolId, schoolSearch: q } = useBrowsingSchoolPageContext(searchParams);
  const { state, refresh, authLoading, signedIn } = useTeacherCourse(
    ready ? schoolId : '',
    courseId,
    'gradebook',
  );
  const gradebook =
    ready &&
    !authLoading &&
    signedIn &&
    state?.status === 'ready' &&
    state.data &&
    'rows' in state.data &&
    state.data.course.id === courseId
      ? state.data
      : null;
  const path = `/teacher/course/${encodeURIComponent(courseId)}`;
  const scores =
    gradebook?.rows.flatMap((row) => (row.finalScore === null ? [] : [row.finalScore])) ?? [];
  const average = scores.length
    ? (scores.reduce((total, value) => total + value, 0) / scores.length).toFixed(1)
    : '—';
  return (
    <SiteShell title={gradebook ? `${gradebook.course.name} · 成績簿` : '成績簿'}>
      <nav className={local.back} aria-label="返回">
        <Link href={`${path}${q}`} transitionTypes={['nav-back']}>
          <span aria-hidden="true">←</span> 回課程工作台
        </Link>
      </nav>
      {!ready ? (
        <SchoolScopePlaceholder />
      ) : authLoading ? (
        <GradebookSkeleton label="確認登入狀態…" />
      ) : !signedIn ? (
        <SchoolAccountRequired
          returnUrl={`${path}/gradebook${q}`}
          alternative="授課請先到課程空間，從你負責的那門課進去。"
        />
      ) : state?.status === 'error' ? (
        <StatusView
          kind="error"
          size="compact"
          title="無法開啟成績簿"
          description={state.error}
          retryLabel="重新讀取"
          onRetry={() => void refresh()}
        />
      ) : !gradebook ? (
        <GradebookSkeleton label="讀取成績紀錄…" />
      ) : (
        <>
          <section className={local.section}>
            <div className={local.sectionHeading}>
              <h2>成績紀錄</h2>
              <button type="button" className={`btn ${local.quiet}`} onClick={() => void refresh()}>
                更新資料
              </button>
            </div>
            <GradebookExport gradebook={gradebook} className="btn" />
            {gradebook.rows.length === 0 ? (
              <StatusView kind="empty" size="inline" headingLevel={3} title="目前沒有成績紀錄" />
            ) : (
              <>
                <p className={local.muted}>
                  共 {gradebook.rows.length} 筆紀錄，其中 {scores.length} 筆已登錄分數，平均{' '}
                  {average} 分。未登錄分數不列入平均。
                </p>
                <div
                  className={local.tableWrap}
                  tabIndex={0}
                  role="region"
                  aria-label="課程成績紀錄"
                >
                  <table className={local.table}>
                    <thead>
                      <tr>
                        <th scope="col">學生</th>
                        <th scope="col">總分</th>
                        <th scope="col">結果</th>
                        <th scope="col">發布狀態</th>
                        <th scope="col">發布時間</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gradebook.rows.map((row) => (
                        <tr key={row.id}>
                          <th scope="row">
                            {row.name ?? '未提供姓名'}
                            <span className={local.identity}>使用者編號：{row.uid}</span>
                          </th>
                          <td>{row.finalScore ?? '未登錄'}</td>
                          <td>
                            {row.result === 'passed'
                              ? '通過'
                              : row.result === 'failed'
                                ? '未通過'
                                : row.result === 'incomplete'
                                  ? '尚未完成'
                                  : row.result || '未提供'}
                          </td>
                          <td>
                            {row.published === true
                              ? '已發布'
                              : row.published === false
                                ? '未發布'
                                : '未提供'}
                          </td>
                          <td>
                            {row.publishedAt
                              ? new Date(row.publishedAt).toLocaleString('zh-TW', {
                                  timeZone: 'Asia/Taipei',
                                })
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          <p className={local.muted}>
            成績以課程儲存的紀錄為準。此頁尚未提供成績修改、發布與撤回操作。
          </p>
        </>
      )}
    </SiteShell>
  );
}

/** Same shape as the ruled grade table: a header row and five columns. */
function GradebookSkeleton({ label }: { label: string }) {
  return (
    <div className={local.skeleton} role="status" aria-live="polite">
      <span className={local.srOnly}>{label}</span>
      <SkeletonTable rows={4} columns={5} />
    </div>
  );
}
