'use client';

import { use, useCallback, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { useAuth } from '@/components/AuthGuard';
import { buttonClassName } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { TeacherCourseError } from '@/lib/teacherCourse';
import {
  loadCourseRoster,
  rosterRoleLabel,
  rosterStatusLabel,
  type RosterRow,
} from '@/lib/teacherDesk';

type State =
  | { status: 'loading' }
  | { status: 'ready'; courseName: string; rows: RosterRow[] }
  | { status: 'error'; denied: boolean };

/** 課程名冊 (R036D): who is in the course, their course role and join state. */
export default function TeacherCourseMembersPage(props: {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<{ school?: string; schoolId?: string }>;
}) {
  const { courseId } = use(props.params);
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { ready, schoolId, schoolSearch: q } = useBrowsingSchoolPageContext(searchParams);
  const { user, loading: authLoading } = useAuth();
  const path = `/teacher/course/${encodeURIComponent(courseId)}`;
  return (
    <SiteShell
      title="課程名冊"
      action={
        <Link
          className={buttonClassName({ variant: 'default', size: 'action' })}
          href={`${path}${q}`}
        >
          返回課程
        </Link>
      }
    >
      {!ready ? (
        <SchoolScopePlaceholder />
      ) : authLoading ? (
        <p role="status">正在確認登入狀態…</p>
      ) : !user ? (
        <SchoolAccountRequired returnUrl={`${path}/members${q}`} />
      ) : (
        <Roster
          key={`${user.uid}:${schoolId}:${courseId}`}
          uid={user.uid}
          schoolId={schoolId}
          courseId={courseId}
        />
      )}
    </SiteShell>
  );
}

function Roster({ uid, schoolId, courseId }: { uid: string; schoolId: string; courseId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const generation = useRef(0);
  const mounted = useRef(false);
  const load = useCallback(async () => {
    const run = ++generation.current;
    const isCurrent = () => mounted.current && run === generation.current;
    setState({ status: 'loading' });
    try {
      const data = await loadCourseRoster({ uid, schoolId, courseId }, isCurrent);
      if (isCurrent()) setState({ status: 'ready', ...data });
    } catch (error) {
      if (isCurrent()) setState({ status: 'error', denied: error instanceof TeacherCourseError });
    }
  }, [uid, schoolId, courseId]);
  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  if (state.status === 'error' && state.denied) {
    return (
      <StatusView
        kind="error"
        title="授課權限已變更"
        details={[{ label: '存取狀態', value: '此帳號目前無法管理這門課。', tone: 'danger' }]}
        onRetry={() => void load()}
        retryLabel="重新確認權限"
        secondaryAction={{ label: '返回工作台', href: '/teacher' }}
      />
    );
  }
  const tableState: DataTableState =
    state.status === 'loading'
      ? { kind: 'loading', label: '正在讀取課程名冊…' }
      : state.status === 'error'
        ? { kind: 'error', title: '無法讀取課程名冊', onRetry: () => void load() }
        : state.rows.length === 0
          ? { kind: 'empty', title: '課程名冊沒有成員' }
          : { kind: 'ready' };
  return (
    <SummaryCard title={state.status === 'ready' ? state.courseName : undefined}>
      <DataTable
        caption="課程名冊"
        state={tableState}
        rows={state.status === 'ready' ? state.rows : []}
        getRowKey={(row) => row.uid}
        columns={[
          { key: 'name', header: '姓名', rowHeader: true, render: (row) => row.name ?? '—' },
          { key: 'role', header: '課程角色', render: (row) => rosterRoleLabel(row.role) },
          { key: 'status', header: '加入狀態', render: (row) => rosterStatusLabel(row.status) },
        ]}
      />
    </SummaryCard>
  );
}
