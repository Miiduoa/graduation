import { TronClassTimetableCourses } from '../components/TronClassTimetableCourses';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ClassroomMapButton } from '../components/ClassroomMapButton';
import { HomeRecommendationsList } from '../components/HomeRecommendationsList';
import {
  rankHomeRecommendations,
  type HomeRecommendationKind,
} from '@campus/shared/src/homeRecommendations';
import { CampusSessionGoogleLink } from './tronclass/CampusAccountEntry';
import { CampusTimetable } from './tronclass/CampusTimetable';
import { NextTimetableDayPreview } from '../components/NextTimetableDayPreview';
import { publishAgentCourseworkReading } from '../services/agentPerception/readings';
import { usePersonalImportScope } from '../state/personalImportScope';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { loadStudentHome } from '../data/studentHome';
import type { InboxTask } from '../data/types';
import { todayClassRowKey, todayClassTimeLabels } from '../utils/scheduleDisplayDays';
import { safeNavigate } from '../utils/safeNavigate';
import { rootNavigateNested } from '../app/rootNavigation';
import { aiOverlay } from '../app/useAIOverlay';
import { theme } from '../ui/theme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import {
  FadeIn,
  SkeletonPulse,
  motionDuration,
  motionEasing,
  useAnimateNextLayout,
  useStagger,
} from '../ui/motion';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { navigateFromInboxTask, resolveInboxAction } from '../services/inboxActions';
import { hasTCSession } from '../services/tronClassClient';
import { checkPushPermission, openNotificationSettings } from '../services/notifications';
import { isSchoolLoginEntryAvailable } from '../services/schoolLoginAvailability';
import {
  courseWorkNavForClass,
  resolveTimetableClassroomNav,
  todayCourseWorkNavigateTarget,
  type TimetableClassroomDestination,
} from '../hooks/timetableClassroomNav';
import { useTodayTimetableData } from '../hooks/useTodayTimetableData';
import { isCurrentPriorityTerm, pickTodayPriority } from '@campus/shared/src/todayPriority';
import {
  formatTodayHeaderDate,
  formatTodoDueLine,
  formatUpcomingDueLine,
  isDueWithinHours,
  isSameTaipeiDay,
  isTodoOverdue,
  pickNextAction,
  sortTodayClasses,
  TODAY_COPY,
  type TodayClass,
  type TodayTodo,
} from '@campus/shared/src/pickNextAction';
import {
  formatClassPlaceMeta,
  formatEventMeta,
  formatNextActionDueLine,
  formatTaipeiClock,
  formatTodayTitleDate,
  todayPersonalEvents,
} from '@campus/shared/src/todayFormat';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  NextActionCard,
  SectionHeading,
  StatePanel,
  StatusPill,
  TaskCard,
  TimelineRow,
  kitSize,
  kitType,
} from '../ui/kit';

type HomeState =
  | { scope: string; status: 'loading' | 'error' }
  | {
      scope: string;
      status: 'ready';
      tasks: InboxTask[];
      tasksComplete: boolean;
      updatedAt: Date | null;
      lmsConnected: boolean | null;
      /** A silent re-check is in flight; facts stay hidden until it answers. */
      checking?: boolean;
    };

type TodoRow = TodayTodo & { task?: InboxTask };

/** Remaining classes shown under 接下來 before the 再看 N 堂課 expander. */
const VISIBLE_CLASSES = 3;

/** Today already lists every to-do (待處理) and class (接下來); these cards would only repeat them. */
const SHOWN_ON_TODAY: ReadonlySet<HomeRecommendationKind> = new Set(['deadline', 'next-class']);

function todosFromInbox(tasks: InboxTask[]): TodoRow[] {
  return tasks.flatMap((task) => {
    if (task.kind !== 'assignment' && task.kind !== 'quiz') return [];
    // A malformed or missing deadline must not hide the work altogether.
    const rawDue = task.dueAt instanceof Date ? task.dueAt.getTime() : null;
    const due = rawDue !== null && Number.isFinite(rawDue) ? rawDue : null;
    return [
      {
        id: task.id,
        title: task.title,
        courseName: task.groupName,
        courseId: task.groupId,
        dueAt: due,
        task,
      },
    ];
  });
}

