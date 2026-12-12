'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { buildPersonalToday } from '@campus/shared';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { CampusIcon } from '@/components/CampusIcon';
import { Button, buttonClassName } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { TaskCard, TimelineRow } from '@/components/ui/Rows';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useDemoRole } from '@/lib/demoRole';
import { readGradingDrafts } from '@/lib/gradingDrafts';
import {
  attendanceStartHref,
  courseToolHref,
  loadGradingQueue,
  loadTeachingCourses,
  teacherGradingHref,
  type GradingQueueItem,
  type TeachingCourse,
} from '@/lib/teacherDesk';
import { listTeacherAppeals, type TeacherAppealRow } from '@/lib/timetable/store';
import { todayClassesFromSchedule } from '@/lib/todayScreen';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import local from './teacherDesk.module.css';

const PAGE_TITLE = '授課工作台';

type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; denied: boolean };

function isDenied(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.includes('permission-denied');
}

/** 「10:10」 in Asia/Taipei. */
function clock(instant: number) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(instant));
}

/** 「12/12」 in Asia/Taipei. */
function shortDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
  }).format(date);
}

export default function TeacherDeskPage() {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const [demoRole] = useDemoRole();
  const schoolId = school.selectedSchoolId;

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
          returnUrl={`/teacher?schoolId=${encodeURIComponent(schoolId)}&campus=${encodeURIComponent(schoolId)}`}
        />
      </SiteShell>
    );
  }

  return (
    <TeacherDeskContent
      key={`${user.uid}:${schoolId}:${demoRole}`}
      uid={user.uid}
      schoolId={schoolId}
    />
  );
}

function useTodayTeaching() {
  const scope = usePersonalImportScope();
  const records = usePersonalTodayRecords();
  const [now] = useState(() => new Date());
  const schoolId = records.schoolId || scope.scope.schoolId || 'personal';
  const rows = [...records.imported.records, ...(records.manual ?? [])].filter(
    (row) => row.kind === 'timetable' && row.schoolId === schoolId,
  );
  const loading = scope.loading || !records.loaded;
  const classes = loading
    ? []
    : todayClassesFromSchedule(buildPersonalToday(rows, { schoolId, now }).today, now).sort(
        (a, b) => a.startAt - b.startAt,
      );
  return {
    now: now.getTime(),
    classes,
    status: loading ? 'loading' : records.error ? 'error' : 'ready',
    retry: records.retry,
  } as const;
}

