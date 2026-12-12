'use client';

import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { CampusIcon } from '@/components/CampusIcon';
import { buttonClassName } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SegmentedTabs, tabId, tabPanelId } from '@/components/ui/SegmentedTabs';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import {
  parseGradingTab,
  type GradingTab,
  loadGradingQueue,
  loadTeachingCourses,
  teacherGradingHref,
  type GradingQueueItem,
  type TeachingCourse,
} from '@/lib/teacherDesk';
import { GradebookTab } from './GradebookTab';
import { GradingWorkspace } from './GradingWorkspace';
import local from '../teacherDesk.module.css';

const TABS: { id: GradingTab; label: string }[] = [
  { id: 'queue', label: '逐份批改' },
  { id: 'gradebook', label: '成績冊' },
  { id: 'published', label: '公布紀錄' },
];
const PAGE_TITLE = '批改與成績';
const ID_PATTERN = /^[^/]{1,150}$/;

function param(value: string | null) {
  return value && ID_PATTERN.test(value) ? value : '';
}

function GradingPage() {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const params = useSearchParams();
  const schoolId = school.selectedSchoolId;
  const courseId = param(params.get('course'));
  const assignmentId = param(params.get('assignment'));
  const student = param(params.get('student'));
  const tab = parseGradingTab(params.get('tab'));

  if (authLoading) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <p role="status">正在確認登入狀態…</p>
      </SiteShell>
    );
  }
  if (
    school.loading ||
    school.catalogStatus === 'loading' ||
    school.catalogStatus === 'error' ||
    !schoolId
  ) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }
  if (!user) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <SchoolAccountRequired
          returnUrl={teacherGradingHref({ courseId, assignmentId, student, tab })}
        />
      </SiteShell>
    );
  }
  return (
    <GradingContent
      key={`${user.uid}:${schoolId}`}
      uid={user.uid}
      schoolId={schoolId}
      courseId={courseId}
      assignmentId={assignmentId}
      student={student}
      tab={tab}
    />
  );
}

export default function TeacherGradingPage() {
  return (
    <Suspense fallback={null}>
      <GradingPage />
    </Suspense>
  );
}

function GradingContent({
  uid,
  schoolId,
  courseId,
  assignmentId,
  student,
  tab,
}: {
  uid: string;
  schoolId: string;
  courseId: string;
  assignmentId: string;
  student: string;
  tab: GradingTab;
}) {
  const router = useRouter();
  const [headerAction, setHeaderAction] = useState<React.ReactNode>(null);
  const select = (next: GradingTab) =>
    router.replace(
      teacherGradingHref({
        courseId,
        assignmentId: next === 'gradebook' ? undefined : assignmentId,
        tab: next,
      }),
    );

  let panel: React.ReactNode;
  if (tab === 'gradebook') {
    panel = courseId ? (
      <GradebookTab schoolId={schoolId} courseId={courseId} />
    ) : (
      <CoursePicker uid={uid} schoolId={schoolId} tab="gradebook" />
    );
  } else if (courseId && assignmentId) {
    panel = (
      <GradingWorkspace
        key={`${courseId}:${assignmentId}`}
        uid={uid}
        schoolId={schoolId}
        courseId={courseId}
        assignmentId={assignmentId}
        initialStudent={student}
        mode={tab === 'published' ? 'published' : 'queue'}
        onHeaderAction={setHeaderAction}
      />
    );
  } else {
    panel = <AssignmentPicker uid={uid} schoolId={schoolId} tab={tab} />;
  }

  return (
    <SiteShell title={PAGE_TITLE} action={tab === 'queue' ? headerAction : null}>
      <div className={local.page}>
        <SegmentedTabs
          tabs={TABS}
          selected={tab}
          onSelect={select}
          label="批改與成績"
          idPrefix="grading"
        />
        <div
          role="tabpanel"
          id={tabPanelId('grading', tab)}
          aria-labelledby={tabId('grading', tab)}
        >
          {panel}
        </div>
      </div>
    </SiteShell>
  );
}

type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; denied: boolean };

function useTeachingData<T>(read: () => Promise<T>): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ status: 'loading' });
  const mounted = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const run = ++generation.current;
    setState({ status: 'loading' });
    try {
      const data = await read();
      if (mounted.current && run === generation.current) setState({ status: 'ready', data });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (mounted.current && run === generation.current)
        setState({
          status: 'error',
          denied: typeof code === 'string' && code.includes('permission-denied'),
        });
    }
  }, [read]);
  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);
  return [state, () => void load()];
}