export default function StudentTodayScreen() {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const navigation = useNavigation();
  const animateNext = useAnimateNextLayout();
  const uid = auth.user?.uid;
  const profile = auth.profile?.uid === uid ? auth.profile : null;
  const schoolId = profile?.schoolId;
  const scope = JSON.stringify([uid, schoolId, profile?.role]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  // "nuni 注意到" files readings under the campus id of the signed-in scope; the profile may name
  // the same campus by another alias, and a reading under the wrong alias would never be found.
  const agentScope = usePersonalImportScope();
  const readingSchool = useRef<string | undefined>(schoolId);
  readingSchool.current =
    agentScope && schoolId && toPublicSchoolId(agentScope.schoolId) === toPublicSchoolId(schoolId)
      ? agentScope.schoolId
      : schoolId;
  const [state, setState] = useState<HomeState>({ scope, status: 'loading' });
  const [now, setNow] = useState(() => new Date());
  const [refreshState, setRefreshState] = useState<{ scope: string; request: number } | null>(null);
  const refreshGeneration = useRef(0);
  const [expandedTodoScope, setExpandedTodoScope] = useState<string | null>(null);
  const scrollY = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const generation = useRef(0);
  const current = state.scope === scope ? state : null;
  const data = current?.status === 'ready' ? current : null;
  const updatedAt = data?.updatedAt ?? null;
  const lmsConnected = data?.lmsConnected ?? null;
  const loading = !current || current.status === 'loading';
  const error = current?.status === 'error';
  const unsigned = !uid;
  const {
    status: timetableStatus,
    refreshing: timetableRefreshing,
    scope: timetableScope,
    classes,
    nextDay,
    unplacedCount,
    termKey,
    personalSchedule,
    retry: retryTimetable,
  } = useTodayTimetableData(now);

  const load = useCallback(
    async (silent = false) => {
      const request = ++generation.current;
      setState((previous) =>
        silent && previous.scope === scope && previous.status === 'ready'
          ? { ...previous, tasksComplete: false, checking: true }
          : { scope, status: 'loading' },
      );
      try {
        if (!uid) {
          if (request === generation.current && currentScope.current === scope)
            setState({
              scope,
              status: 'ready',
              tasks: [],
              tasksComplete: false,
              updatedAt: null,
              lmsConnected: null,
            });
          return;
        }
        const [{ tasks, tasksComplete }, connected] = await Promise.all([
          loadStudentHome(uid, schoolId, 'today'),
          hasTCSession().catch(() => false),
        ]);
        if (request === generation.current && currentScope.current === scope) {
          setState({
            scope,
            status: 'ready',
            tasks,
            tasksComplete: tasksComplete === true,
            lmsConnected: connected,
            updatedAt: new Date(),
          });
          // Hand the same reading to "nuni 注意到", so it notices this coursework without a second read.
          // Only a load that is still this account's and campus's gets here.
          const school = readingSchool.current;
          if (school && Array.isArray(tasks)) {
            publishAgentCourseworkReading({
              ownerKey: `firebase:${uid}`,
              schoolId: school,
              checkedAt: Date.now(),
              complete: tasksComplete === true,
              value: { tasks },
            });
          }
        }
      } catch {
        if (request === generation.current && currentScope.current === scope)
          setState({ scope, status: 'error' });
      }
    },
    [uid, schoolId, scope],
  );

  useFocusEffect(
    useCallback(() => {
      const y = scrollY.current;
      const frame = requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y, animated: false });
      });
      let day = new Date();
      let foreground =
        AppState.currentState !== 'inactive' && AppState.currentState !== 'background';
      setNow(day);
      if (foreground) void load(true);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') {
          if (foreground) {
            foreground = false;
            generation.current += 1;
            setState((previous) =>
              previous.status === 'ready' && previous.tasksComplete
                ? { ...previous, tasksComplete: false }
                : previous,
            );
          }
          return;
        }
        if (foreground) return;
        foreground = true;
        day = new Date();
        setNow(day);
        void load(true);
      });
      const timer = setInterval(() => {
        if (!foreground) return;
        const next = new Date();
        if (!isSameTaipeiDay(day.getTime(), next.getTime())) {
          void load(true);
          void retryTimetable();
        }
        day = next;
        setNow(next);
      }, 60_000);
      return () => {
        clearInterval(timer);
        subscription.remove();
        cancelAnimationFrame(frame);
        generation.current += 1;
        refreshGeneration.current += 1;
      };
    }, [load, retryTimetable]),
  );

  const todos = useMemo(() => todosFromInbox(data?.tasks ?? []), [data?.tasks]);

  const classRows = sortTodayClasses(classes, now);
  const pulling =
    refreshState?.scope === scope && refreshState.request === refreshGeneration.current;
  const workAction = pickNextAction([], todos, now);
  const nextTodo = 'todo' in workAction ? workAction.todo : null;
  const firstTodo = todos.find(
    (item) => item.id === nextTodo?.id && item.courseId === nextTodo.courseId,
  );
  const verifiedStudent =
    uid &&
    schoolId &&
    profile?.role === 'student' &&
    !auth.loading &&
    !auth.profileLoading &&
    !auth.tokenExpired &&
    !auth.tokenError &&
    !auth.error;
  const verifiedCoursework =
    verifiedStudent &&
    timetableScope?.owner === `firebase:${uid}` &&
    toPublicSchoolId(timetableScope.schoolId) === toPublicSchoolId(schoolId) &&
    data?.tasksComplete &&
    !pulling;
  const reminder =
    verifiedCoursework &&
    workAction.type === 'assignment' &&
    firstTodo?.title.trim() &&
    firstTodo.task?.assignmentId?.trim() &&
    firstTodo.task.groupId.trim()
      ? firstTodo
      : undefined;
  const priority =
    reminder &&
    !timetableRefreshing &&
    timetableStatus === 'ready' &&
    isCurrentPriorityTerm(termKey, now)
      ? pickTodayPriority(classes, [reminder], now)
      : null;
  const conflict = priority?.kind === 'deadline-during-class' ? priority : null;
  const reminderGeneration = generation.current;
  const activeReminder = useRef({ row: reminder, hasConflict: !!conflict });
  activeReminder.current = { row: reminder, hasConflict: !!conflict };
  const todoRows = firstTodo
    ? [firstTodo, ...todos.filter((item) => item.id !== firstTodo.id)]
    : todos;
  const todosExpanded = expandedTodoScope === scope;
  const firstLoad = unsigned
    ? timetableStatus === 'loading'
    : !updatedAt && (loading || timetableStatus === 'loading');
  const lmsUnconnected = !unsigned && !error && lmsConnected === false && todos.length === 0;
  // First appearance only: the sections that replace the skeleton enter once, staggered.
  const stagger = useStagger(!firstLoad);
  const showHero = Boolean(reminder?.task && updatedAt);
  // While a shown card is re-verified, hold its space without repeating unverified facts.
  const heroSeen = useRef<string | null>(null);
  const heroFirst = showHero && heroSeen.current !== scope;
  const heroChecking =
    !showHero && heroSeen.current === scope && !error && Boolean(pulling || data?.checking);
  useEffect(() => {
    if (showHero) heroSeen.current = scope;
  });

  const openCourse = (
    item: TodayClass & { courseWorkNav?: TimetableClassroomDestination; courseCode?: string },
  ) => {
    const target = todayCourseWorkNavigateTarget(courseWorkNavForClass(item));
    safeNavigate(navigation, target.screen, target.params);
  };
  const openTodo = (row: TodoRow, scrollToSubmit = false) => {
    if (scrollToSubmit && row.task) {
      // The task carries its real assignment / quiz ID and destination.
      // If opening fails, the navigation helper explains why; never invent a submit ID.
      return navigateFromInboxTask(navigation, row.task, {
        role: auth.profile?.role,
        isTeachingRole: false,
        scrollToSubmit,
      });
    }
    const target = todayCourseWorkNavigateTarget(
      resolveTimetableClassroomNav({
        // Inbox tasks already carry the real course/group ID; never infer it from a title.
        linkedCourseId: row.courseId,
        courseName: row.courseName,
      }),
    );
    return safeNavigate(navigation, target.screen, target.params);
  };
  const openWeek = () =>
    rootNavigateNested('學習', 'PersonalTimetable', termKey ? { term: termKey } : undefined);
  const openImport = () => rootNavigateNested('學習', 'PersonalImport', { kind: 'timetable' });
  const upcomingClass =
    timetableStatus === 'ready' ? classRows.find((item) => item.endAt > now.getTime()) : undefined;
  const recommendations = error
    ? []
    : rankHomeRecommendations({
        now,
        signedIn: !unsigned,
        roles: {
          isPlatformOperator: false,
          schoolRole: profile?.role ?? null,
          campusRole: profile?.role ?? null,
          teachingCourseCount: 0,
          studyingCourseCount: 0,
          appealsAssigned: false,
        },
        // A pending LMS check counts as linked, so the card never flashes in.
        school: { linked: Boolean(schoolId) && lmsConnected !== false, schoolId: schoolId ?? null },
        affiliation: null,
        nextClass: upcomingClass
          ? {
              title: upcomingClass.title,
              startAt: new Date(upcomingClass.startAt).toISOString(),
              endAt: new Date(upcomingClass.endAt).toISOString(),
              location: upcomingClass.location || null,
            }
          : null,
        todos: todos.map((item) => ({
          id: item.id,
          title: item.title,
          dueAt: item.dueAt !== null ? new Date(item.dueAt).toISOString() : null,
          href: null,
          courseName: item.courseName,
        })),
        todosStatus: data && !data.checking ? 'ready' : 'loading',
        creditAudit: null,
        creditAuditStatus: 'unavailable',
      }).filter((card) => !SHOWN_ON_TODAY.has(card.kind));
  const openRecommendation = (href: string) => {
    if (!href.startsWith('/')) return;
    if (href.startsWith('/login')) {
      rootNavigateNested('我的', isSchoolLoginEntryAvailable() ? 'SSOLogin' : 'MeHome');
    } else if (href === '/assignments' || href.startsWith('/classroom')) {
      rootNavigateNested('學習', 'Classroom');
    } else if (href.startsWith('/timetable')) {
      openWeek();
    } else {
      void Linking.openURL('https://nuni.tw' + href).catch(() => {});
    }
  };
  const refresh = async () => {
    const request = ++refreshGeneration.current;
    setRefreshState({ scope, request });
    await Promise.allSettled([load(true), retryTimetable()]);
    if (currentScope.current === scope && refreshGeneration.current === request) {
      setRefreshState(null);
    }
  };

  const scheduleSection = (
    <TodayClassList
      key={JSON.stringify([
        timetableScope?.owner,
        timetableScope?.schoolId,
        termKey,
        formatTodayHeaderDate(now),
      ])}
      classes={classRows}
      nextDay={nextDay}
      unplacedCount={unplacedCount}
      timetableScope={timetableRefreshing ? null : timetableScope}
      status={timetableStatus}
      now={now}
      styles={s}
      onOpenClass={openCourse}
      onRetry={() => void retryTimetable()}
      onImport={openImport}
      onOpenTimetable={openWeek}
    />
  );
  const todoSection = (
    <TodoList
      todos={todoRows}
      expanded={todosExpanded}
      lmsUnconnected={lmsUnconnected}
      now={now}
      styles={s}
      onOpen={openTodo}
      onOpenAll={() => rootNavigateNested('學習', 'Classroom')}
      onToggleExpanded={() => {
        animateNext();
        setExpandedTodoScope((previous) => (previous === scope ? null : scope));
      }}
    />
  );

  // 進行中: today's personal calendar entries, only while account, school and data agree.
  const personalEvents = useMemo(
    () =>
      uid &&
      schoolId &&
      !auth.loading &&
      !auth.profileLoading &&
      !auth.tokenExpired &&
      !auth.tokenError &&
      !auth.error &&
      profile?.role === 'student' &&
      personalSchedule?.scope.owner === `firebase:${uid}` &&
      toPublicSchoolId(personalSchedule.scope.schoolId) === toPublicSchoolId(schoolId)
        ? todayPersonalEvents(personalSchedule.records, personalSchedule.scope.schoolId, now)
        : [],
    [
      uid,
      schoolId,
      auth.loading,
      auth.profileLoading,
      auth.tokenExpired,
      auth.tokenError,
      auth.error,
      profile?.role,
      personalSchedule,
      now,
    ],
  );
  const [reminderPermission, setReminderPermission] = useState<'granted' | 'off' | 'unknown'>(
    'unknown',
  );
  const hasPersonalEvents = personalEvents.length > 0;
  useEffect(() => {
    if (!hasPersonalEvents) return;
    let active = true;
    checkPushPermission()
      .then((result) => {
        if (active) setReminderPermission(result.granted ? 'granted' : 'off');
      })
      .catch(() => {
        if (active) setReminderPermission('unknown');
      });
    return () => {
      active = false;
    };
  }, [hasPersonalEvents, now]);

  const openPersonalEvent = (eventId: string, endAt: number) => {
    if (Date.now() >= endAt || !personalSchedule || scope !== currentScope.current) return;
    rootNavigateNested('學習', 'PersonalCalendar', {
      eventId,
      eventScope: JSON.stringify(personalSchedule.scope),
    });
  };

  if (unsigned) {
    return (
      <View style={s.page} testID="student-today">
        <ScrollView contentContainerStyle={s.content}>
          <TodayHeader now={now} styles={s} />
          <EntryGroup testID="today-public-entries">
            <EntryRow
              name="探索校園"
              icon="compass-outline"
              onPress={() => safeNavigate(navigation, 'Explore', { workContext: 'student' })}
            />
            <EntryRow name="我的課表" icon="grid-outline" onPress={openWeek} />
            <EntryRow
              name="個人行事曆"
              icon="calendar-outline"
              onPress={() => rootNavigateNested('學習', 'PersonalCalendar')}
            />
          </EntryGroup>
          <View style={s.buttonStack}>
            <ActionButton
              label="登入帳號"
              onPress={() => {
                rootNavigateNested('我的', 'MeHome');
              }}
              accessibilityHint="登入後會顯示你的課程待辦"
            />
            {isSchoolLoginEntryAvailable() ? (
              <ActionButton
                variant="secondary"
                label="選擇學校"
                onPress={() => {
                  rootNavigateNested('我的', 'SSOLogin');
                }}
              />
            ) : null}
          </View>
        </ScrollView>
      </View>
    );
  }

  const heroIsQuiz = reminder?.task?.kind === 'quiz';
  const heroTitle = reminder
    ? [reminder.courseName?.trim(), reminder.title.trim()].filter(Boolean).join('\n')
    : '';

  return (
    <View style={s.page} testID="student-today">
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.content}
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => void refresh()}
            tintColor={theme.colors.accent}
          />
        }
      >
        <TodayHeader now={now} styles={s} />
        {error ? (
          <StatePanel
            kind="error"
            testID="today-coursework-error"
            title="暫時讀不到課程資料"
            message="請重新讀取。"
            primaryAction={{ label: '重新讀取', onPress: () => void load() }}
            secondaryAction={
              auth.tokenExpired && isSchoolLoginEntryAvailable()
                ? { label: '重新登入學校', onPress: () => rootNavigateNested('我的', 'SSOLogin') }
                : undefined
            }
          />
        ) : null}
        {showHero && reminder?.task && updatedAt ? (
          <FadeIn delay={stagger(0).delay} disabled={!heroFirst}>
            <NextActionCard
              testID="today-next-up"
              meta={
                conflict
                  ? `${conflict.course.title} ${formatTaipeiClock(conflict.course.startAt)}–${formatTaipeiClock(conflict.course.endAt)} 上課・${formatTaipeiClock(conflict.todo.dueAt ?? 0)} 截止`
                  : formatNextActionDueLine(reminder.dueAt, now)
              }
              title={heroTitle}
              actionLabel={heroIsQuiz ? '繼續準備測驗' : '繼續準備作業'}
              actionAccessibilityHint={heroIsQuiz ? '開啟這份測驗' : '開啟這份作業的繳交頁'}
              onAction={() => {
                if (
                  generation.current === reminderGeneration &&
                  activeReminder.current.row === reminder &&
                  activeReminder.current.hasConflict === !!conflict &&
                  isDueWithinHours(reminder, new Date(), 24)
                ) {
                  openTodo(reminder, true);
                }
              }}
            />
          </FadeIn>
        ) : heroChecking ? (
          <HeroPlaceholder styles={s} />
        ) : null}
        {firstLoad ? (
          <TodaySkeleton styles={s} />
        ) : (
          <>
            <FadeIn {...stagger(1)}>{scheduleSection}</FadeIn>
            {hasPersonalEvents ? (
              <View style={s.section} testID="today-in-progress">
                <SectionHeading
                  title="進行中"
                  actionLabel="看全部"
                  onAction={() => rootNavigateNested('學習', 'PersonalCalendar')}
                />
                {personalEvents.map((event) => (
                  <TaskCard
                    key={event.id}
                    title={event.title}
                    meta={formatEventMeta(event)}
                    status={
                      reminderPermission === 'off' ? (
                        <StatusPill label="提醒未開啟" tone="warning" icon={null} />
                      ) : (
                        <StatusPill label="已加入" tone="brand" icon={null} />
                      )
                    }
                    accessibilityLabel={[
                      `查看個人行程「${event.title}」`,
                      formatEventMeta(event),
                      reminderPermission === 'off' ? '提醒未開啟' : '已加入',
                    ].join('，')}
                    onPress={() => openPersonalEvent(event.id, event.endAt)}
                  />
                ))}
                {reminderPermission === 'off' ? (
                  <ActionButton
                    variant="secondary"
                    label="完成提醒設定"
                    accessibilityHint="開啟系統通知設定"
                    onPress={openNotificationSettings}
                  />
                ) : null}
              </View>
            ) : null}
            {!error && (todos.length > 0 || lmsUnconnected || data) ? (
              <FadeIn {...stagger(2)}>{todoSection}</FadeIn>
            ) : null}
          </>
        )}
        <CampusSessionGoogleLink schoolId={schoolId} />
        <CampusTimetable schoolId={schoolId} />
        <TronClassTimetableCourses schoolId={timetableScope?.schoolId} />
        <HomeRecommendationsList
          recommendations={recommendations}
          loading={!updatedAt && !error}
          onOpen={openRecommendation}
          onAsk={(prompt) => aiOverlay.open({ prompt, source: 'home-recommendation' })}
        />
      </ScrollView>
    </View>
  );
}

