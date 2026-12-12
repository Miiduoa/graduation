'use client';

import Link from 'next/link';
import { use } from 'react';
import { GradebookExport } from '@/components/teaching/GradebookExport';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { useTeacherCourse } from '@/lib/useTeacherCourse';
import { StatusView } from '@/components/ui/StatusView';
import styles from '../../../../home.module.css';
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
    ready && !authLoading && signedIn && state?.status === 'ready' &&
    state.data && 'rows' in state.data && state.data.course.id === courseId
      ? state.data
      : null;
  const path = `/teacher/course/${encodeURIComponent(courseId)}`;
  const scores =
    gradebook?.rows.flatMap((row) => (row.finalScore === null ? [] : [row.finalScore])) ?? [];
  const average = scores.length
    ? (scores.reduce((total, value) => total + value, 0) / scores.length).toFixed(1)
    : '—';
  return (
    <SiteShell
      title={gradebook ? `${gradebook.course.name} · 成績簿` : '成績簿'}
    >
      <nav className={local.actions}>
        <Link className={styles.secondary} href={`${path}${q}`}>
          回課程工作台
        </Link>
      </nav>
      {!ready ? (
        <SchoolScopePlaceholder />
      ) : authLoading ? (
        <p role="status">確認登入狀態…</p>
      ) : !signedIn ? (
        <SchoolAccountRequired
          returnUrl={`${path}/gradebook${q}`}
          alternative="授課請先到課程空間，從你負責的那門課進去。"
        />
      ) : state?.status === 'error' ? (
        <StatusView
          kind="error"
          title="成績簿讀取失敗"
          description={state.error}
          retryLabel="重新讀取"
          onRetry={() => void refresh()}
          secondaryAction={{ label: '返回授課課程', href: `${path}${q}` }}
        />
      ) : state?.status === 'ready' && !gradebook ? (
        <StatusView
          kind="unavailable"
          title="無法開啟這門課的成績"
          action={{ label: '重新選擇授課課程', href: `/teacher${q}` }}
        />
      ) : !gradebook ? (
        <StatusView kind="loading" title="讀取成績紀錄…" />
      ) : (
        <>
          <section className={styles.section}>
            <div className={styles.sectionHeading}>
              <h2>成績紀錄</h2>
              <button className={styles.secondary} onClick={() => void refresh()}>
                更新資料
              </button>
            </div>
            <GradebookExport gradebook={gradebook} className={styles.secondary} />
            {gradebook.rows.length === 0 ? (
              <StatusView kind="empty" size="compact" title="目前沒有成績紀錄" />
            ) : (
              <>
                <p className={local.muted} aria-describedby="gradebook-average-note">
                  已登錄 {scores.length}／{gradebook.rows.length} 筆 · 平均 {average} 分
                </p>
                <p id="gradebook-average-note" hidden>
                  未登錄分數不列入平均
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
        </>
      )}
    </SiteShell>
  );
}
