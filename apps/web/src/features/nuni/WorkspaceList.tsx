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

const directoryFilters: [CourseDirectoryFilter, string][] = [
  ['all', '進行中'],
  ['studying', '我修的課'],
  ['teaching', '我教的課'],
  ['archived', '已封存'],
];

function inDirectory(course: NuniWorkspace, filter: CourseDirectoryFilter) {
  if (filter === 'archived') return course.state === 'archived';
  if (course.state !== 'active') return false;
  return (
    filter === 'all' ||
    (filter === 'studying' ? course.memberRole === 'student' : course.memberRole !== 'student')
  );
}

export function WorkspaceList({
  schoolCoursework,
  sidebarFooter,
}: {
  schoolCoursework?: ReactNode;
  /** Optional entries that may arrive late; rendered last so nothing above moves. */
  sidebarFooter?: ReactNode;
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
  const [action, setAction] = useState<'join' | 'create' | null>(null);
  const [nativeEntryExpanded, setNativeEntryExpanded] = useState(false);
  const [query, setQuery] = useState(() => (params.get('q') ?? '').slice(0, 120));
  const [filter, setFilter] = useState(() => courseDirectoryFilter(params.get('courses')));
  const [taskFilter, setTaskFilter] = useState(() => studyAgendaFilter(params.get('task')));
  const queryFromUrl = params.get('q') ?? '';
  const filterFromUrl = params.get('courses');
  const taskFromUrl = params.get('task');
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
  }, [queryFromUrl, filterFromUrl, taskFromUrl]);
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
  const context = contextParams.toString();
  const open = (workspace: NuniWorkspace) => {
    if (active.current) router.push(classroomCourseHref(workspace.id, context));
  };
  const membershipKey = (items ?? [])
    .map((item) => `${item.id}:${item.memberRole}:${item.state}:${item.title}`)
    .sort()
    .join('|');
  const inScope = (items ?? []).filter((item) => inDirectory(item, filter));
  const shown = filterCoursesByClassroomQuery(inScope, query, {
    fromTimetable,
    courseCode: courseCode || undefined,
  });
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
  const resetDirectory = () => {
    clearSearch();
    changeFilter('all');
  };

  const schoolOnly = Boolean(schoolCoursework) && items?.length === 0 && !error;
  const selectCourseAction = (value: 'join' | 'create') => {
    setNativeEntryExpanded(true);
    setAction((current) => (current === value ? null : value));
  };
  const courseEntry = (
    <section
      className={styles.sidePanel}
      id="course-entry"
      onFocusCapture={() => setNativeEntryExpanded(true)}
    >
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
          onClick={() => selectCourseAction('join')}
        >
          加入課程
        </button>
        <button
          className={`${shared.button} ${shared.secondary}`}
          type="button"
          aria-expanded={action === 'create'}
          aria-controls="create-course-form"
          onClick={() => selectCourseAction('create')}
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
  );

  return (
    <div className={styles.workspace}>
      <header className={styles.pageHeading}>
        <h1>我的課程</h1>
        <div className={shared.actions}>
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
            disabled={reading}
            aria-describedby={items && reading ? 'course-list-refresh' : undefined}
            onClick={() => setEpoch((value) => value + 1)}
          >
            更新課程
          </button>
        </div>
      </header>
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
      {schoolCoursework && <div className={styles.schoolCoursework}>{schoolCoursework}</div>}
      <div className={`${styles.homeGrid}${schoolOnly ? ` ${styles.schoolOnlyGrid}` : ''}`}>
        {!schoolOnly && (
          <div className={styles.mainColumn}>
            {items && items.length > 0 && (
              <StudyAgenda
                workspaces={items}
                filter={taskFilter}
                onFilter={changeTaskFilter}
                context={context}
              />
            )}
            <section className={styles.directory} aria-labelledby="course-directory-title">
              <div className={styles.sectionHeading}>
                <h2 id="course-directory-title">{schoolCoursework ? 'nuni 課程' : '課程列表'}</h2>
                {items && (
                  <span className={styles.resultCount}>
                    {items.filter((item) => item.state === 'active').length} 門進行中
                    <span id="course-list-refresh" role="status">
                      {reading ? ' · 正在更新…' : ''}
                    </span>
                  </span>
                )}
              </div>
              {items && items.length > 0 && (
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
                        <span>{items.filter((item) => inDirectory(item, value)).length}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {!items && reading ? (
                <CourseListSkeleton label="正在讀取課程…" />
              ) : items && items.length === 0 ? (
                <div className={styles.empty}>
                  <CampusIcon name="course" size={30} />
                  <h3>先加入你的第一門課</h3>
                  <p>請向授課老師索取邀請碼。</p>
                  <button
                    type="button"
                    className={shared.button}
                    onClick={() => {
                      setNativeEntryExpanded(true);
                      setAction('join');
                      document.getElementById('course-entry')?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    輸入邀請碼
                  </button>
                </div>
              ) : items && !shown.length ? (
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
                        setNativeEntryExpanded(true);
                        setAction('join');
                        document
                          .getElementById('course-entry')
                          ?.scrollIntoView({ block: 'nearest' });
                      }}
                    >
                      加入課程
                    </button>
                  ) : null}
                </div>
              ) : items ? (
                <>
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
                  <ul className={styles.courseGrid}>
                    {shown.map((item) => (
                      <li key={item.id}>
                        <Link
                          className={`${styles.courseCard}${fromTimetable && matchKind === 'unique' ? ` ${styles.courseCardHighlight}` : ''}`}
                          href={classroomCourseHref(item.id, context)}
                          transitionTypes={['nav-forward']}
                          data-testid={
                            fromTimetable && matchKind === 'unique'
                              ? 'classroom-query-unique'
                              : undefined
                          }
                          aria-current={
                            fromTimetable && matchKind === 'unique' ? 'page' : undefined
                          }
                        >
                          <span className={styles.courseIdentity}>
                            <CampusIcon
                              name={item.memberRole === 'student' ? 'library' : 'people'}
                              size={21}
                            />
                            <span>
                              {item.state === 'archived'
                                ? '已封存'
                                : courseRoleLabels[item.memberRole]}
                              {fromTimetable && matchKind === 'unique' ? ' · 課表對應' : ''}
                            </span>
                          </span>
                          <h3>{item.title}</h3>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          </div>
        )}
        <aside className={styles.sidebar} aria-label="教材搜尋與課程操作">
          {!schoolOnly && (
            <section className={styles.sidePanel}>
              <div className={styles.sideTitle}>
                <CampusIcon name="library" size={20} />
                <h2>此裝置收藏</h2>
              </div>
              <p>僅保存在目前帳號使用的瀏覽器。</p>
              <Link
                className={`${shared.button} ${shared.secondary}`}
                href={classroomDirectoryHref(context, 'bookmarks')}
              >
                查看收藏的教材
              </Link>
            </section>
          )}
          {items && items.length > 0 && (
            <section className={styles.sidePanel}>
              <div className={styles.sideTitle}>
                <CampusIcon name="search" size={20} />
                <h2>找教材</h2>
              </div>
              <CourseMaterialSearch key={membershipKey} compact context={context} />
            </section>
          )}
          {/* Keep both MutationForms mounted as school availability and the course list settle. */}
          <details
            className={schoolOnly ? styles.nativeCourseEntry : undefined}
            open={!schoolOnly || nativeEntryExpanded}
            onToggle={(event) => {
              if (schoolOnly) setNativeEntryExpanded(event.currentTarget.open);
            }}
          >
            <summary hidden={!schoolOnly}>加入或建立 nuni 課程</summary>
            {courseEntry}
            {schoolOnly && (
              <Link
                className={styles.quietLink}
                href={classroomDirectoryHref(context, 'bookmarks')}
              >
                查看收藏的教材
              </Link>
            )}
          </details>
          {!schoolOnly && (
            <p className={styles.scopeNote}>
              這裡是你在 nuni
              加入的課程，與瀏覽中的學校分開管理；校方正式課程與成績仍以學校系統為準。
            </p>
          )}
          {sidebarFooter}
        </aside>
      </div>
    </div>
  );
}