function TeacherDeskContent({ uid, schoolId }: { uid: string; schoolId: string }) {
  const [courses, setCourses] = useState<Load<TeachingCourse[]>>({ status: 'loading' });
  const [grading, setGrading] = useState<Load<GradingQueueItem[]>>({ status: 'loading' });
  const [requests, setRequests] = useState<Load<TeacherAppealRow[]>>({ status: 'loading' });
  const today = useTodayTeaching();
  const mounted = useRef(false);
  const generation = useRef(0);

  const loadGrading = useCallback(
    async (list: TeachingCourse[], run: number) => {
      setGrading({ status: 'loading' });
      try {
        const data = await loadGradingQueue(uid, list);
        if (mounted.current && run === generation.current) setGrading({ status: 'ready', data });
      } catch (error) {
        if (mounted.current && run === generation.current)
          setGrading({ status: 'error', denied: isDenied(error) });
      }
    },
    [uid],
  );

  const loadRequests = useCallback(
    async (run: number) => {
      setRequests({ status: 'loading' });
      try {
        const result = await listTeacherAppeals(schoolId);
        if (!mounted.current || run !== generation.current) return;
        const pending = result.rows
          .filter((row) => row.status === 'pending' || row.status === 'reviewing')
          .sort(
            (a, b) =>
              Date.parse(b.updatedAt || b.createdAt || '') -
              Date.parse(a.updatedAt || a.createdAt || ''),
          );
        setRequests({ status: 'ready', data: pending });
      } catch (error) {
        if (mounted.current && run === generation.current)
          setRequests({ status: 'error', denied: isDenied(error) });
      }
    },
    [schoolId],
  );

  const load = useCallback(async () => {
    const run = ++generation.current;
    setCourses({ status: 'loading' });
    void loadRequests(run);
    try {
      const data = await loadTeachingCourses(uid, schoolId);
      if (!mounted.current || run !== generation.current) return;
      setCourses({ status: 'ready', data });
      if (data.length) void loadGrading(data, run);
      else setGrading({ status: 'ready', data: [] });
    } catch (error) {
      if (mounted.current && run === generation.current)
        setCourses({ status: 'error', denied: isDenied(error) });
    }
  }, [uid, schoolId, loadGrading, loadRequests]);

  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  const courseList = courses.status === 'ready' ? courses.data : [];
  const startHref = attendanceStartHref(courseList, today.classes, today.now);
  const action =
    courses.status === 'ready' && courseList.length > 0 ? (
      <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href={startHref}>
        開啟點名
      </Link>
    ) : (
      <Button variant="primary" size="action" disabled>
        {courses.status === 'loading' ? '讀取授課課程…' : '開啟點名'}
      </Button>
    );

  if (courses.status === 'error' && courses.denied) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <StatusView
          kind="error"
          title="授課權限已變更"
          details={[{ label: '存取狀態', value: '此帳號目前無法管理這門課。', tone: 'danger' }]}
          onRetry={() => void load()}
          retryLabel="重新確認權限"
          secondaryAction={{ label: '回到個人空間', href: '/' }}
        />
      </SiteShell>
    );
  }

  if (courses.status === 'ready' && courseList.length === 0) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <StatusView
          kind="empty"
          title="尚未加入授課課程"
          details={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]}
          action={{ label: '重新讀取', onClick: () => void load() }}
        />
      </SiteShell>
    );
  }

  return (
    <SiteShell title={PAGE_TITLE} action={action}>
      {courses.status === 'error' ? (
        <StatusView
          kind="error"
          title="教學資料尚未取得"
          description="請確認登入狀態與連線後重新讀取。"
          onRetry={() => void load()}
          retryLabel="重新讀取"
        />
      ) : (
        <div className={local.columns}>
          <div className={local.column}>
            <TodayCard
              today={today}
              courses={courseList}
              loadingCourses={courses.status === 'loading'}
            />
            <GradingCard
              uid={uid}
              schoolId={schoolId}
              state={grading}
              onRetry={() => void load()}
            />
          </div>
          <div className={local.column}>
            <RequestsCard state={requests} onRetry={() => void load()} />
            <SummaryCard title="課程管理">
              <EntryGroup label="課程管理">
                <EntryRow
                  name="教材與單元"
                  icon={<CampusIcon name="course" />}
                  href={courseToolHref(courseList, 'modules')}
                />
                <EntryRow
                  name="測驗與題庫"
                  icon={<CampusIcon name="orders" />}
                  href={courseToolHref(courseList, 'quizzes')}
                />
                <EntryRow
                  name="共同授課成員"
                  icon={<CampusIcon name="people" />}
                  href={courseToolHref(courseList, 'members')}
                />
              </EntryGroup>
            </SummaryCard>
          </div>
        </div>
      )}
    </SiteShell>
  );
}

function TodayCard({
  today,
  courses,
  loadingCourses,
}: {
  today: ReturnType<typeof useTodayTeaching>;
  courses: readonly TeachingCourse[];
  loadingCourses: boolean;
}) {
  const taught = new Set(courses.map((course) => course.id));
  return (
    <SummaryCard title="今天授課">
      <div className={local.cardBody} aria-busy={today.status === 'loading' || loadingCourses}>
        {today.status === 'loading' ? (
          <p className={local.stateLine} role="status">
            正在讀取今天的課表…
          </p>
        ) : today.status === 'error' ? (
          <div className={local.errorRow}>
            <p role="alert">無法讀取今天的課表。</p>
            <Button variant="secondary" size="action" onClick={today.retry}>
              重新讀取
            </Button>
          </div>
        ) : today.classes.length === 0 ? (
          <p className={local.stateLine}>今天沒有授課</p>
        ) : (
          today.classes.map((item) => (
            <TimelineRow
              key={item.id}
              time={clock(item.startAt)}
              title={item.title}
              meta={item.location || undefined}
              href={
                item.courseId && taught.has(item.courseId)
                  ? `/teacher/course/${encodeURIComponent(item.courseId)}`
                  : undefined
              }
            />
          ))
        )}
      </div>
    </SummaryCard>
  );
}

