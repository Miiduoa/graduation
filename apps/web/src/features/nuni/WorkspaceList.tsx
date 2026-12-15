'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { TimetableCourse } from '@campus/shared/src/courseScheduleMatch';
import { importedCourseSchedule } from '@campus/shared/src/importedCourseSchedule';
import { NuniError, nuniErrorMessage, type NuniWorkspace } from '@campus/shared/src/nuni';
import { CampusIcon } from '@/components/CampusIcon';
import {
  AcademicWorkspaceTools,
  AcademicWorkspaceTabs,
} from '@/components/academic/AcademicWorkspace';
import { Button } from '@/components/ui/Button';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { MutationForm, useClasses } from './CourseUI';
import { CourseListSkeleton } from './CourseChrome';
import { useNuniSession } from './Session';
import { courseRoleLabels } from './courseTasks';
import { CourseMaterialSearch } from './CourseMaterialSearch';
import { StudyAgenda } from './StudyAgenda';
import { isTeachingWorkspace } from './teacherReviewQueue';
import { teacherReviewHref } from './teacherReviewNavigation';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import type { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { currentTronClassCourseworkSnapshot } from '@/lib/tronClassCourseworkSnapshot';
import {
  schoolCourseworkGapCopy,
  schoolCourseworkHomeworkDetails,
  schoolCourseworkNoticeErrors,
} from '@/lib/schoolCourseworkSources';
import {
  classroomCourses,
  classroomCourseInDirectory,
  manualClassroomSearch,
  otherTermClassroomKeys,
  type ClassroomCourse,
} from './unifiedCoursework';
import {
  classroomCourseHref,
  classroomDirectoryHref,
  courseDirectoryFilter,
  courseSearchKey,
  replaceStudyQuery,
  studyAgendaFilter,
  type CourseDirectoryFilter,
  type StudyAgendaFilter,
} from './studyNavigation';
import {
  classroomQueryMatchKind,
  filterCoursesByClassroomQuery,
} from '@/components/timetable/timetableCourseWorkHref';
import shared from './NuniApp.module.css';
import styles from './WorkspaceList.module.css';

const emptyWorkspaces: NuniWorkspace[] = [];

const directoryFilters: [CourseDirectoryFilter, string][] = [
  ['all', '進行中'],
  ['studying', '我修的課'],
  ['teaching', '我教的課'],
  ['archived', '已封存'],
];

export function WorkspaceList({
  sidebarFooter,
  schoolCoursework,
  importedTimetable,
  ecampusTimetable,
}: {
  /** Optional entries that may arrive late; rendered last so nothing above moves. */
  sidebarFooter?: ReactNode;
  schoolCoursework?: Pick<ReturnType<typeof useTronClassCoursework>, 'view' | 'load'>;
  /** This term's timetable the user imported; fills class times TronClass does not give. */
  importedTimetable?: readonly TimetableCourse[];
  /** 登入時讀到的 E校園本學期課表；只補匯入課表沒有的課。 */
  ecampusTimetable?: readonly TimetableCourse[];
} = {}) {
  const classes = useClasses();
  const { refresh: refreshSession } = useNuniSession();
  const router = useRouter();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const api = useRef(classes);
  const sessionRefresh = useRef(refreshSession);
  const active = useRef(false);
  const courseSearch = useRef<HTMLInputElement>(null);
  const entryPanel = useRef<HTMLElement>(null);
  const entryTrigger = useRef<HTMLElement | null>(null);
  const joinTrigger = useRef<HTMLButtonElement>(null);
  const materialPanel = useRef<HTMLElement>(null);
  const materialTrigger = useRef<HTMLButtonElement>(null);
  const materialFocusRequested = useRef(false);
  const composing = useRef(false);
  const [items, setItems] = useState<NuniWorkspace[] | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [workspaceView, setWorkspaceView] = useState<'courses' | 'tasks'>(() =>
    params.get('workspace') === 'tasks' ? 'tasks' : 'courses',
  );
  const [tasksVisited, setTasksVisited] = useState(() => params.get('workspace') === 'tasks');
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [action, setAction] = useState<'join' | 'create' | null>(null);
  const [query, setQuery] = useState(() => (params.get('q') ?? '').slice(0, 120));
  const [filter, setFilter] = useState(() => courseDirectoryFilter(params.get('courses')));
  const [taskFilter, setTaskFilter] = useState(() => studyAgendaFilter(params.get('task')));
  const queryFromUrl = params.get('q') ?? '';
  const filterFromUrl = params.get('courses');
  const taskFromUrl = params.get('task');
  const workspaceViewFromUrl = params.get('workspace');
  const fromTimetableParam = params.get('from') === 'timetable';
  const courseCodeFromUrl = (params.get('code') ?? '').trim().slice(0, 40);
  // replaceState 不會同步 Next.js useSearchParams；記住已清除的歸因鍵，改搜尋後立刻失效。
  const timetableAttributionKey = `${fromTimetableParam ? '1' : '0'}\0${courseCodeFromUrl}\0${queryFromUrl}`;
  const [clearedTimetableAttributionKey, setClearedTimetableAttributionKey] = useState<
    string | null
  >(null);
  const clearedTimetableAttribution = clearedTimetableAttributionKey === timetableAttributionKey;

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    api.current = classes;
    sessionRefresh.current = refreshSession;
  });
  useEffect(() => {
    setQuery(queryFromUrl.slice(0, 120));
    setFilter(courseDirectoryFilter(filterFromUrl));
    setTaskFilter(studyAgendaFilter(taskFromUrl));
    setWorkspaceView(workspaceViewFromUrl === 'tasks' ? 'tasks' : 'courses');
    if (workspaceViewFromUrl === 'tasks') setTasksVisited(true);
  }, [queryFromUrl, filterFromUrl, taskFromUrl, workspaceViewFromUrl]);
  useEffect(() => {
    // The material search already records its return in this history entry.
    // Reveal that result on Back without storing a private query in another place.
    if (window.history.state?.nuniMaterialReturn) setMaterialsOpen(true);
  }, []);
  useLayoutEffect(() => {
    if (action)
      entryPanel.current
        ?.querySelector<HTMLInputElement>(
          action === 'join' ? 'input[name="code"]' : 'input[name="title"]',
        )
        ?.focus();
  }, [action]);
  useEffect(() => {
    let active = true;
    setError('');
    setReading(true);
    void api.current
      .list()
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((failure: unknown) => {
        if (!active) return;
        setError(nuniErrorMessage(failure));
        if (
          failure instanceof NuniError &&
          ([401, 403, 404].includes(failure.status) || failure.code === 'SESSION_CHANGED')
        )
          setItems(null);
        if (
          failure instanceof NuniError &&
          (failure.status === 401 || failure.code === 'SESSION_CHANGED')
        )
          void sessionRefresh.current();
      })
      .finally(() => {
        if (active) setReading(false);
      });
    return () => {
      active = false;
    };
  }, [epoch]);

  const fromTimetable = fromTimetableParam && !clearedTimetableAttribution;
  const courseCode = clearedTimetableAttribution ? '' : courseCodeFromUrl;
  const contextParams = new URLSearchParams(params.toString());
  if (query) contextParams.set('q', query);
  else contextParams.delete('q');
  if (filter !== 'all') contextParams.set('courses', filter);
  else contextParams.delete('courses');
  if (taskFilter !== 'pending') contextParams.set('task', taskFilter);
  else contextParams.delete('task');
  // 歸因已手動清除時，進課程／收藏的 return context 不可再帶回 from／code。
  if (fromTimetable) {
    contextParams.set('from', 'timetable');
    if (courseCode) contextParams.set('code', courseCode);
    else contextParams.delete('code');
  } else {
    contextParams.delete('from');
    contextParams.delete('code');
  }
  if (workspaceView === 'tasks') contextParams.set('workspace', 'tasks');
  else contextParams.delete('workspace');
  const context = contextParams.toString();
  const open = (workspace: NuniWorkspace) => {
    if (active.current) router.push(classroomCourseHref(workspace.id, context));
  };
  const membershipKey = (items ?? [])
    .map((item) => `${item.id}:${item.memberRole}:${item.state}:${item.title}`)
    .sort()
    .join('|');
  const schoolEnabled = !!schoolCoursework && schoolCoursework.view.phase !== 'disabled';
  const schoolSnapshot = currentTronClassCourseworkSnapshot(schoolCoursework?.view);
  const hideSchoolDirectory = !schoolEnabled || schoolCoursework?.view.phase === 'checking';
  const schoolCourses = hideSchoolDirectory
    ? []
    : (schoolSnapshot?.courses ?? schoolCoursework?.view.courseIndex?.courses ?? []);
  const directory = classroomCourses(items ?? [], schoolCourses, schoolSnapshot?.revision);
  const schoolBusy =
    schoolCoursework?.view.phase === 'checking' || schoolCoursework?.view.phase === 'reading';
  const directoryReady =
    items !== null ||
    schoolSnapshot !== null ||
    (!hideSchoolDirectory && !!schoolCoursework?.view.courseIndex);
  useLayoutEffect(() => {
    if (materialsOpen && materialFocusRequested.current && directoryReady) {
      const input = materialPanel.current?.querySelector<HTMLInputElement>('input[type="search"]');
      if (input) {
        input.focus();
        materialFocusRequested.current = false;
      }
    }
  }, [materialsOpen, directoryReady]);
  const schoolMessage =
    schoolCoursework?.view.message !== '顯示上次讀取的課務，可重新讀取以更新。'
      ? schoolCoursework?.view.message
      : '';
  const schoolNoticeErrors = schoolSnapshot ? schoolCourseworkNoticeErrors(schoolSnapshot.errors) : [];
  const schoolHomeworkDetails = schoolSnapshot
    ? schoolCourseworkHomeworkDetails(schoolSnapshot.errors) : { labels: [] as string[], extra: 0 };
  const directoryComplete =
    items !== null &&
    !error &&
    (!schoolEnabled ||
      (!!schoolSnapshot && !schoolSnapshot.partial && !schoolSnapshot.errors.length));
  const hasTeachingCourse = !!items?.some(isTeachingWorkspace);
  const refreshCourses = () => {
    setEpoch((value) => value + 1);
    if (schoolCoursework) void schoolCoursework.load(schoolCoursework.view.phase === 'ready');
  };
  const inScope = directory.filter((item) => classroomCourseInDirectory(item, filter));
  const shown = fromTimetable
    ? filterCoursesByClassroomQuery(inScope, query, {
        fromTimetable,
        courseCode: courseCode || undefined,
      })
    : manualClassroomSearch(inScope, query);
  const matchKind = classroomQueryMatchKind(shown.length, Boolean(courseSearchKey(query)));
  // A search looks across every term; otherwise other-term school courses wait behind a fold.
  const otherTerms = otherTermClassroomKeys(directory);
  const otherTermKeys = filter === 'archived' || courseSearchKey(query) ? null : otherTerms;
  const currentShown = otherTermKeys
    ? shown.filter((item) => !otherTermKeys.has(item.key))
    : shown;
  const otherTermShown = otherTermKeys
    ? shown.filter((item) => otherTermKeys.has(item.key))
    : [];
  const courseRow = (item: ClassroomCourse) => {
    const highlighted = fromTimetable && matchKind === 'unique';
    // Imported times go only on this term's open courses, so 「112-2 體育」 never takes this term's slot.
    const named =
      item.source === 'school' &&
      !otherTerms.has(item.key) &&
      classroomCourseInDirectory(item, 'all')
        ? { name: item.title, code: item.code }
        : null;
    const imported =
      named && importedTimetable?.length
        ? importedCourseSchedule(named, importedTimetable)
        : '';
    // The user's own timetable wins; e-campus times only fill courses it does not have.
    const ecampus =
      named && !imported && ecampusTimetable?.length
        ? importedCourseSchedule(named, ecampusTimetable)
        : '';
    const schedule = item.source === 'school' ? imported || ecampus || item.course.schedule : '';
    return (
      <li key={item.key}>
        <Link
          className={`${styles.courseRow}${highlighted ? ` ${styles.courseRowHighlight}` : ''}`}
          href={
            item.source === 'school'
              ? schoolCourseHref(item.course.id, { revision: schoolSnapshot?.revision })
              : classroomCourseHref(item.course.id, context)
          }
          transitionTypes={['nav-forward']}
          data-testid={highlighted ? 'classroom-query-unique' : undefined}
          aria-current={highlighted ? 'page' : undefined}
          aria-label={
            item.source === 'school'
              ? `${item.title}${schedule ? ` ${schedule}` : ''}`
              : `${item.title}，nuni 課程，${item.course.state === 'archived' ? '已封存' : courseRoleLabels[item.course.memberRole]}`
          }
        >
          <CampusIcon
            name={
              item.source === 'school'
                ? item.course.courseRole === 'teacher'
                  ? 'people'
                  : 'library'
                : item.course.memberRole === 'student'
                  ? 'library'
                  : 'people'
            }
            size={24}
          />
          <span className={styles.courseText}>
            <span className={styles.courseName}>{item.title}</span>
            {schedule ? <span className={styles.courseMeta}>{schedule}</span> : null}
          </span>
          <CampusIcon name="chevron" size={20} />
        </Link>
      </li>
    );
  };
  const clearTimetableAttribution = () => {
    setClearedTimetableAttributionKey(timetableAttributionKey);
    const url = new URL(window.location.href);
    if (!url.searchParams.has('from') && !url.searchParams.has('code')) return;
    url.searchParams.delete('from');
    url.searchParams.delete('code');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  };
  const changeFilter = (value: CourseDirectoryFilter) => {
    setFilter(value);
    replaceStudyQuery('courses', value, 'all');
    // 手動改課程篩選＝離開「課表帶來的那門課」語意，與改搜尋相同立刻清歸因。
    clearTimetableAttribution();
  };
  const changeQuery = (value: string) => {
    setQuery(value);
    replaceStudyQuery('q', value);
    clearTimetableAttribution();
  };
  const clearSearch = () => {
    changeQuery('');
    courseSearch.current?.focus();
  };
  const changeTaskFilter = (value: StudyAgendaFilter) => {
    setTaskFilter(value);
    replaceStudyQuery('task', value, 'pending');
    clearTimetableAttribution();
  };
  const changeView = (view: 'courses' | 'tasks') => {
    setWorkspaceView(view);
    if (view === 'tasks') setTasksVisited(true);
    replaceStudyQuery('workspace', view, 'courses');
  };
  const openEntry = (next: 'join' | 'create', trigger?: HTMLElement) => {
    if (trigger) entryTrigger.current = trigger;
    else if (document.activeElement instanceof HTMLElement)
      entryTrigger.current = document.activeElement;
    setAction(next);
    if (action === next)
      entryPanel.current
        ?.querySelector<HTMLInputElement>(
          next === 'join' ? 'input[name="code"]' : 'input[name="title"]',
        )
        ?.focus();
  };
  const closeEntry = () => {
    setAction(null);
    const trigger = entryTrigger.current;
    if (trigger?.isConnected && !trigger.closest('[hidden]') && !entryPanel.current?.contains(trigger)) trigger.focus();
    else joinTrigger.current?.focus();
  };
  const resetDirectory = () => {
    clearSearch();
    changeFilter('all');
  };

  return (
    <div className={styles.workspace}>
      <header className={styles.pageHeading}>
        <h1>課務</h1>
        <Button
          type="button"
          variant="ghost"
          loading={reading || schoolBusy}
          aria-describedby={items && reading ? 'course-list-refresh' : undefined}
          onClick={refreshCourses}
        >
          更新課程
        </Button>
      </header>
      <AcademicWorkspaceTabs current={workspaceView} onSelect={changeView} />
      <div className={styles.actions} role="group" aria-label="課務操作">
        <Button
          type="button"
          variant="outline"
          ref={materialTrigger}
          icon={<CampusIcon name="search" size={18} />}
          disabled={!directoryReady}
          aria-expanded={materialsOpen}
          aria-controls="course-material-panel"
          onClick={() => {
            materialFocusRequested.current = !materialsOpen;
            setMaterialsOpen(!materialsOpen);
          }}
        >
          找教材
        </Button>
        <Button
          type="button"
          variant="primary"
          ref={joinTrigger}
          icon={<CampusIcon name="course" size={18} />}
          aria-expanded={action === 'join'}
          aria-controls="course-entry"
          onClick={(event) =>
            action === 'join' ? closeEntry() : openEntry('join', event.currentTarget)
          }
        >
          加入課程
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-expanded={action === 'create'}
          aria-controls="course-entry"
          onClick={(event) =>
            action === 'create' ? closeEntry() : openEntry('create', event.currentTarget)
          }
        >
          我要開課
        </Button>
      </div>
      <section
        ref={materialPanel}
        id="course-material-panel"
        className={styles.actionPanel}
        hidden={!materialsOpen}
        aria-labelledby="course-material-title"
        onKeyDown={(event) => {
          if (
            event.key === 'Escape' &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229
          ) {
            event.preventDefault();
            setMaterialsOpen(false);
            materialTrigger.current?.focus();
          }
        }}
      >
        <div className={styles.panelHeading}>
          <h2 id="course-material-title">找教材</h2>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setMaterialsOpen(false);
              materialTrigger.current?.focus();
            }}
          >
            關閉教材搜尋
          </Button>
        </div>
        {directoryReady && (
          <CourseMaterialSearch
            key={membershipKey}
            compact
            context={context}
            schoolCoursework={schoolCoursework?.view}
            onJoin={() => openEntry('join')}
          />
        )}
      </section>
      <section
        ref={entryPanel}
        id="course-entry"
        className={styles.actionPanel}
        hidden={action === null}
        aria-labelledby="course-entry-title"
        onKeyDown={(event) => {
          if (
            event.key === 'Escape' &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229
          ) {
            event.preventDefault();
            closeEntry();
          }
        }}
      >
        <div className={styles.panelHeading}>
          <h2 id="course-entry-title">{action === 'create' ? '建立課程' : '加入課程'}</h2>
          <Button type="button" variant="ghost" onClick={closeEntry}>
            關閉課程操作
          </Button>
        </div>
        <div id="join-course-form" hidden={action !== 'join'} className={shared.nextForm}>
          <MutationForm
            label="確認加入"
            submit={async (data, key) =>
              open(
                await classes.join(
                  String(data.get('code'))
                    .trim()
                    .toUpperCase()
                    .replace(/[\s-]+/g, ''),
                  key,
                ),
              )
            }
          >
            <label>
              邀請碼
              <input
                name="code"
                required
                minLength={6}
                maxLength={24}
                autoCapitalize="characters"
                autoComplete="off"
                placeholder="輸入老師提供的代碼"
              />
            </label>
          </MutationForm>
        </div>
        <div id="create-course-form" hidden={action !== 'create'} className={shared.nextForm}>
          <MutationForm
            label="確認建立課程"
            submit={async (data, key) => open(await classes.create(String(data.get('title')), key))}
          >
            <label>
              課程名稱
              <input
                name="title"
                required
                minLength={2}
                maxLength={120}
                placeholder="例如：設計專題"
              />
            </label>
          </MutationForm>
        </div>
      </section>
      {error && (
        <div className={shared.notice} role="alert">
          {error}
          {items ? ' 已保留目前的課程清單，請稍後重試。' : ''}
          <button
            type="button"
            className={styles.textButton}
            disabled={reading}
            onClick={() => setEpoch((value) => value + 1)}
          >
            重試課程
          </button>
        </div>
      )}

      <div className={styles.homeGrid}>
        <div className={styles.mainColumn}>
          {schoolEnabled &&
            schoolCoursework?.view.phase === 'ready' &&
            !schoolSnapshot &&
            !schoolBusy && (
              <button
                type="button"
                className={shared.button}
                onClick={() => void schoolCoursework.load(true)}
              >
                確認並重新讀取學校課程
              </button>
            )}
          {schoolEnabled &&
            schoolCoursework &&
            (schoolBusy ||
              (!schoolCoursework.view.reconnect &&
                (schoolMessage ||
                  schoolNoticeErrors.length > 0 ||
                  !schoolSnapshot))) && (
              <div
                className={schoolCoursework.view.phase === 'error' ? shared.notice : shared.statusNotice}
                role={schoolCoursework.view.phase === 'error' ? 'alert' : 'status'}
              >
                {schoolBusy
                  ? '正在更新學校課程與作業…'
                  : schoolCoursework.view.phase === 'disconnected'
                    ? '學校課務尚未連接。'
                    : schoolMessage
                      ? schoolMessage
                      : schoolSnapshot
                        ? schoolCourseworkGapCopy(schoolSnapshot.errors)
                        : '學校課程與作業尚未讀取。'}
                {!schoolBusy && schoolCoursework.view.phase !== 'disconnected' && (
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() =>
                      void schoolCoursework.load(schoolCoursework.view.phase === 'ready')
                    }
                  >
                    {schoolCoursework.view.phase === 'error'
                      ? '重新確認學校連接'
                      : schoolSnapshot
                        ? '重試學校課務'
                        : '讀取學校課務'}
                  </button>
                )}
                {!schoolBusy && schoolHomeworkDetails.labels.length > 1 && (
                  <details>
                    <summary>查看哪幾門</summary>
                    <ul>
                      {schoolHomeworkDetails.labels.map((label) => (
                        <li key={label}>{label}</li>
                      ))}
                    </ul>
                    {schoolHomeworkDetails.extra > 0 && <p>另有 {schoolHomeworkDetails.extra} 門。</p>}
                  </details>
                )}
                {!schoolCoursework.view.reconnect &&
                  schoolCoursework.view.phase === 'disconnected' && (
                    <Link href="/tronclass?campus=pu">連接玩課雲</Link>
                  )}
              </div>
            )}
          {schoolEnabled && schoolCoursework?.view.reconnect && (
            <div className={styles.warningCard} role="status">
              <p className={styles.warningTitle}>TronClass 登入已過期</p>
              <div className={styles.warningActions}>
                <Link className={shared.button} href="/auth/platform/campus?returnUrl=%2Fclassroom">
                  重新登入 TronClass
                </Link>
                <Link className={styles.textButton} href="/tronclass?campus=pu">
                  重新連接 TronClass
                </Link>
              </div>
            </div>
          )}
          <div id="academic-workspace-tasks" hidden={workspaceView !== 'tasks'}>
            {!directoryReady && (reading || schoolBusy) && (
              <p className={styles.loading} role="status">
                正在讀取課程與待辦…
              </p>
            )}
            {directoryReady && (tasksVisited || workspaceView === 'tasks') && (
                <StudyAgenda
                  workspaces={items ?? emptyWorkspaces}
                  schoolCoursework={schoolCoursework}
                  schoolSnapshot={schoolSnapshot}
                  schoolPending={schoolBusy}
                  schoolIncomplete={!!schoolCoursework && !schoolSnapshot}
                  platformLoading={reading}
                  platformIncomplete={items === null || !!error}
                  onRefreshSchool={
                    schoolCoursework
                      ? () => void schoolCoursework.load(schoolCoursework.view.phase === 'ready')
                      : undefined
                  }
                  filter={taskFilter}
                  onFilter={changeTaskFilter}
                  context={context}
                />
            )}
            {directoryReady &&
              !items?.some((item) => item.state === 'active' && item.memberRole === 'student') &&
              !schoolSnapshot?.courses.some((item) => item.courseRole === 'student') && (
                <section className={styles.empty} role="status">
                  <h2>{hasTeachingCourse ? '授課待辦' : '尚未取得修課待辦'}</h2>
                  {hasTeachingCourse ? (
                    <Link className={shared.button} href={teacherReviewHref(context)}>
                      批閱工作台
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={shared.button}
                      onClick={() => changeView('courses')}
                    >
                      查看課程
                    </button>
                  )}
                </section>
              )}
          </div>
          <section
            id="academic-workspace-courses"
            hidden={workspaceView !== 'courses'}
            className={styles.courseSection}
            aria-labelledby="course-directory-title"
          >
            <h2 id="course-directory-title" className={styles.srOnly}>
              課程列表
            </h2>
            {items && (
              <span id="course-list-refresh" role="status" className={styles.resultCount}>
                {reading || schoolBusy ? '正在更新…' : ''}
              </span>
            )}
            {directory.length > 0 && (
              <>
                <div className={styles.directoryToolbar}>
                  <label className={styles.searchBox}>
                    <CampusIcon name="search" size={18} />
                    <span className={styles.srOnly}>搜尋課程名稱</span>
                    <input
                      ref={courseSearch}
                      type="search"
                      name="courseSearch"
                      value={query}
                      maxLength={120}
                      placeholder="搜尋課程名稱…"
                      autoComplete="off"
                      onChange={(event) => changeQuery(event.target.value)}
                      onCompositionStart={() => {
                        composing.current = true;
                      }}
                      onCompositionEnd={() => {
                        composing.current = false;
                      }}
                      onBlur={() => {
                        composing.current = false;
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Escape' &&
                          !composing.current &&
                          !event.nativeEvent.isComposing &&
                          event.keyCode !== 229
                        ) {
                          event.preventDefault();
                          clearSearch();
                        }
                      }}
                    />
                  </label>
                  {query && (
                    <button type="button" className={styles.textButton} onClick={clearSearch}>
                      清除搜尋
                    </button>
                  )}
                </div>
                <div className={styles.segmented} role="group" aria-label="篩選課程">
                  {directoryFilters.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filter === value}
                      onClick={() => changeFilter(value)}
                    >
                      {label}
                      {query && (
                        <span>
                          {
                            directory.filter((item) => classroomCourseInDirectory(item, value))
                              .length
                          }
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
            {!directoryReady && (reading || schoolBusy) ? (
              <CourseListSkeleton label="正在讀取課程…" />
            ) : directoryReady && directory.length === 0 && !schoolBusy ? (
              <div className={styles.empty}>
                <CampusIcon name="course" size={30} />
                <h3>
                  {directoryComplete
                    ? schoolEnabled
                      ? '目前沒有可顯示的課程'
                      : '先加入你的第一門課'
                    : '其他課程尚未讀取完成'}
                </h3>
                <p>{directoryComplete ? '請向授課老師索取邀請碼。' : '學校課程尚未讀取完成，請先重新確認學校連接。'}</p>
                <button
                  type="button"
                  className={shared.button}
                  onClick={(event) => openEntry('join', event.currentTarget)}
                >
                  輸入邀請碼
                </button>
              </div>
            ) : directoryReady && !shown.length && !schoolBusy ? (
              <div className={styles.empty} role="status" data-testid="classroom-query-none">
                <CampusIcon name="search" size={26} />
                <h3>{query ? `找不到「${query}」` : '這個分類目前沒有課程'}</h3>
                <p>
                  {query
                    ? fromTimetable
                      ? '課表上的這門課尚未對應到課程空間。可查看全部課程，或用邀請碼加入課程。'
                      : '換個課程關鍵字，或清除篩選再找一次。'
                    : filter === 'archived'
                      ? '課程封存後，原有教材和繳交紀錄會整理在這裡。'
                      : '可以切換其他分類，或使用老師提供的邀請碼加入課程。'}
                </p>
                {(query || filter !== 'all') && (
                  <button type="button" className={styles.textButton} onClick={resetDirectory}>
                    全部課程
                  </button>
                )}
                {query && fromTimetable ? (
                  <button
                    type="button"
                    className={shared.button}
                    onClick={(event) => openEntry('join', event.currentTarget)}
                  >
                    加入課程
                  </button>
                ) : null}
              </div>
            ) : directoryReady ? (
              <>
                {query && (
                  <p
                    className={styles.directoryStatus}
                    role="status"
                    data-testid={`classroom-query-status-${matchKind}`}
                  >
                    {fromTimetable && matchKind === 'unique'
                      ? `剛好找到「${query}」這門課`
                      : query
                        ? `「${query}」找到 ${shown.length} 門課程`
                        : `${directoryFilters.find(([value]) => value === filter)?.[1]} · ${shown.length} 門`}
                  </p>
                )}
                {currentShown.length > 0 && (
                  <ul className={styles.courseList}>{currentShown.map(courseRow)}</ul>
                )}
                {otherTermShown.length > 0 && (
                  <details className={styles.otherTerms} open={!currentShown.length}>
                    <summary>其他學期的課程</summary>
                    <ul className={styles.courseList}>{otherTermShown.map(courseRow)}</ul>
                  </details>
                )}
              </>
            ) : null}
          </section>
        </div>
        <aside className={styles.sidebar} aria-label="課務工具">
          <AcademicWorkspaceTools
            before={
              hasTeachingCourse
                ? [{ name: '批閱工作台', href: teacherReviewHref(context), icon: 'course' }]
                : []
            }
            after={[
              {
                name: '收藏的教材',
                href: classroomDirectoryHref(context, 'bookmarks'),
                icon: 'library',
              },
              {
                name: '個人學習分析',
                href: campusServiceHref('/learning-analytics', campusSearch),
                icon: 'search',
              },
            ]}
          />
          {sidebarFooter}
        </aside>
      </div>
    </div>
  );
}