/** 今天 title, then the date line. Shared with the loading screen. */
function TodayHeader({
  now,
  title = '今天',
  styles: s,
}: {
  now: Date;
  title?: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={s.dayHeader}>
      <Text accessibilityRole="header" style={s.heading}>
        {title}
      </Text>
      <Text style={s.date}>{formatTodayTitleDate(now)}</Text>
    </View>
  );
}

/**
 * Today while the account role is still being confirmed: the same header and the same
 * skeleton the student screen shows, so nothing jumps when it resolves.
 */
export function TodayLoadingScreen({ title = '今天' }: { title?: string }) {
  const s = useThemeStyleSheet(createStyles);
  const [now] = useState(() => new Date());
  return (
    <View style={s.page} testID="today-loading">
      <ScrollView contentContainerStyle={s.content} scrollEnabled={false}>
        <TodayHeader now={now} title={title} styles={s} />
        <View accessible accessibilityLabel="正在確認帳號身分" accessibilityState={{ busy: true }}>
          <SkeletonPulse style={s.loadingBody}>
            <View style={s.skeletonHero} />
            <SkeletonSections styles={s} />
          </SkeletonPulse>
        </View>
      </ScrollView>
    </View>
  );
}

/** Same size as the next-action card, in the brand colour, while it is re-checked. */
function HeroPlaceholder({ styles: s }: { styles: ReturnType<typeof createStyles> }) {
  return (
    <View
      style={s.heroPlaceholder}
      testID="today-next-up-checking"
      accessible
      accessibilityLabel="正在重新確認下一件事"
      accessibilityState={{ busy: true }}
    >
      <SkeletonPulse style={s.heroSkeleton}>
        <View style={[s.heroBar, { width: 128, height: 14 }]} />
        <View style={[s.heroBar, { width: '72%', height: 22 }]} />
        <View style={[s.heroBar, { width: '54%', height: 22 }]} />
        <View style={[s.heroBar, s.heroButtonBar]} />
      </SkeletonPulse>
    </View>
  );
}