function GradingCard({
  uid,
  schoolId,
  state,
  onRetry,
}: {
  uid: string;
  schoolId: string;
  state: Load<GradingQueueItem[]>;
  onRetry: () => void;
}) {
  const rows =
    state.status === 'ready' ? state.data.filter((row) => row.submitted > 0).slice(0, 5) : [];
  const [drafts, setDrafts] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (state.status !== 'ready') return;
    const keys = new Set<string>();
    for (const row of state.data) {
      const saved = readGradingDrafts({
        uid,
        schoolId,
        courseId: row.courseId,
        assignmentId: row.assignmentId,
      });
      if (Object.keys(saved).length) keys.add(`${row.courseId}:${row.assignmentId}`);
    }
    // Drafts live in this browser's storage, read once per loaded queue.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDrafts(keys);
  }, [state, uid, schoolId]);

  const tableState: DataTableState =
    state.status === 'loading'
      ? { kind: 'loading', label: '正在讀取待批改作業…' }
      : state.status === 'error'
        ? { kind: 'error', title: '無法讀取待批改作業', onRetry }
        : rows.length === 0
          ? { kind: 'empty', title: '目前沒有待批改的作業' }
          : { kind: 'ready' };

  return (
    <SummaryCard>
      <SectionHeading
        title="待批改"
        action={{ label: '成績冊', href: teacherGradingHref({ tab: 'gradebook' }) }}
      />
      <DataTable
        caption="待批改"
        state={tableState}
        rows={rows}
        getRowKey={(row) => `${row.courseId}:${row.assignmentId}`}
        columns={[
          { key: 'title', header: '作業', rowHeader: true, render: (row) => row.title },
          { key: 'course', header: '課程', render: (row) => row.courseName },
          {
            key: 'status',
            header: '收件狀態',
            render: (row) => (
              <span className={local.cellStatus} data-pending={row.pending > 0 || undefined}>
                {row.pending > 0 ? `${row.pending} 份待批改` : '已批改'}
              </span>
            ),
          },
          {
            key: 'action',
            header: '處理',
            width: '140px',
            render: (row) =>
              row.pending > 0 ? (
                <Link
                  className={buttonClassName({ variant: 'secondary', size: 'action' })}
                  href={teacherGradingHref({
                    courseId: row.courseId,
                    assignmentId: row.assignmentId,
                  })}
                  aria-label={`開始批改：${row.title}`}
                >
                  開始批改
                </Link>
              ) : drafts.has(`${row.courseId}:${row.assignmentId}`) ? (
                <span className={local.cellStatus}>已存草稿</span>
              ) : (
                <span className={local.cellStatus}>—</span>
              ),
          },
        ]}
      />
    </SummaryCard>
  );
}

function RequestsCard({
  state,
  onRetry,
}: {
  state: Load<TeacherAppealRow[]>;
  onRetry: () => void;
}) {
  return (
    <SummaryCard>
      <SectionHeading title="申請待處理" action={{ label: '全部', href: '/teacher/requests' }} />
      <div className={local.cardBody} aria-busy={state.status === 'loading'}>
        {state.status === 'loading' ? (
          <p className={local.stateLine} role="status">
            正在讀取申請…
          </p>
        ) : state.status === 'error' ? (
          state.denied ? (
            <p className={local.stateLine} role="alert">
              此帳號目前無法管理這門課。
            </p>
          ) : (
            <div className={local.errorRow}>
              <p role="alert">無法讀取申請。</p>
              <Button variant="secondary" size="action" onClick={onRetry}>
                重新讀取
              </Button>
            </div>
          )
        ) : state.data.length === 0 ? (
          <p className={local.stateLine}>沒有待處理的申請</p>
        ) : (
          state.data
            .slice(0, 3)
            .map((row) => (
              <TaskCard
                key={row.id}
                title={row.title || '課務申訴'}
                status={<StatusPill status="pending" label="待回覆" />}
                meta={[row.studentName, shortDate(row.createdAt) || row.courseName]
                  .filter(Boolean)
                  .join('・')}
                href="/teacher/requests"
              />
            ))
        )}
      </div>
    </SummaryCard>
  );
}