function DeniedState({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusView
      kind="error"
      title="授課權限已變更"
      details={[{ label: '存取狀態', value: '此帳號目前無法管理這門課。', tone: 'danger' }]}
      onRetry={onRetry}
      retryLabel="重新確認權限"
      secondaryAction={{ label: '返回工作台', href: '/teacher' }}
    />
  );
}

/** Assignment chooser (R011D entry): 作業 · 課程 · 收件狀態, newest work first. */
function AssignmentPicker({
  uid,
  schoolId,
  tab,
}: {
  uid: string;
  schoolId: string;
  tab: GradingTab;
}) {
  const read = useCallback(async () => {
    const courses = await loadTeachingCourses(uid, schoolId);
    return { courses, items: courses.length ? await loadGradingQueue(uid, courses) : [] };
  }, [uid, schoolId]);
  const [state, retry] = useTeachingData<{ courses: TeachingCourse[]; items: GradingQueueItem[] }>(
    read,
  );
  if (state.status === 'error' && state.denied) return <DeniedState onRetry={retry} />;
  if (state.status === 'ready' && state.data.courses.length === 0) {
    return (
      <StatusView
        kind="empty"
        title="尚未取得授課課程"
        details={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]}
        action={{ label: '返回工作台', href: '/teacher' }}
      />
    );
  }
  const tableState: DataTableState =
    state.status === 'loading'
      ? { kind: 'loading', label: '正在讀取作業…' }
      : state.status === 'error'
        ? { kind: 'error', title: '無法讀取作業', onRetry: retry }
        : state.data.items.length === 0
          ? { kind: 'empty', title: '尚無作業繳交' }
          : { kind: 'ready' };
  return (
    <SummaryCard title="作業收件名單">
      <DataTable
        caption="作業收件名單"
        state={tableState}
        rows={state.status === 'ready' ? state.data.items : []}
        getRowKey={(row) => `${row.courseId}:${row.assignmentId}`}
        columns={[
          { key: 'title', header: '作業', rowHeader: true, render: (row) => row.title },
          { key: 'course', header: '課程', render: (row) => row.courseName },
          {
            key: 'status',
            header: '收件狀態',
            render: (row) => (
              <span className={local.cellStatus} data-pending={row.pending > 0 || undefined}>
                {row.pending > 0
                  ? `${row.pending} 份待批改`
                  : row.submitted > 0
                    ? '已批改'
                    : '尚無繳交'}
              </span>
            ),
          },
          {
            key: 'open',
            header: '處理',
            width: '140px',
            render: (row) => (
              <Link
                className={buttonClassName({
                  variant: row.pending > 0 ? 'secondary' : 'default',
                  size: 'action',
                })}
                href={teacherGradingHref({
                  courseId: row.courseId,
                  assignmentId: row.assignmentId,
                  tab,
                })}
                aria-label={`${row.pending > 0 ? '開始批改' : '開啟'}：${row.title}`}
              >
                {row.pending > 0 ? '開始批改' : '開啟'}
              </Link>
            ),
          },
        ]}
      />
    </SummaryCard>
  );
}

/** Course chooser for the 成績冊 tab. */
function CoursePicker({ uid, schoolId, tab }: { uid: string; schoolId: string; tab: GradingTab }) {
  const read = useCallback(() => loadTeachingCourses(uid, schoolId), [uid, schoolId]);
  const [state, retry] = useTeachingData<TeachingCourse[]>(read);
  if (state.status === 'loading') return <StatusView kind="loading" title="正在讀取授課課程…" />;
  if (state.status === 'error')
    return state.denied ? (
      <DeniedState onRetry={retry} />
    ) : (
      <StatusView kind="error" title="無法讀取授課課程" onRetry={retry} retryLabel="重新讀取" />
    );
  if (state.data.length === 0) {
    return (
      <StatusView
        kind="empty"
        title="尚未取得授課課程"
        details={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]}
        action={{ label: '返回工作台', href: '/teacher' }}
      />
    );
  }
  return (
    <EntryGroup label="授課課程">
      {state.data.map((course) => (
        <EntryRow
          key={course.id}
          name={course.name}
          icon={<CampusIcon name="course" />}
          href={teacherGradingHref({ courseId: course.id, tab })}
        />
      ))}
    </EntryGroup>
  );
}
