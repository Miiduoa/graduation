import { TronClassTimetableCourses } from '../components/TronClassTimetableCourses';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ClassroomMapButton } from '../components/ClassroomMapButton';
import { CampusSessionGoogleLink } from './tronclass/CampusAccountEntry';
import { CampusTimetable } from './tronclass/CampusTimetable';
import { NextTimetableDayPreview } from '../components/NextTimetableDayPreview';
import { ServiceSection } from '../components/ServiceSection';
import { QuickCampusEntry } from '../components/QuickCampusEntry';
import { TodayClassCalendarOverlap } from '../components/TodayClassCalendarOverlap';
import { AgentNoticedCard } from '../components/agentPerception/AgentNoticedCard';
import { publishAgentCourseworkReading } from '../services/agentPerception/readings';
import { usePersonalImportScope } from '../state/personalImportScope';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { CampusPersonalization } from '../components/CampusPersonalization';
import { DisclosureChevron } from '../components/DisclosureChevron';
import {
  getMobileActionsForDestinations,
  type MobileQuickAction,
} from '../services/quickCampusActions';
import {
  TODAY_SERVICE_SHORTCUTS,
  TODAY_TIMETABLE_SETUP_DETAIL,
} from '@campus/shared/src/todayServiceShortcuts';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { loadStudentHome } from '../data/studentHome';
import type { InboxTask } from '../data/types';
import { todayClassRowKey, todayClassTimeLabels } from '../utils/scheduleDisplayDays';
import { safeNavigate } from '../utils/safeNavigate';
import { rootNavigateNested } from '../app/rootNavigation';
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
import { personalEventsOnDate } from '@campus/shared/src/imports/monthCalendar';
import { taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { navigateFromInboxTask, resolveInboxAction } from '../services/inboxActions';
import { hasTCSession } from '../services/tronClassClient';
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
  formatUpdatedAt,
  isDueWithinHours,
  isSameTaipeiDay,
  isTodoOverdue,
  pickNextAction,
  sortTodayClasses,
  TODAY_COPY,
  type TodayClass,
  type TodayTodo,
} from '@campus/shared/src/pickNextAction';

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

const shortcutIcons: Record<
  (typeof TODAY_SERVICE_SHORTCUTS)[number]['destination'],
  React.ComponentProps<typeof Ionicons>['name']
> = {
  '/map': 'map-outline',
  '/bus': 'bus-outline',
  '/cafeteria': 'restaurant-outline',
  '/library': 'library-outline',
};

