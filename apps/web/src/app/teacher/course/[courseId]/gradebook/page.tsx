'use client';

import Link from 'next/link';
import { use } from 'react';
import { TeacherGradebookWorkspace } from '@/components/teaching/TeacherGradebookWorkspace';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { useTeacherCourse } from '@/lib/useTeacherCourse';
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
  return (
    <SiteShell title={gradebook ? `${gradebook.course.name} · 成績簿` : '成績簿'}>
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
        <section className={styles.section}>
          <p role="alert">{state.error}</p>
          <button className={styles.primary} onClick={() => void refresh()}>
            重新讀取
          </button>
        </section>
      ) : !gradebook ? (
        <p role="status">讀取成績紀錄…</p>
      ) : (
        <TeacherGradebookWorkspace key={state!.scope} gradebook={gradebook} onRefresh={refresh} />
      )}
    </SiteShell>
  );
}
