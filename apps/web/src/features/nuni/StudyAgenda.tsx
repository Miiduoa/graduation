'use client';

import {
  personalImportDeadlineSources,
  type StudyDeadlineSource,
} from '@campus/shared/src/studyDeadlineConflicts';
import Link from 'next/link';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import { StudyDeadlineExport } from './StudyDeadlineExport';
import { StudyWorkloadPlanner } from './StudyWorkloadPlanner';
import type { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { currentTronClassCourseworkSnapshot } from '@/lib/tronClassCourseworkSnapshot';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { NuniError, nuniErrorMessage, type NuniWorkspace } from '@campus/shared/src/nuni';
import {
  loadNuniStudyAgenda,
  studyTaskStatus,
  studyTaskTiming,
  type NuniStudyAgenda,
  type NuniStudyTask,
} from '@campus/shared/src/nuniStudyAgenda';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { Button } from '@/components/ui/Button';
import { CampusIcon } from '@/components/CampusIcon';
import type { TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { classroomTasks, classroomTaskFocus, classroomTaskStatus, groupClassroomTasks, sortClassroomTasks, schoolCourseKey, type ClassroomTask } from './unifiedCoursework';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useClasses } from './CourseUI';
import { useNuniSession } from './Session';
import { classroomCourseHref, replaceStudyQuery, type StudyAgendaFilter } from './studyNavigation';
import shared from './NuniApp.module.css';
import styles from './StudyWorkspace.module.css';

const filterLabels: [StudyAgendaFilter, string][] = [
  ['pending', '待完成'],
  ['soon', '未來七天'],
  ['overdue', '已過參考時間'],
  ['feedback', '老師回饋'],
  ['submitted', '已繳交／作答'],
  ['closed', '已停止收件'],
  ['all', '全部'],
];

function SchedulePreparation({ title }: { title: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  return (
    <Button
      type="button"
      variant="secondary"
      className={styles.schedulePreparation}
      aria-label={`安排準備時間，${title}`}
      onClick={() => router.push(campusServiceHref(
        `/ai-assistant?q=${encodeURIComponent(`幫我安排時間準備「${title}」`)}`,
        campusSearch,
      ))}
    >
      安排準備時間
    </Button>
  );
}

function TaskRow({ task, now, context }: { task: NuniStudyTask; now: number; context: string }) {
  const status = studyTaskStatus(task);
  const timing = studyTaskTiming(task, now);
  const pending = status === 'pending';
  const detailsId = useId();
  const kind = task.kind === 'assignment' ? '作業' : '測驗';
  const action =
    status === 'feedback'
      ? '查看回饋'
      : status === 'closed'
        ? '查看詳情'
        : pending
          ? task.kind === 'assignment'
            ? '前往繳交'
            : '前往作答'
          : '查看紀錄';
  const statusLabel =
    status === 'feedback'
      ? '老師已回饋'
      : status === 'submitted'
        ? task.kind === 'assignment'
          ? '已繳交'
          : '已作答'
        : status === 'closed'
          ? task.kind === 'assignment'
            ? '已停止收件 · 未繳交'
            : '已結束 · 未作答'
          : task.kind === 'assignment'
            ? '待繳交'
            : '待作答';
  const due =
    task.dueAt && parseTaipeiInstant(task.dueAt) !== null
      ? formatTaipeiDateTime(task.dueAt, { seconds: false })
      : null;
  return (
    <li className={styles.taskRow} data-urgency={pending ? timing : 'none'}>
      <Link
        className={styles.taskLink}
        href={classroomCourseHref(task.courseId, context, task)}
        aria-label={`${action}，${task.courseTitle}，${kind}，${task.title}`}
        aria-describedby={detailsId}
      >
        <span className={styles.taskIcon} aria-hidden="true">
          <CampusIcon name={task.kind === 'assignment' ? 'orders' : 'calendar'} size={19} />
        </span>
        <div className={styles.taskBody}>
          <div className={styles.taskMeta}>
            <span>{task.courseTitle}</span>
            <span aria-hidden="true">·</span>
            <span>{kind}</span>
          </div>
          <span className={styles.taskTitle}>{task.title}</span>
          <div id={detailsId} className={styles.taskDetails}>
            <span className={styles.status} data-state={status}>
              {statusLabel}
            </span>
            <span className={pending && timing === 'overdue' ? styles.overdue : undefined}>
              {due
                ? `${pending && timing === 'overdue' ? '已過建議時間' : pending && timing === 'today' ? '建議今天完成' : '建議完成'} · ${due}`
                : '未設定完成時間'}
            </span>
          </div>
          {task.submittedAt && (
            <p className={styles.receiptTime}>
              {task.kind === 'quiz' ? '作答紀錄' : '繳交紀錄'}：
              {formatTaipeiDateTime(task.submittedAt, { seconds: false })}
            </p>
          )}
          {status === 'feedback' && task.feedback && (
            <p className={styles.feedbackPreview}>{task.feedback}</p>
          )}
        </div>
        <span className={styles.taskAction} aria-hidden="true">
          {action}
          <CampusIcon name="arrow" size={16} />
        </span>
      </Link>
      {pending && task.kind === 'assignment' && <SchedulePreparation title={task.title} />}
    </li>
  );
}

function SchoolTaskRow({ task, now, revision }: { task: TronClassHomeworkItem; now: number; revision: string }) {
  const status = task.submitted === true ? 'submitted' : task.submitted === false ? 'pending' : 'unknown';
  const timestamp = task.deadline ? Date.parse(task.deadline) : NaN;
  const overdue = status === 'pending' && Number.isFinite(timestamp) && timestamp <= now;
  const label = status === 'submitted' ? '已繳交' : status === 'pending' ? '待繳交' : '繳交狀態待確認';
  const detailsId = useId();
  return (
    <li className={styles.taskRow} data-urgency={overdue ? 'overdue' : 'none'}>
      <Link
        className={styles.taskLink}
        href={schoolCourseHref(task.courseId, { homeworkId: task.id, revision })}
        aria-label={`查看作業，${task.courseName}，${task.title}`}
        aria-describedby={detailsId}
      >
        <span className={styles.taskIcon} aria-hidden="true"><CampusIcon name="orders" size={19} /></span>
        <div className={styles.taskBody}>
          <div className={styles.taskMeta}><span>{task.courseName}</span><span aria-hidden="true">·</span><span>作業</span></div>
          <span className={styles.taskTitle}>{task.title}</span>
          <div id={detailsId} className={styles.taskDetails}>
            <span className={styles.status} data-state={status}>{label}</span>
            <span className={overdue ? styles.overdue : undefined}>
              {Number.isFinite(timestamp) ? `${overdue ? '已過截止' : '截止'} · ${formatTaipeiDateTime(task.deadline!, { seconds: false })}`
                : task.deadlineLabel || '截止時間待確認'}
            </span>
          </div>
        </div>
        <span className={styles.taskAction} aria-hidden="true">查看作業<CampusIcon name="arrow" size={16} /></span>
      </Link>
      {status !== 'submitted' && <SchedulePreparation title={task.title} />}
    </li>
  );
}

export function StudyAgenda({
  conflictSources,
  workspaces,
  schoolCoursework,
  schoolSnapshot: schoolSnapshotProp = null,
  schoolPending: schoolPendingProp = false,
  schoolIncomplete: schoolIncompleteProp = false,
  platformLoading = false,
  platformIncomplete = false,
  onRefreshSchool,
  filter,
  onFilter,
  context,
}: {
  conflictSources?: readonly StudyDeadlineSource[];
  workspaces: NuniWorkspace[];
  schoolCoursework?: ReturnType<typeof useTronClassCoursework>;
  schoolSnapshot?: TronClassSnapshot | null;
  schoolPending?: boolean;
  schoolIncomplete?: boolean;
  platformLoading?: boolean;
  platformIncomplete?: boolean;
  onRefreshSchool?: () => void;
  filter: StudyAgendaFilter;
  onFilter: (filter: StudyAgendaFilter) => void;
  context: string;
}) {
  const { scope, loading: scopeLoading } = usePersonalImportScope();
  const imports = usePersonalImports(scope, !scopeLoading);
  const localConflictSources =
    imports.ready && !scopeLoading
      ? personalImportDeadlineSources(imports.records, scope.schoolId)
      : [];
  const classes = useClasses();
  const params = useSearchParams();
  const { refresh } = useNuniSession();
  const api = useRef(classes);
  const refreshSession = useRef(refresh);
  const [snapshot, setSnapshot] = useState<{ key: string; data: NuniStudyAgenda } | null>(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');
  const [epoch, setEpoch] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(6);
  const [taskCourse, setTaskCourse] = useState(() => params.get('taskCourse') || 'all');
  const now = useClientNow() ?? 0;
  const schoolSnapshot = schoolCoursework
    ? currentTronClassCourseworkSnapshot(schoolCoursework.view, now)
    : schoolSnapshotProp;
  const schoolPending = schoolCoursework
    ? schoolCoursework.view.phase === 'checking' || schoolCoursework.view.phase === 'reading'
    : schoolPendingProp;
  const schoolIncomplete = schoolCoursework
    ? schoolCoursework.view.phase !== 'disabled' && !schoolSnapshot
    : schoolIncompleteProp;
  const membershipKey = workspaces
    .map((item) => `${item.id}:${item.memberRole}:${item.state}:${item.title}`)
    .sort()
    .join('|');
  const data = snapshot?.key === membershipKey ? snapshot.data : null;
  const taskCourseFromUrl = params.get('taskCourse');

  useEffect(() => {
    api.current = classes;
    refreshSession.current = refresh;
  });
  useEffect(() => {
    setTaskCourse(taskCourseFromUrl || 'all');
  }, [taskCourseFromUrl]);
  useEffect(() => {
    let active = true;
    setReading(true);
    setError('');
    void loadNuniStudyAgenda(api.current, workspaces, { cancelled: () => !active })
      .then((result) => {
        if (active && result !== 'cancelled') setSnapshot({ key: membershipKey, data: result });
      })
      .catch((failure: unknown) => {
        if (!active) return;
        setSnapshot(null);
        setError(nuniErrorMessage(failure));
        if (
          failure instanceof NuniError &&
          (failure.status === 401 || failure.code === 'SESSION_CHANGED')
        )
          void refreshSession.current();
      })
      .finally(() => {
        if (active) setReading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaces, epoch, membershipKey]);

  const studentCourses = [
    ...workspaces.filter(course => course.state === 'active' && course.memberRole === 'student')
      .map(course => ({ id: course.id, title: course.title })),
    ...Array.from(new Map((schoolSnapshot?.courses ?? []).filter(course => course.courseRole === 'student')
      .map(course => [course.id, { id: schoolCourseKey(course.id, schoolSnapshot?.revision), title: course.name }])).values()),
  ];
  const tasks = classroomTasks(platformIncomplete ? [] : data?.tasks ?? [], schoolSnapshot);
  const refreshAgenda = () => {
    setEpoch(value => value + 1);
    if (schoolCoursework) void schoolCoursework.load(schoolCoursework.view.phase === 'ready');
    else onRefreshSchool?.();
  };
  const selectedCourse =
    taskCourse === 'all' || studentCourses.some((item) => item.id === taskCourse)
      ? taskCourse
      : 'all';
  const chooseCourse = (value: string) => {
    setTaskCourse(value);
    setVisibleLimit(6);
    replaceStudyQuery('taskCourse', value, 'all');
  };
  const taskContext = new URLSearchParams(context);
  if (selectedCourse !== 'all') taskContext.set('taskCourse', selectedCourse);
  else taskContext.delete('taskCourse');
  const scopedTasks =
    selectedCourse === 'all' ? tasks : tasks.filter((item) => item.courseKey === selectedCourse);
  const groups = groupClassroomTasks(scopedTasks, now);
  const shown = sortClassroomTasks(groups[filter], now);
  const failedCourseIds =
    data?.failedCourseIds.filter((id) => selectedCourse === 'all' || id === selectedCourse) ?? [];
  const limitedCourseIds =
    data?.limitedCourseIds.filter((id) => selectedCourse === 'all' || id === selectedCourse) ?? [];
  const unknownTasks = scopedTasks.filter(item => classroomTaskStatus(item) === 'unknown');
  const schoolRolesUnknown = schoolSnapshot?.courses.some(course => course.courseRole !== 'student' && course.courseRole !== 'teacher') ?? false;
  const partial = platformIncomplete || !!error || failedCourseIds.length > 0 || limitedCourseIds.length > 0 || schoolIncomplete ||
    !!schoolSnapshot?.partial || !!schoolSnapshot?.errors.length || schoolRolesUnknown || unknownTasks.length > 0;
  const focus = filter === 'pending' && now > 0 ? classroomTaskFocus(shown, now) : [];
  const priorityTasks = new Set(focus);
  const remaining = shown.filter((task) => !priorityTasks.has(task));
  const chooseFilter = (next: StudyAgendaFilter) => {
    setVisibleLimit(6);
    onFilter(next);
  };

  const taskQuery = taskContext.toString();
  const renderRow = (item: ClassroomTask) => item.source === 'school'
    ? <SchoolTaskRow key={item.key} task={item.task} now={now} revision={item.revision} />
    : <TaskRow key={item.key} task={item.task} now={now} context={taskQuery} />;

  const nativeTasks = scopedTasks.flatMap(item => item.source === 'nuni' ? [item.task] : []);
  const planner = <StudyWorkloadPlanner tasks={nativeTasks}
    loading={reading || platformLoading} partial={partial}
    platformIncomplete={platformIncomplete || !!error} context={taskQuery}
    school={schoolCoursework}
    schoolCourseId={selectedCourse === 'all' ? undefined
      : schoolSnapshot?.courses.find(course => schoolCourseKey(course.id, schoolSnapshot.revision) === selectedCourse)?.id ?? null}
    onRefresh={() => setEpoch(value => value + 1)} />;
  if (!studentCourses.length && !schoolSnapshot && !schoolIncomplete) return scope.schoolId === 'pu' ? planner : null;

  return (
    <section className={styles.agenda} aria-labelledby="study-agenda-title" aria-busy={reading || schoolPending}>
      <div className={styles.sectionHeading}>
        <h2 id="study-agenda-title">課業待辦</h2>
        <button
          type="button"
          className={styles.textButton}
          disabled={reading || schoolPending}
          onClick={refreshAgenda}
        >
          {reading || schoolPending ? '更新中…' : '更新待辦'}
        </button>
      </div>
      <div className={styles.agendaToolbar}>
        {studentCourses.length > 1 && (
          <label className={styles.courseSelect}>
            <span>待辦課程</span>
            <select value={selectedCourse} onChange={(event) => chooseCourse(event.target.value)}>
              <option value="all">所有修習課程</option>
              {studentCourses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={styles.filterGroup} role="group" aria-label="篩選課業待辦">
          {filterLabels.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => chooseFilter(value)}
            >
              {label}
              <span>{data || schoolSnapshot ? `${groups[value].length}${partial ? '+' : ''}` : '—'}</span>
            </button>
          ))}
        </div>
      </div>
      {filter === 'pending' && planner}
      {filter === 'soon' || filter === 'feedback' || filter === 'overdue' ? (
        <p className={styles.filterContext}>
          目前顯示：
          {filter === 'soon'
            ? '今天起未來七天內建議完成的項目'
            : filter === 'overdue'
              ? '已過參考時間、但仍可開啟處理的項目；是否接受補交由課程老師決定'
              : '老師已留下回饋的項目'}
          <button
            type="button"
            className={styles.textButton}
            onClick={() => chooseFilter('pending')}
          >
            回到待完成
          </button>
        </p>
      ) : null}
      {(reading || schoolPending) && (
        <div className={styles.loading} role="status">
          正在整理各門課的作業與測驗…
        </div>
      )}
      {error && (
        <div className={shared.notice} role="alert">
          {error}
          <button
            type="button"
            className={`${shared.button} ${shared.secondary}`}
            onClick={refreshAgenda}
          >
            重試待辦
          </button>
        </div>
      )}
      {data && failedCourseIds.length > 0 && (
        <div className={styles.partialNotice} role="status">
          有 {failedCourseIds.length} 門課未能完整讀取，以下只顯示已確認的項目。
          <button
            type="button"
            className={styles.textButton}
            disabled={reading || schoolPending}
            onClick={refreshAgenda}
          >
            重試
          </button>
        </div>
      )}
      {data && limitedCourseIds.length > 0 && (
        <p className={styles.partialNotice}>
          有 {limitedCourseIds.length}{' '}
          門課達到目前的顯示上限；數量只計入已載入項目，較早的紀錄可能未列出。
        </p>
      )}
      {schoolRolesUnknown && <p className={styles.partialNotice} role="status">部分學校課程的修課身分尚未確認，請重新讀取課務。</p>}
      {unknownTasks.length > 0 && filter !== 'all' && (
        <div className={styles.partialNotice} role="status">
          有作業的繳交狀態尚未確認。
          <button type="button" className={styles.textButton} onClick={() => chooseFilter('all')}>查看待確認作業</button>
        </div>
      )}
      {!reading && !schoolPending && (data || schoolSnapshot) && shown.length === 0 && (
        <div className={styles.empty} role="status">
          <CampusIcon name="calendar" size={26} />
          <h3>
            {partial
              ? '已載入的項目中沒有符合的待辦'
              : filter === 'pending'
                ? '目前沒有待完成的項目'
                : '這個分類還沒有項目'}
          </h3>
          <p>
            {partial
              ? '還有部分課程尚未確認，請重試或進入課程查看。'
              : filter === 'pending'
                ? '可以接著閱讀教材，或切換分類查看繳交紀錄與老師回饋。'
                : '試著查看全部項目，或切換其他課程。'}
          </p>
          {(filter !== 'all' || selectedCourse !== 'all') && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => (filter !== 'all' ? chooseFilter('all') : chooseCourse('all'))}
            >
              {filter === 'all'
                ? '查看所有課程'
                : selectedCourse === 'all'
                  ? '查看全部項目'
                  : '查看這門課的全部項目'}
            </button>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <>
          {focus.length > 0 && (
            <section className={styles.focusPanel} aria-labelledby="study-focus-title">
              <div className={styles.listHeading}>
                <h3 id="study-focus-title">建議先處理</h3>
                <p>
                  {partial ? '依已載入項目排序。' : ''}
                  已過參考時間的排在前面，同一時段優先列出不同課程。
                </p>
              </div>
              <ul className={styles.taskList}>{focus.map(renderRow)}</ul>
            </section>
          )}
          {remaining.length > 0 && (
            <>
              {focus.length > 0 && <h3 className={styles.remainingHeading}>其他待完成項目</h3>}
              <ul className={styles.taskList}>
                {remaining.slice(0, visibleLimit - focus.length).map(renderRow)}
              </ul>
            </>
          )}
          <div className={styles.listFooter}>
            <span>
              顯示 {Math.min(visibleLimit, shown.length)} / {shown.length} 項
              {partial ? '（已載入）' : ''}
            </span>
            {shown.length > visibleLimit ? (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setVisibleLimit((value) => value + 12)}
              >
                再顯示 {Math.min(12, shown.length - visibleLimit)} 項
              </button>
            ) : shown.length > 6 ? (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setVisibleLimit(6)}
              >
                收合清單
              </button>
            ) : null}
          </div>
        </>
      )}
      {!reading && !schoolPending &&
        (data || schoolSnapshot) &&
        (filter === 'all' || filter === 'pending' || filter === 'soon' || filter === 'overdue') && (
          <StudyDeadlineExport
            conflictSources={conflictSources ?? localConflictSources}
            key={`${scope.owner}:${scope.schoolId}:${membershipKey}:${schoolSnapshot?.revision ?? 'none'}:${selectedCourse}:${filter}:${epoch}`}
            tasks={shown}
            partial={partial}
            retry={refreshAgenda}
          />
        )}
    </section>
  );
}