/** Section header plus rows, matching the 接下來 / 待處理 layout. */
function SkeletonSections({
  styles: s,
  rows = [3, 2],
}: {
  styles: ReturnType<typeof createStyles>;
  rows?: number[];
}) {
  return (
    <>
      {rows.map((count, section) => (
        <View key={section} style={s.section}>
          <View style={s.skeletonHeader}>
            <View style={[s.skeletonBar, s.skeletonSectionTitle]} />
            <View style={[s.skeletonBar, s.skeletonLink]} />
          </View>
          <SkeletonRows count={count} styles={s} />
        </View>
      ))}
    </>
  );
}

function SkeletonRows({
  count,
  styles: s,
}: {
  count: number;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={s.cardList}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={s.skeletonRow}>
          <View style={[s.skeletonBar, s.skeletonTime]} />
          <View style={s.skeletonCard}>
            <View
              style={[s.skeletonBar, s.skeletonRowTitle, { width: index % 2 ? '54%' : '68%' }]}
            />
            <View style={[s.skeletonBar, s.skeletonRowMeta]} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Text action: dims while pressed (platform convention), never scales. */
function LinkButton({
  label,
  onPress,
  styles: s,
}: {
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      pressScale={1}
      hitSlop={{ left: 8, right: 8 }}
      style={({ pressed }) => [s.textButton, pressed && s.linkPressed]}
    >
      <Text style={s.link}>{label}</Text>
    </ActionPressable>
  );
}

/** Expand / collapse with a chevron that turns over; the reflow is animated by the caller. */
function ExpandButton({
  label,
  expanded,
  onPress,
  styles: s,
}: {
  label: string;
  expanded: boolean;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onPress}
      pressScale={1}
      style={({ pressed }) => [s.textButton, s.expandButton, pressed && s.linkPressed]}
    >
      <Text style={s.link}>{label}</Text>
      <DisclosureChevron expanded={expanded} color={theme.colors.accent} />
    </ActionPressable>
  );
}

function TodaySkeleton({ styles: s }: { styles: ReturnType<typeof createStyles> }) {
  return (
    <View
      accessible
      accessibilityLabel="正在讀取今天的課表與待辦"
      accessibilityState={{ busy: true }}
      testID="today-skeleton"
    >
      <SkeletonPulse style={s.skeletonStack}>
        <SkeletonSections styles={s} />
      </SkeletonPulse>
    </View>
  );
}

function TodayClassList({
  classes,
  nextDay,
  unplacedCount,
  timetableScope,
  status,
  now,
  styles: s,
  onOpenClass,
  onRetry,
  onImport,
  onOpenTimetable,
}: {
  nextDay: ReturnType<typeof useTodayTimetableData>['nextDay'];
  unplacedCount: number;
  timetableScope: ReturnType<typeof useTodayTimetableData>['scope'];
  classes: Array<
    TodayClass & { courseWorkNav?: TimetableClassroomDestination; courseCode?: string }
  >;
  status: string;
  now: Date;
  styles: ReturnType<typeof createStyles>;
  onOpenClass: (
    item: TodayClass & { courseWorkNav?: TimetableClassroomDestination; courseCode?: string },
  ) => void;
  onRetry: () => void;
  onImport: () => void;
  onOpenTimetable: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const animateNext = useAnimateNextLayout();
  // Ended classes leave the list; only what is still ahead (or under way) is shown.
  const remaining = classes.filter((item) => item.endAt > now.getTime());
  const visible = expanded ? remaining : remaining.slice(0, VISIBLE_CLASSES);
  const nextStart = remaining.find((item) => item.startAt > now.getTime())?.startAt;
  const allEnded = classes.length > 0 && remaining.length === 0;
  if (status === 'ready' && allEnded && !unplacedCount && !nextDay) return null;
  return (
    <View style={s.section} testID="today-schedule">
      <SectionHeading
        title="接下來"
        actionLabel="看課表"
        actionAccessibilityLabel="看課表"
        onAction={onOpenTimetable}
      />
      {status === 'loading' ? (
        <View accessible accessibilityLabel="正在讀取今天課表" accessibilityState={{ busy: true }}>
          <SkeletonPulse>
            <SkeletonRows count={2} styles={s} />
          </SkeletonPulse>
        </View>
      ) : status === 'error' ? (
        <View style={s.inlineState}>
          <Text accessibilityRole="alert" style={s.stateText}>
            {TODAY_COPY.timetableUnavailable}
          </Text>
          <LinkButton label={TODAY_COPY.retry} onPress={onRetry} styles={s} />
        </View>
      ) : status === 'empty' ? (
        <View style={s.inlineState}>
          <Text style={s.stateText}>{TODAY_COPY.noTimetable}</Text>
          <LinkButton label={TODAY_COPY.importTimetable} onPress={onImport} styles={s} />
        </View>
      ) : classes.length === 0 && !unplacedCount ? (
        <Text style={s.stateText}>今天沒有排課。</Text>
      ) : null}
      {status === 'ready' && unplacedCount > 0 && (
        <Text style={s.stateText}>部分課程還沒有上課時間，可到完整課表核對。</Text>
      )}
      {status === 'ready' && <NextTimetableDayPreview day={nextDay} scope={timetableScope} />}
      {status === 'ready' && visible.length > 0 && (
        <View style={s.cardList}>
          {visible.map((item) => {
            const time = todayClassTimeLabels(item, now);
            const ongoing = item.startAt <= now.getTime();
            const label = ongoing ? '上課中' : item.startAt === nextStart ? TODAY_COPY.nextClass : '';
            return (
              <View key={todayClassRowKey(item)} style={s.classRow}>
                <TimelineRow
                  time={time.start}
                  title={item.title}
                  meta={formatClassPlaceMeta(item.location || '', item.endAt)}
                  accessibilityLabel={[
                    label,
                    item.title,
                    time.start + ' 至 ' + time.end,
                    item.location || '教室未填',
                  ]
                    .filter(Boolean)
                    .join('，')}
                  accessibilityHint={item.courseId ? TODAY_COPY.viewCourse : TODAY_COPY.findCourse}
                  onPress={() => onOpenClass(item)}
                />
                <View style={s.classMapAction}>
                  <ClassroomMapButton location={item.location} scope={timetableScope} />
                </View>
              </View>
            );
          })}
          {remaining.length > VISIBLE_CLASSES && (
            <ExpandButton
              label={expanded ? '收合課程' : `再看 ${remaining.length - visible.length} 堂課`}
              expanded={expanded}
              styles={s}
              onPress={() => {
                animateNext();
                setExpanded(!expanded);
              }}
            />
          )}
        </View>
      )}
    </View>
  );
}

function TodoList({
  todos,
  expanded,
  lmsUnconnected,
  now,
  styles: s,
  onOpen,
  onToggleExpanded,
  onOpenAll,
}: {
  todos: TodoRow[];
  expanded: boolean;
  lmsUnconnected: boolean;
  now: Date;
  styles: ReturnType<typeof createStyles>;
  onOpen: (todo: TodoRow, scrollToSubmit?: boolean) => void;
  onOpenAll: () => void;
  onToggleExpanded: () => void;
}) {
  const visible = expanded ? todos : todos.slice(0, 3);
  const extra = Math.max(0, todos.length - 3);
  const reducedMotion = useReducedMotion();
  const animateNext = useAnimateNextLayout();
  // A to-do that a verified reload no longer lists fades out, then its row collapses.
  // Errors, sign-out and collapsing the list never count as finishing work.
  const listing = true as boolean;
  const signature = JSON.stringify([listing, visible.map((item) => item.id)]);
  const [shown, setShown] = useState({ signature, rows: visible, listing });
  const [finished, setFinished] = useState<Array<{ row: TodoRow; index: number }>>([]);
  if (shown.signature !== signature) {
    const remaining = new Set(todos.map((item) => item.id));
    const gone =
      shown.listing && listing && !reducedMotion
        ? shown.rows.flatMap((row, index) => (remaining.has(row.id) ? [] : [{ row, index }]))
        : [];
    setShown({ signature, rows: visible, listing });
    if (gone.length || (!listing && finished.length)) {
      setFinished((previous) =>
        listing
          ? [...previous.filter((item) => !gone.some((g) => g.row.id === item.row.id)), ...gone]
          : [],
      );
    }
  }
  const visibleIds = new Set(visible.map((item) => item.id));
  const leaving = listing ? finished.filter((item) => !visibleIds.has(item.row.id)) : [];
  const rows: Array<{ row: TodoRow; leaving: boolean }> = visible.map((row) => ({
    row,
    leaving: false,
  }));
  for (const item of [...leaving].sort((a, b) => a.index - b.index)) {
    rows.splice(Math.min(item.index, rows.length), 0, { row: item.row, leaving: true });
  }
  const removeFinished = (id: string) => {
    animateNext();
    setFinished((previous) => previous.filter((item) => item.row.id !== id));
  };
  return (
    <View style={s.section} testID="today-todos">
      <SectionHeading
        title="待處理"
        actionLabel="全部"
        actionAccessibilityLabel="查看全部課程待辦"
        onAction={onOpenAll}
      />
      {lmsUnconnected && todos.length === 0 && !leaving.length ? (
        <Text style={s.stateText}>{TODAY_COPY.lmsUnconnected}</Text>
      ) : rows.length === 0 ? (
        <Text style={s.stateText}>目前沒有待處理的作業或測驗。</Text>
      ) : (
        <View style={s.cardList}>
          {rows.map(({ row: item, leaving: finishing }) => {
            const overdue = isTodoOverdue(item, now);
            const soon = isDueWithinHours(item, now, 6);
            const due =
              item.dueAt !== null && !overdue && !isSameTaipeiDay(item.dueAt, now.getTime())
                ? formatUpcomingDueLine(item)
                : formatTodoDueLine(item, now);
            const direct = item.task ? resolveInboxAction(item.task) : null;
            const body = (
              <>
                <View
                  style={[
                    s.todoMarker,
                    overdue ? s.todoMarkerOverdue : soon ? s.todoMarkerSoon : undefined,
                  ]}
                  accessibilityElementsHidden
                />
                <View style={s.rowBody}>
                  <Text style={s.rowTitle}>{item.title}</Text>
                  {!!item.courseName && <Text style={s.rowMeta}>{item.courseName}</Text>}
                  <Text style={[s.rowMeta, overdue ? s.overdue : soon ? s.dueSoon : undefined]}>
                    {due}
                  </Text>
                </View>
              </>
            );
            if (finishing) {
              // The row looks exactly as it did, so the exit is a plain fade: it never
              // restyles the work as done, since the reload only says it is no longer listed.
              return (
                <FinishedTodo
                  key={'finished:' + item.id}
                  onDone={() => removeFinished(item.id)}
                  style={s.todoRow}
                >
                  <View style={[s.row, s.pressableRow, s.todoBody]}>{body}</View>
                  {direct ? (
                    <View style={s.inlineAction}>
                      <Text style={s.inlineActionText}>{direct.label}</Text>
                    </View>
                  ) : null}
                </FinishedTodo>
              );
            }
            return (
              <View key={item.id} style={s.todoRow}>
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}，${item.courseName}`}
                  accessibilityValue={{ text: due }}
                  onPress={() => onOpen(item)}
                  pressScale={1}
                  style={({ pressed }) => [
                    s.row,
                    s.pressableRow,
                    s.todoBody,
                    pressed && s.rowPressed,
                  ]}
                >
                  {body}
                </ActionPressable>
                {direct && (
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel={`${direct.label}，${item.title}`}
                    onPress={() => onOpen(item, true)}
                    style={({ pressed }) => [s.inlineAction, pressed && s.rowPressed]}
                  >
                    <Text style={s.inlineActionText}>{direct.label}</Text>
                  </ActionPressable>
                )}
              </View>
            );
          })}
          {extra > 0 ? (
            <ExpandButton
              label={expanded ? '收合待辦' : TODAY_COPY.moreTodos(extra)}
              expanded={expanded}
              onPress={onToggleExpanded}
              styles={s}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

/** A to-do the reload no longer lists: fades out (160ms exit), then the caller collapses its row. Not focusable. */
function FinishedTodo({
  children,
  style,
  onDone,
}: {
  children: React.ReactNode;
  style: React.ComponentProps<typeof View>['style'];
  onDone: () => void;
}) {
  const opacity = useAnimatedValue(1);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: motionDuration.exit,
      easing: motionEasing.exit,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start(({ finished }) => {
      if (finished) done.current();
    });
    return () => animation.stop();
  }, [opacity]);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="today-finished-todo"
      style={[style, { opacity }]}
    >
      {children}
    </Animated.View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 8,
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      gap: 24,
      paddingBottom: theme.space.xl,
    },
    dayHeader: { gap: 2 },
    heading: { ...kitType.title, color: theme.colors.text },
    date: {
      ...kitType.small,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    buttonStack: { gap: 16 },
    section: { gap: 12 },
    cardList: { gap: 8 },
    classRow: { gap: 0 },
    classMapAction: { alignSelf: 'flex-end' },
    inlineState: { gap: 0 },
    stateText: {
      ...kitType.small,
      color: theme.colors.textSecondary,
      paddingVertical: 4,
    },
    // 待處理: each item is its own card; the direct action sits beside the body.
    todoRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 8,
      paddingHorizontal: 16,
      paddingVertical: 4,
      borderRadius: kitSize.controlRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    row: {
      minHeight: kitSize.entryRow,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    pressableRow: {
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    todoBody: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 160,
    },
    todoMarker: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.border,
    },
    todoMarkerSoon: { backgroundColor: theme.colors.warning },
    todoMarkerOverdue: { backgroundColor: theme.colors.danger },
    inlineAction: {
      minHeight: 44,
      minWidth: 44,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 16,
      borderRadius: kitSize.controlRadius,
      backgroundColor: theme.colors.accentSoft,
    },
    inlineActionText: {
      ...kitType.small,
      fontWeight: '600',
      color: theme.colors.accent,
    },
    rowBody: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { ...kitType.label, color: theme.colors.text },
    rowMeta: {
      ...kitType.small,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    dueSoon: { color: theme.colors.warning, fontWeight: '600' },
    overdue: { color: theme.colors.danger, fontWeight: '600' },
    textButton: {
      minHeight: 44,
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },
    link: { ...kitType.small, fontWeight: '600', color: theme.colors.accent },
    linkPressed: { opacity: 0.6 },
    expandButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 4,
    },
    // Next-action placeholder: the brand card's size, with soft on-brand bars.
    heroPlaceholder: {
      minHeight: 198,
      padding: kitSize.cardPadding,
      borderRadius: kitSize.cardRadius,
      backgroundColor: theme.colors.accent,
    },
    heroSkeleton: { gap: 10 },
    heroBar: { borderRadius: 6, backgroundColor: theme.colors.onAccent, opacity: 0.24 },
    heroButtonBar: { height: kitSize.button, borderRadius: kitSize.controlRadius, marginTop: 6 },
    // Skeleton: the same section heading and card rows as the final layout.
    skeletonStack: { gap: 24 },
    skeletonHero: {
      height: 198,
      borderRadius: kitSize.cardRadius,
      backgroundColor: theme.colors.surface2,
    },
    skeletonHeader: {
      minHeight: kitSize.touch,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
    skeletonSectionTitle: { width: 88, height: 18 },
    skeletonLink: { width: 48, height: 14 },
    skeletonRow: { flexDirection: 'row', gap: 12 },
    skeletonTime: { width: 44, height: 16, marginTop: 18 },
    skeletonCard: {
      flex: 1,
      minHeight: kitSize.entryRow,
      gap: 8,
      padding: 16,
      borderRadius: kitSize.controlRadius,
      backgroundColor: theme.colors.surface,
    },
    skeletonRowTitle: { height: 16 },
    skeletonRowMeta: { width: '36%', height: 12 },
    loadingBody: { gap: 24 },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
  });