/** One short greeting by Taipei time; the composer below says what nuni can do. */
export function todayGreeting(now: Date): string {
  const hour = taipeiParts(now)?.hour24 ?? 12;
  const part =
    hour >= 5 && hour < 11
      ? '早安'
      : hour >= 11 && hour < 14
        ? '午安'
        : hour >= 14 && hour < 18
          ? '下午好'
          : hour >= 18 && hour < 23
            ? '晚上好'
            : '夜深了';
  return `${part}，想先處理什麼？`;
}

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
  const openQuickAction = (quick: MobileQuickAction) => {
    if (quick.destination === '/classroom' && todos.length === 1) {
      // Use the current user's real assignment or quiz, never fabricate a submit id.
      return openTodo(todos[0], true);
    }
    return safeNavigate(navigation, quick.route);
  };
  const refresh = async () => {
    const request = ++refreshGeneration.current;
    setRefreshState({ scope, request });
    await Promise.allSettled([load(true), retryTimetable()]);
    if (currentScope.current === scope && refreshGeneration.current === request) {
      setRefreshState(null);
    }
  };

  const schedule =
    verifiedStudent &&
    personalSchedule?.scope.owner === `firebase:${uid}` &&
    toPublicSchoolId(personalSchedule.scope.schoolId) === toPublicSchoolId(schoolId)
      ? personalSchedule
      : null;
  const upcomingEvent =
    schedule &&
    personalEventsOnDate(schedule.records, taipeiDayKey(now)!).find(
      (row) =>
        row.schoolId === schedule.scope.schoolId &&
        row.title.trim() &&
        (row.allDay ||
          (row.endTime &&
            Date.parse((row.endDate || row.date) + 'T' + row.endTime + ':00+08:00') >
              now.getTime())),
    );
  const openEvent = (eventId: string) => {
    if (!schedule || scope !== currentScope.current) return;
    rootNavigateNested('學習', 'PersonalCalendar', {
      eventId,
      eventScope: JSON.stringify(schedule.scope),
    });
  };
  const urgentWorkFirst =
    !showHero && todos.some((todo) => isDueWithinHours(todo, now, 24) || isTodoOverdue(todo, now));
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
      unsigned={unsigned}
      error={error}
      lmsUnconnected={lmsUnconnected}
      now={now}
      styles={s}
      onOpen={openTodo}
      onOpenCalendar={() => safeNavigate(navigation, 'SmartCalendarScreen')}
      onToggleExpanded={() => {
        animateNext();
        setExpandedTodoScope((previous) => (previous === scope ? null : scope));
      }}
      onRetry={() => void load()}
    />
  );

  return (
    <SafeAreaView style={s.page} edges={['top']} testID="student-today">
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
        <TodayHeader
          now={now}
          updatedAt={updatedAt}
          styles={s}
          onOpenStudentCard={
            profile?.role === 'student'
              ? () => rootNavigateNested('我的', 'StudentCard')
              : undefined
          }
        />
        {showHero && reminder?.task && updatedAt ? (
          <FadeIn delay={stagger(0).delay} disabled={!heroFirst}>
            <View style={s.reminder} testID="today-next-up">
              <Text accessibilityRole="header" style={s.reminderTitle}>
                {conflict ? '下一件事' : '下一件事 · 最近到期'}
              </Text>
              <Text style={s.reminderHeading}>
                {conflict
                  ? reminder.title
                  : [reminder.courseName, reminder.title].filter(Boolean).join('\n')}
              </Text>
              <Text style={s.reminderReason}>
                {conflict?.reason ?? formatUpcomingDueLine(reminder)}
              </Text>
              <Text style={s.reminderSource}>
                依據{conflict ? '你的課表與' : ''}課程待辦 · {formatUpdatedAt(updatedAt)}
              </Text>
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel={`查看提醒的${reminder.task.kind === 'quiz' ? '測驗' : '作業'}，${reminder.title}`}
                onPress={() => {
                  if (
                    generation.current === reminderGeneration &&
                    activeReminder.current.row === reminder &&
                    activeReminder.current.hasConflict === !!conflict &&
                    isDueWithinHours(reminder, new Date(), 24)
                  ) {
                    openTodo(reminder, true);
                  }
                }}
                style={({ pressed }) => [s.reminderAction, pressed && s.reminderActionPressed]}
              >
                <Text style={s.reminderActionText}>
                  {reminder.task.kind === 'quiz' ? '查看測驗' : '繼續準備作業'}
                </Text>
                <Ionicons name="arrow-forward" size={16} color={theme.colors.accent} />
              </ActionPressable>
            </View>
          </FadeIn>
        ) : heroChecking ? (
          <HeroPlaceholder styles={s} />
        ) : null}
        {uid &&
          schoolId &&
          !auth.loading &&
          !auth.profileLoading &&
          !auth.tokenExpired &&
          !auth.tokenError &&
          !auth.error &&
          profile?.role === 'student' &&
          personalSchedule?.scope.owner === `firebase:${uid}` &&
          toPublicSchoolId(personalSchedule.scope.schoolId) === toPublicSchoolId(schoolId) && (
            <TodayClassCalendarOverlap
              records={personalSchedule.records}
              schoolId={personalSchedule.scope.schoolId}
              now={now}
              onOpenEvent={(eventId) =>
                rootNavigateNested('學習', 'PersonalCalendar', {
                  eventId,
                  eventScope: JSON.stringify(personalSchedule.scope),
                })
              }
            />
          )}
        <TronClassTimetableCourses schoolId={timetableScope?.schoolId} />
        {firstLoad ? (
          <TodaySkeleton styles={s} />
        ) : (
          (urgentWorkFirst ? (['todo', 'schedule'] as const) : (['schedule', 'todo'] as const)).map(
            (section, index) => (
              <FadeIn key={section} {...stagger(index + 1)}>
                {section === 'todo' ? todoSection : scheduleSection}
              </FadeIn>
            ),
          )
        )}
        {schedule && (
          <TodayClassCalendarOverlap
            records={schedule.records}
            schoolId={schedule.scope.schoolId}
            now={now}
            onOpenEvent={openEvent}
          />
        )}
        {upcomingEvent && (
          <View style={s.section}>
            <View style={s.sectionHeader}>
              <Text accessibilityRole="header" style={s.sectionTitle}>
                進行中
              </Text>
              <LinkButton
                label="看全部"
                onPress={() => rootNavigateNested('學習', 'PersonalCalendar')}
                styles={s}
              />
            </View>
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={'開啟行程「' + upcomingEvent.title + '」'}
              onPress={() => openEvent(upcomingEvent.id)}
              style={({ pressed }) => [s.event, pressed && s.rowPressed]}
            >
              <View style={s.sectionHeader}>
                <Text style={[s.rowTitle, s.rowBody]}>{upcomingEvent.title}</Text>
                <Text style={s.added}>已加入</Text>
              </View>
              <Text style={s.rowMeta}>
                {[
                  upcomingEvent.allDay
                    ? '全天'
                    : [
                        upcomingEvent.startTime,
                        (upcomingEvent.endDate && upcomingEvent.endDate !== upcomingEvent.date
                          ? upcomingEvent.endDate + ' '
                          : '') + upcomingEvent.endTime,
                      ].join('–'),
                  upcomingEvent.location,
                ]
                  .filter(Boolean)
                  .join('・')}
              </Text>
            </ActionPressable>
          </View>
        )}
        <CampusSessionGoogleLink schoolId={schoolId} />
        <CampusTimetable schoolId={schoolId} />
        <TronClassTimetableCourses schoolId={timetableScope?.schoolId} />
        <AgentNoticedCard
          placement="today"
          nav="school"
          onOpenSettings={() => rootNavigateNested('我的', 'AgentPerceptionSettings')}
          onAsk={(question) =>
            safeNavigate(navigation, 'AIChat', { prompt: question }, { fallbackMessage: null })
          }
        />
        <QuickCampusEntry
          key={scope}
          uid={uid}
          schoolId={schoolId}
          presentation="workspace"
          greeting={todayGreeting(now)}
          navigation={navigation}
          onOpen={openQuickAction}
          onOpenAssistantRoute={(route) => safeNavigate(navigation, route)}
          onExplore={() => safeNavigate(navigation, 'Explore', { workContext: 'student' })}
        />
        <ServiceSection
          title="常用"
          items={[
            { label: '課表', icon: 'calendar-outline', onPress: openWeek },
            {
              label: '校園服務',
              icon: 'grid-outline',
              onPress: () => safeNavigate(navigation, 'CampusHome'),
            },
            {
              label: '社群',
              icon: 'people-outline',
              onPress: () => safeNavigate(navigation, 'CampusSocialScreen'),
            },
            {
              label: '通知',
              icon: 'notifications-outline',
              onPress: () => safeNavigate(navigation, 'Notifications'),
            },
          ]}
        />
        <View style={s.section} testID="today-service-shortcuts">
          <View style={s.shortcutGrid}>
            {TODAY_SERVICE_SHORTCUTS.map((item) => (
              <ActionPressable
                key={item.destination}
                accessibilityRole="button"
                accessibilityLabel={`校園服務：${item.label}`}
                accessibilityHint={item.detail}
                onPress={() => {
                  const action = getMobileActionsForDestinations([item.destination])[0];
                  if (action) openQuickAction(action);
                }}
                style={({ pressed }) => [s.shortcut, pressed && s.shortcutPressed]}
              >
                <Ionicons
                  name={shortcutIcons[item.destination]}
                  size={22}
                  color={theme.colors.accent}
                />
                <View style={s.rowBody}>
                  <Text style={s.rowTitle}>{item.label}</Text>
                </View>
              </ActionPressable>
            ))}
          </View>
        </View>
        <CampusPersonalization now={now} />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Date, the 今天 title and when coursework was last read. Shared with the loading screen. */
function TodayHeader({
  now,
  updatedAt,
  title = '今天',
  styles: s,
  onOpenStudentCard,
}: {
  now: Date;
  updatedAt?: Date | null;
  title?: string;
  styles: ReturnType<typeof createStyles>;
  onOpenStudentCard?: () => void;
}) {
  return (
    <View style={s.dayHeader}>
      <View style={s.dayTitleBlock}>
        <Text accessibilityRole="header" style={s.heading}>
          {title}
        </Text>
        <Text style={s.date}>{formatTodayHeaderDate(now)}</Text>
        {/* The update line keeps its height while coursework loads, so nothing below shifts. */}
        {updatedAt ? (
          <Text style={s.updated}>{formatUpdatedAt(updatedAt)}</Text>
        ) : (
          <View
            style={s.updatedPlaceholder}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        )}
      </View>
      {onOpenStudentCard ? (
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="開啟數位學生證"
          onPress={onOpenStudentCard}
          style={({ pressed }) => [s.studentCard, pressed && s.studentCardPressed]}
        >
          <Ionicons name="id-card-outline" size={17} color={theme.colors.accent} />
          <Text style={s.studentCardLabel}>學生證</Text>
        </ActionPressable>
      ) : null}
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
    <SafeAreaView style={s.page} edges={['top']} testID="today-loading">
      <ScrollView contentContainerStyle={s.content} scrollEnabled={false}>
        <TodayHeader now={now} title={title} styles={s} />
        <View accessible accessibilityLabel="正在確認帳號身分" accessibilityState={{ busy: true }}>
          <SkeletonPulse style={s.loadingBody}>
            {/* Greeting, composer, starter chips and the footnote line, as QuickCampusEntry lays them out. */}
            <View style={s.skeletonWorkspace}>
              <View style={[s.skeletonBar, s.skeletonGreeting]} />
              <View style={s.skeletonComposer} />
              <View style={s.skeletonChips}>
                <View style={[s.skeletonChip, { width: 128 }]} />
                <View style={[s.skeletonChip, { width: 168 }]} />
                <View style={[s.skeletonChip, { width: 112 }]} />
                <View style={[s.skeletonChip, { width: 100 }]} />
              </View>
              <View style={[s.skeletonBar, s.skeletonFootnote]} />
            </View>
            <SkeletonSections styles={s} />
          </SkeletonPulse>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Same shape as the 下一件事 card: label, title, two facts and the action. */
function HeroPlaceholder({ styles: s }: { styles: ReturnType<typeof createStyles> }) {
  return (
    <View
      style={s.reminder}
      testID="today-next-up-checking"
      accessible
      accessibilityLabel="正在重新確認下一件事"
      accessibilityState={{ busy: true }}
    >
      <SkeletonPulse style={s.heroSkeleton}>
        <View style={[s.skeletonBar, s.skeletonEyebrow]} />
        <View style={[s.skeletonBar, s.skeletonHeadingBar]} />
        <View style={[s.skeletonBar, s.skeletonFact, { width: '82%' }]} />
        <View style={[s.skeletonBar, s.skeletonFact, { width: '58%' }]} />
        <View style={[s.skeletonBar, s.skeletonButton]} />
      </SkeletonPulse>
    </View>
  );
}

/** Section header plus rows, matching TodayClassList / TodoList. */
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
          <View style={s.sectionHeader}>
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
    <View style={s.list}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={[s.row, index > 0 && s.rowBorder]}>
          <View style={s.timeColumn}>
            <View style={[s.skeletonBar, s.skeletonTime]} />
          </View>
          <View style={s.rowBody}>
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
  bordered = false,
}: {
  label: string;
  expanded: boolean;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  bordered?: boolean;
}) {
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onPress}
      pressScale={1}
      style={({ pressed }) => [
        bordered ? s.more : s.textButton,
        s.expandButton,
        pressed && s.linkPressed,
      ]}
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
  const visible = expanded ? classes : classes.slice(0, 4);
  const nextStart = classes.find((item) => item.startAt > now.getTime())?.startAt;
  return (
    <View style={s.section}>
      <View style={s.sectionHeader}>
        <Text accessibilityRole="header" style={s.sectionTitle}>
          接下來
        </Text>
        <LinkButton label="看課表" onPress={onOpenTimetable} styles={s} />
      </View>
      {status === 'loading' ? (
        <View accessible accessibilityLabel="正在讀取今天課表" accessibilityState={{ busy: true }}>
          <SkeletonPulse>
            <SkeletonRows count={2} styles={s} />
          </SkeletonPulse>
        </View>
      ) : status === 'error' ? (
        <>
          <Text accessibilityRole="alert" style={s.empty}>
            {TODAY_COPY.timetableUnavailable}
          </Text>
          <LinkButton label={TODAY_COPY.retry} onPress={onRetry} styles={s} />
        </>
      ) : status === 'empty' ? (
        <>
          <Text style={s.rowTitle}>{TODAY_COPY.noTimetable}</Text>
          <Text style={s.rowMeta}>{TODAY_TIMETABLE_SETUP_DETAIL}</Text>
          <LinkButton label={TODAY_COPY.importTimetable} onPress={onImport} styles={s} />
        </>
      ) : visible.length === 0 && !unplacedCount ? (
        <Text style={s.empty}>今天沒有排課。</Text>
      ) : null}
      {status === 'ready' && unplacedCount > 0 && (
        <Text style={s.empty}>部分課程還沒有上課時間，可到完整課表核對。</Text>
      )}
      {status === 'ready' && <NextTimetableDayPreview day={nextDay} scope={timetableScope} />}
      {status === 'ready' && visible.length > 0 && (
        <View style={s.list}>
          {visible.map((item, index) => {
            const time = todayClassTimeLabels(item, now);
            const ended = item.endAt <= now.getTime();
            const ongoing = !ended && item.startAt <= now.getTime();
            const label = ongoing
              ? '上課中'
              : ended
                ? '已結束'
                : item.startAt === nextStart
                  ? TODAY_COPY.nextClass
                  : '';
            return (
              <View key={todayClassRowKey(item)} style={[s.classActions, index > 0 && s.rowBorder]}>
                <ActionPressable
                  accessibilityRole="button"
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
                  pressScale={1}
                  style={({ pressed }) => [
                    s.row,
                    s.pressableRow,
                    s.courseAction,
                    pressed && s.rowPressed,
                  ]}
                >
                  <View style={s.timeColumn}>
                    <Text style={[s.time, ended && s.endedTitle]}>{time.start}</Text>
                    <Text style={s.rowMeta}>{time.end}</Text>
                  </View>
                  <View
                    style={[
                      s.timeRail,
                      ongoing ? s.timeRailOngoing : ended ? s.timeRailEnded : undefined,
                    ]}
                    accessibilityElementsHidden
                  />
                  <View style={s.rowBody}>
                    {!!label && <Text style={[s.classStatus, ongoing && s.ongoing]}>{label}</Text>}
                    <Text style={[s.rowTitle, ended && s.endedTitle]}>{item.title}</Text>
                    <Text style={s.rowMeta}>{item.location || '教室未填'}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={s.rowMeta.color} />
                </ActionPressable>
                {!ended && <ClassroomMapButton location={item.location} scope={timetableScope} />}
              </View>
            );
          })}
          {classes.length > 4 && (
            <ExpandButton
              label={expanded ? '收合課程' : `再看 ${classes.length - visible.length} 堂課`}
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
  unsigned,
  error,
  lmsUnconnected,
  now,
  styles: s,
  onOpen,
  onToggleExpanded,
  onRetry,
  onOpenCalendar,
}: {
  todos: TodoRow[];
  expanded: boolean;
  unsigned: boolean;
  error: boolean;
  lmsUnconnected: boolean;
  now: Date;
  styles: ReturnType<typeof createStyles>;
  onOpen: (todo: TodoRow, scrollToSubmit?: boolean) => void;
  onOpenCalendar: () => void;
  onToggleExpanded: () => void;
  onRetry: () => void;
}) {
  const visible = expanded ? todos : todos.slice(0, 3);
  const extra = Math.max(0, todos.length - 3);
  const reducedMotion = useReducedMotion();
  const animateNext = useAnimateNextLayout();
  // A to-do that a verified reload no longer lists fades out, then its row collapses.
  // Errors, sign-out and collapsing the list never count as finishing work.
  const listing = !unsigned && !error;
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
    <View style={s.section}>
      <View style={s.sectionHeader}>
        <Text accessibilityRole="header" style={s.sectionTitle}>
          待處理
        </Text>
        {!unsigned && <LinkButton label="查看行事曆" onPress={onOpenCalendar} styles={s} />}
      </View>
      {unsigned ? (
        <Text style={s.empty}>{TODAY_COPY.unsigned}</Text>
      ) : error ? (
        <>
          <Text accessibilityRole="alert" style={s.empty}>
            無法讀取校務課程。請確認登入狀態與網路連線後重試。
          </Text>
          <LinkButton label={TODAY_COPY.retry} onPress={onRetry} styles={s} />
        </>
      ) : lmsUnconnected && todos.length === 0 && !leaving.length ? (
        <Text style={s.empty}>{TODAY_COPY.lmsUnconnected}</Text>
      ) : rows.length === 0 ? (
        <Text style={s.empty}>已載入的課程目前沒有待處理的作業或測驗。</Text>
      ) : (
        <View style={s.list}>
          {rows.map(({ row: item, leaving: finishing }, index) => {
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
                  style={[s.todoRow, index > 0 && s.rowBorder]}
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
              <View key={item.id} style={[s.todoRow, index > 0 && s.rowBorder]}>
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
              bordered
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
      paddingHorizontal: 20,
      paddingTop: 16,
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      gap: 18,
      // The tab bar sits below the screen now; only modest breathing room is needed.
      paddingBottom: theme.space.xl,
    },
    dayHeader: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      gap: 12,
      paddingBottom: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    dayTitleBlock: {
      flexShrink: 1,
      gap: 2,
    },
    studentCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    studentCardPressed: { backgroundColor: theme.colors.surfaceInteractive },
    studentCardLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.text,
    },
    date: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
    },
    heading: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 32,
      lineHeight: 40,
      fontWeight: '700',
      letterSpacing: 0,
    },
    updated: {
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 18,
      fontVariant: ['tabular-nums'],
      marginTop: 2,
    },
    updatedPlaceholder: { height: 18, marginTop: 2 },
    section: { gap: 6 },
    shortcutGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 8 },
    shortcut: {
      flexBasis: '46%',
      flexGrow: 1,
      minHeight: 52,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    shortcutPressed: { backgroundColor: theme.colors.surfaceInteractive },
    event: { borderRadius: 20, backgroundColor: theme.colors.surface, padding: 16, gap: 8 },
    added: {
      color: theme.colors.accent,
      fontSize: 13,
      fontWeight: '600',
      backgroundColor: theme.colors.accentSoft,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    reminder: {
      gap: 6,
      paddingVertical: 16,
      paddingHorizontal: 16,
      borderRadius: 20,
      backgroundColor: theme.colors.accent,
    },
    reminderTitle: {
      color: theme.colors.onAccent,
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '600',
    },
    reminderHeading: {
      color: theme.colors.onAccent,
      fontSize: 20,
      lineHeight: 26,
      fontWeight: '700',
    },
    reminderSource: {
      color: theme.colors.onAccent,
      fontSize: 12,
      lineHeight: 18,
      fontVariant: ['tabular-nums'],
    },
    reminderReason: {
      color: theme.colors.onAccent,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    reminderAction: {
      minHeight: 52,
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      marginTop: 6,
      borderRadius: 16,
      backgroundColor: theme.colors.onAccent,
    },
    reminderActionPressed: {
      opacity: 0.82,
    },
    reminderActionText: {
      color: theme.colors.accent,
      fontSize: 16,
      fontWeight: '600',
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    sectionTitle: {
      color: theme.colors.text,
      fontSize: 16,
      lineHeight: 23,
      fontWeight: '700',
      letterSpacing: 0,
    },
    list: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    row: {
      minHeight: 68,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    pressableRow: {
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    classActions: {
      backgroundColor: theme.colors.surface,
      borderRadius: 20,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      columnGap: 8,
    },
    courseAction: { flexGrow: 1, flexShrink: 1, flexBasis: 210 },
    rowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    timeColumn: {
      minWidth: 48,
      flexShrink: 0,
      gap: 2,
    },
    time: {
      color: theme.colors.text,
      fontWeight: '600',
      fontSize: 15,
      lineHeight: 21,
      fontVariant: ['tabular-nums'],
    },
    timeRail: {
      width: 3,
      alignSelf: 'stretch',
      borderRadius: 2,
      backgroundColor: theme.colors.border,
      marginVertical: 2,
    },
    timeRailOngoing: {
      backgroundColor: theme.colors.accent,
    },
    timeRailEnded: {
      backgroundColor: 'transparent',
    },
    classStatus: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '500',
    },
    ongoing: {
      color: theme.colors.accent,
      fontWeight: '600',
    },
    todoRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 10,
    },
    todoBody: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 160,
    },
    todoMarker: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.border,
      marginTop: 2,
    },
    todoMarkerSoon: {
      backgroundColor: theme.colors.accent,
    },
    todoMarkerOverdue: {
      backgroundColor: theme.colors.danger,
    },
    inlineAction: {
      minHeight: 44,
      minWidth: 44,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    inlineActionText: {
      color: theme.colors.accent,
      fontWeight: '600',
      fontSize: 13,
      lineHeight: 19,
    },
    rowBody: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 16,
      lineHeight: 23,
      fontWeight: '600',
    },
    rowMeta: {
      color: theme.colors.muted,
      fontSize: 13,
      lineHeight: 19,
      fontVariant: ['tabular-nums'],
    },
    dueSoon: { color: theme.colors.accent, fontWeight: '600' },
    overdue: { color: theme.colors.danger, fontWeight: '600' },
    endedTitle: { color: theme.colors.muted },
    more: {
      minHeight: 44,
      justifyContent: 'center',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    empty: {
      color: theme.colors.muted,
      fontSize: 14,
      lineHeight: 22,
      paddingVertical: 10,
    },
    textButton: {
      minHeight: 44,
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },
    link: {
      color: theme.colors.accent,
      fontWeight: '600',
      fontSize: 13,
      lineHeight: 19,
    },
    linkPressed: { opacity: 0.6 },
    expandButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 4,
    },
    // Skeleton: the same section header, list rules and row heights as the final layout.
    skeletonStack: { gap: 26 },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
    skeletonSectionTitle: { width: 88, height: 16, marginVertical: 3.5 },
    skeletonLink: { width: 64, height: 12, marginVertical: 16 },
    skeletonTime: { width: 40, height: 14, marginVertical: 3.5 },
    skeletonRowTitle: { height: 16, marginVertical: 3.5 },
    skeletonRowMeta: { width: '36%', height: 12, marginVertical: 3.5 },
    heroSkeleton: { gap: 6 },
    skeletonEyebrow: { width: 112, height: 12, marginVertical: 3 },
    skeletonHeadingBar: { width: '66%', height: 20, marginVertical: 3 },
    skeletonFact: { height: 14, marginVertical: 3 },
    skeletonButton: { width: 112, height: 44, marginTop: 6, borderRadius: 8 },
    loadingBody: { gap: 26 },
    skeletonWorkspace: { gap: 12 },
    skeletonGreeting: { width: '62%', height: 20, marginVertical: 3 },
    skeletonComposer: {
      height: 52,
      borderRadius: theme.radius.lg,
      backgroundColor: theme.colors.surface2,
    },
    skeletonChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    skeletonChip: {
      height: 36,
      borderRadius: theme.radius.full,
      backgroundColor: theme.colors.surface2,
    },
    skeletonFootnote: { width: 168, height: 13, marginVertical: 15.5 },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
  });
