'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NuniError, nuniErrorMessage, type NuniWorkspace } from '@campus/shared/src/nuni';
import { CampusIcon } from '@/components/CampusIcon';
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
import { classroomCourses, classroomCourseInDirectory, manualClassroomSearch } from './unifiedCoursework';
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
import styles from './StudyWorkspace.module.css';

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
}: {
  /** Optional entries that may arrive late; rendered last so nothing above moves. */
  sidebarFooter?: ReactNode;
  schoolCoursework?: Pick<ReturnType<typeof useTronClassCoursework>, 'view' | 'load'>;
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
  const composing = useRef(false);
  const [items, setItems] = useState<NuniWorkspace[] | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [workspaceView, setWorkspaceView] = useState<'courses' | 'tasks'>(() => params.get('workspace') === 'tasks' ? 'tasks' : 'courses');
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
  }, [queryFromUrl, filterFromUrl, taskFromUrl, workspaceViewFromUrl]);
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
  const schoolCourses = hideSchoolDirectory ? []
    : (schoolSnapshot?.courses ?? schoolCoursework?.view.courseIndex?.courses ?? []);
  const directory = classroomCourses(items ?? [], schoolCourses, schoolSnapshot?.revision);
  const schoolBusy = schoolCoursework?.view.phase === 'checking' || schoolCoursework?.view.phase === 'reading';
  const directoryReady = items !== null || schoolSnapshot !== null || (!hideSchoolDirectory && !!schoolCoursework?.view.courseIndex);
  const schoolMessage = schoolCoursework?.view.message !== '顯示上次讀取的課務，可重新讀取以更新。'
    ? schoolCoursework?.view.message : '';
  const directoryComplete = items !== null && !error && (!schoolEnabled || !!schoolSnapshot && !schoolSnapshot.partial && !schoolSnapshot.errors.length);
  const refreshCourses = () => {
    setEpoch(value => value + 1);
    if (schoolCoursework) void schoolCoursework.load(schoolCoursework.view.phase === 'ready');
  };
  const inScope = directory.filter(item => classroomCourseInDirectory(item, filter));
  const shown = fromTimetable ? filterCoursesByClassroomQuery(inScope, query, {
    fromTimetable,
    courseCode: courseCode || undefined,
  }) : manualClassroomSearch(inScope, query);
  const matchKind = classroomQueryMatchKind(shown.length, Boolean(courseSearchKey(query)));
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
    replaceStudyQuery('workspace', view, 'courses');
  };
  const resetDirectory = () => {
    clearSearch();
    changeFilter('all');
  };

  return (
    <div className={styles.workspace}>
      <header className={styles.pageHeading}>
        <h1>課務</h1>
        <div className={shared.actions}>
          <Link href={campusServiceHref('/learning-analytics', campusSearch)} className={styles.quietLink}>
            個人學習分析
          </Link>
          <Link
            href={campusServiceHref('/grades?tab=feedback', campusSearch)}
            className={styles.quietLink}
          >
            <CampusIcon name="calendar" size={18} />
            課業成績與回饋
          </Link>
          <button
            type="button"
            className={`${shared.button} ${shared.secondary}`}
            disabled={reading || schoolBusy}
            aria-describedby={items && reading ? 'course-list-refresh' : undefined}
            onClick={refreshCourses}
          >
            更新課程
          </button>
        </div>
      </header>
      <nav className={styles.workspaceNavigation} aria-label="課務工作區">
        <Link href={campusServiceHref('/timetable', campusSearch)}>課表</Link>
        <button
          type="button"
          aria-pressed={workspaceView === 'courses'}
          onClick={() => changeView('courses')}
        >
          課程
        </button>
        <button
          type="button"
          aria-pressed={workspaceView === 'tasks'}
          onClick={() => changeView('tasks')}
        >
          作業
        </button>
        {hasTeachingCourse && <Link href={teacherReviewHref(context)}><CampusIcon name="course" size={18} />批閱工作台<span aria-hidden="true">→</span></Link>}
      </nav>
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
          {schoolEnabled && schoolCoursework?.view.phase === 'ready' && !schoolSnapshot && !schoolBusy && (
            <button type="button" className={shared.button} onClick={() => void schoolCoursework.load(true)}>確認並重新讀取學校課程</button>
          )}
          {schoolEnabled && schoolCoursework && (schoolBusy || schoolMessage || schoolCoursework.view.reconnect || schoolSnapshot?.partial || schoolSnapshot?.errors.length || !schoolSnapshot) && (
            <div className={shared.notice} role={schoolCoursework.view.phase === 'error' ? 'alert' : 'status'}>
              {schoolBusy ? '正在更新學校課程與作業…'
                : schoolCoursework.view.phase === 'disconnected' ? '學校課務尚未連接。'
                  : schoolMessage ? schoolMessage
                    : schoolCoursework.view.reconnect ? '學校連線已失效，請重新登入。'
                    : schoolSnapshot ? '部分學校課務尚未取得。' : '學校課程與作業尚未讀取。'}
              {!schoolBusy && schoolCoursework.view.phase !== 'disconnected' && <button type="button" className={styles.textButton}
                onClick={() => void schoolCoursework.load(schoolCoursework.view.phase === 'ready')}>
                {schoolCoursework.view.phase === 'error' ? '重新確認學校連接' : schoolSnapshot ? '重試學校課務' : '讀取學校課務'}
              </button>}
              {schoolCoursework.view.reconnect && (
                <Link href="/auth/platform/campus?returnUrl=%2Fclassroom">重新登入學校帳號</Link>
              )}
              {(schoolCoursework.view.phase === 'disconnected' || schoolCoursework.view.reconnect) && (
                <Link href="/tronclass?campus=pu">{schoolCoursework.view.reconnect ? '重新連接玩課雲' : '連接玩課雲'}</Link>
              )}
            </div>
          )}
          <div hidden={workspaceView !== 'tasks'}>
          {directoryReady && (
            <StudyAgenda
              workspaces={items ?? emptyWorkspaces}
              schoolCoursework={schoolCoursework}
              schoolSnapshot={schoolSnapshot}
              schoolPending={schoolBusy}
              schoolIncomplete={!!schoolCoursework && !schoolSnapshot}
              platformLoading={reading}
              platformIncomplete={items === null || !!error}
              onRefreshSchool={schoolCoursework ? () => void schoolCoursework.load(schoolCoursework.view.phase === 'ready') : undefined}
              filter={taskFilter}
              onFilter={changeTaskFilter}
              context={context}
            />
          )}
          {directoryReady && !items?.some(item => item.state === 'active' && item.memberRole === 'student') &&
            !schoolSnapshot?.courses.some(item => item.courseRole === 'student') && (
              <section className={styles.empty} role="status">
                <h2>{hasTeachingCourse ? '授課待辦' : '尚未取得修課待辦'}</h2>
                {hasTeachingCourse ? <Link className={shared.button} href={teacherReviewHref(context)}>批閱工作台</Link> :
                  <button type="button" className={shared.button} onClick={() => changeView('courses')}>查看課程</button>}
              </section>
            )}
          </div>
          <section hidden={workspaceView !== 'courses'} className={styles.directory} aria-labelledby="course-directory-title">
            <div className={styles.sectionHeading}>
              <h2 id="course-directory-title">課程列表</h2>
              {items && (
                <span className={styles.resultCount}>
                  {query ? `${shown.length} 門符合搜尋` : ''}
                  <span id="course-list-refresh" role="status">
                    {reading || schoolBusy ? '正在更新…' : ''}
                  </span>
                </span>
              )}
            </div>
            {directory.length > 0 && (
              <>
                <div className={styles.directoryToolbar}>
                  <label className={styles.searchBox}>
                    <CampusIcon name="search" size={18} />
                    <span className={styles.srOnly}>搜尋課程名稱</span>
                    <input
                      ref={courseSearch}
                      type="search"
                      value={query}
                      maxLength={120}
                      placeholder="搜尋課程名稱"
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
                      {query && <span>{directory.filter(item => classroomCourseInDirectory(item, value)).length}</span>}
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
                <h3>{directoryComplete ? schoolEnabled ? '目前沒有可顯示的課程' : '先加入你的第一門課' : '其他課程尚未讀取完成'}</h3>
                <p>請向授課老師索取邀請碼。</p>
                <button
                  type="button"
                  className={shared.button}
                  onClick={() => {
                    setAction('join');
                    document.getElementById('course-entry')?.scrollIntoView({ block: 'nearest' });
                  }}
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
                    onClick={() => {
                      setAction('join');
                      document.getElementById('course-entry')?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    加入課程
                  </button>
                ) : null}
              </div>
            ) : directoryReady ? (
              <>
                {query && <p
                  className={styles.directoryStatus}
                  role="status"
                  data-testid={`classroom-query-status-${matchKind}`}
                >
                  {fromTimetable && matchKind === 'unique'
                    ? `剛好找到「${query}」這門課`
                    : query
                      ? `「${query}」找到 ${shown.length} 門課程`
                      : `${directoryFilters.find(([value]) => value === filter)?.[1]} · ${shown.length} 門`}
                </p>}
                <ul className={styles.courseGrid}>
                  {shown.map((item) => (
                    <li key={item.key}>
                      <Link
                        className={`${styles.courseCard}${fromTimetable && matchKind === 'unique' ? ` ${styles.courseCardHighlight}` : ''}`}
                        href={item.source === 'school' ? schoolCourseHref(item.course.id, { revision: schoolSnapshot?.revision }) : classroomCourseHref(item.course.id, context)}
                        transitionTypes={['nav-forward']}
                        data-testid={
                          fromTimetable && matchKind === 'unique'
                            ? 'classroom-query-unique'
                            : undefined
                        }
                        aria-current={fromTimetable && matchKind === 'unique' ? 'page' : undefined}
                        aria-label={
                          item.source === 'school'
                            ? `${item.title}，玩課雲課程${item.course.schedule ? ` ${item.course.schedule}` : ''}`
                            : `${item.title}，nuni 課程，${item.course.state === 'archived' ? '已封存' : courseRoleLabels[item.course.memberRole]}`
                        }
                      >
                        <span className={styles.courseIdentity}>
                          <CampusIcon
                            name={item.source === 'school' ? item.course.courseRole === 'teacher' ? 'people' : 'library' : item.course.memberRole === 'student' ? 'library' : 'people'}
                            size={21}
                          />
                          {item.source === 'nuni' && <span>
                            {item.course.state === 'archived'
                              ? '已封存'
                              : courseRoleLabels[item.course.memberRole]}
                          </span>}
                        </span>
                        <h3>{item.title}</h3>
                        {item.source === 'school' && item.course.schedule && <span>{item.course.schedule}</span>}
                        <CampusIcon name="arrow" size={18} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        </div>
        <aside className={styles.sidebar} aria-label="教材搜尋與課程操作">
          <section className={styles.sidePanel}>
            <div className={styles.sideTitle}>
              <CampusIcon name="library" size={20} />
              <h2>此裝置收藏</h2>
            </div>
            <Link
              className={`${shared.button} ${shared.secondary}`}
              href={classroomDirectoryHref(context, 'bookmarks')}
            >
              查看收藏的教材
            </Link>
          </section>
          {directoryReady && (
            <section className={styles.sidePanel}>
              <div className={styles.sideTitle}>
                <CampusIcon name="search" size={20} />
                <h2>找教材</h2>
              </div>
              <CourseMaterialSearch
                key={membershipKey}
                compact
                context={context}
                schoolCoursework={schoolCoursework?.view}
                onJoin={() => {
                  setAction('join');
                  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#join-course-form input[name="code"]')?.focus());
                }}
              />
            </section>
          )}
          <section className={styles.sidePanel} id="course-entry">
            <div className={styles.sideTitle}>
              <CampusIcon name="course" size={21} />
              <h2>加入新的課程</h2>
            </div>
            <div className={styles.entryActions} role="group" aria-label="選擇課程操作">
              <button
                className={`${shared.button} ${action === 'create' ? shared.secondary : ''}`}
                type="button"
                aria-expanded={action === 'join'}
                aria-controls="join-course-form"
                onClick={() => setAction(action === 'join' ? null : 'join')}
              >
                加入課程
              </button>
              <button
                className={`${shared.button} ${shared.secondary}`}
                type="button"
                aria-expanded={action === 'create'}
                aria-controls="create-course-form"
                onClick={() => setAction(action === 'create' ? null : 'create')}
              >
                我要開課
              </button>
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
              <p className={styles.scopeNote}>你將成為這門課的負責老師，可以發布教材並邀請學生。</p>
              <MutationForm
                label="確認建立課程"
                submit={async (data, key) =>
                  open(await classes.create(String(data.get('title')), key))
                }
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
          {sidebarFooter}
        </aside>
      </div>
    </div>
  );
}
