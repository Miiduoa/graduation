import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { courseMatchKey, courseScheduleLine } from '@campus/shared/src/courseScheduleMatch';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { CampusTimetable } from './tronclass/CampusTimetable';
import { AIScreen } from '../ui/aiFirst';
import { useAuth } from '../state/auth';
import { useOptionalSchedule, type ScheduleEvent } from '../state/schedule';
import { loadStudentHome } from '../data/studentHome';
import type { CourseSpace, InboxTask } from '../data/types';
import { safeNavigate } from '../utils/safeNavigate';
import { navigateFromInboxTask } from '../services/inboxActions';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn, SkeletonPulse, useAnimateNextLayout, useStagger } from '../ui/motion';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { SchoolLearningLinks } from '../components/SchoolLearningLinks';
import { LearnWeekSchedule } from '../components/LearnWeekSchedule';
import { timetableCoursesFromSchedule } from '../features/courseTimetable';
import {
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  type StatusPillTone,
  kitSize,
  kitType,
} from '../ui/kit';
import {
  buildLearningWorkspace,
  describeLearningTask,
  filterLearningTasks,
  type LearningTaskFilter,
} from '../features/learningWorkspace';

export type LearnSegment = 'timetable' | 'courses' | 'work';

/** Figma M05／M66／M08: 課程、待辦、課表, in that order. */
const SEGMENTS: ReadonlyArray<{ id: LearnSegment; label: string }> = [
  { id: 'courses', label: '課程' },
  { id: 'work', label: '待辦' },
  { id: 'timetable', label: '課表' },
];

/** The last segment opened in 課務 during this app session; returning to the tab keeps it. */
let rememberedSegment: LearnSegment = 'courses';

const TYPE_FILTERS: ReadonlyArray<[LearningTaskFilter, string]> = [
  ['all', '全部'],
  ['week', '7 天內'],
  ['assignment', '作業'],
  ['quiz', '測驗'],
  ['live', '點名'],
];

const PAGE_SIZE = 20;
/** Course search appears only once the list is long enough to need it. */
const COURSE_SEARCH_THRESHOLD = 6;

type LearningData = Awaited<ReturnType<typeof loadStudentHome>>;

type LoadState = {
  scope: string;
  data: LearningData | null;
  status: 'loading' | 'ready' | 'error';
  /** The last reload failed; what is shown was read at `loadedAt`. */
  refreshFailed: boolean;
  /** A reload of the data on screen is running. */
  reloading: boolean;
  loadedAt: Date | null;
};

/** 與 canManageCourse 相同：這些課程成員角色屬於授課，不算修課。 */
function isTeachingCourseRole(role: string | undefined): boolean {
  return role === 'owner' || role === 'instructor' || role === 'moderator';
}

type RowTone = 'ai' | 'success' | 'warning' | 'danger' | 'muted';
type Styles = ReturnType<typeof createStyles>;

function pillTone(tone: RowTone | undefined): StatusPillTone {
  if (tone === 'ai') return 'brand';
  if (tone === 'success' || tone === 'warning' || tone === 'danger') return tone;
  return 'neutral';
}

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function taskIcon(kind: InboxTask['kind']): IconName {
  if (kind === 'quiz') return 'help-circle-outline';
  if (kind === 'live') return 'radio-outline';
  if (kind === 'group') return 'people-outline';
  return 'document-text-outline';
}

function formatClock(date: Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** At most one pill per course: 作業待繳 first, else 新教材, else none. */
export function courseStatusLabel(
  course: Pick<CourseSpace, 'groupId' | 'unreadCount'>,
  tasks: readonly Pick<InboxTask, 'groupId' | 'kind'>[],
): '作業待繳' | '新教材' | null {
  if (tasks.some((task) => task.groupId === course.groupId && task.kind === 'assignment')) return '作業待繳';
  if (course.unreadCount > 0) return '新教材';
  return null;
}

/** Figma list row: icon, title over one meta line, status badge, chevron. Rows never scale. */
function LearnRow(props: {
  title: string;
  metadata?: string;
  status?: string;
  tone?: RowTone;
  icon: IconName;
  first?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  const { styles: s } = props;
  return (
    <View style={!props.first && s.rowBorder}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={[props.title, props.metadata, props.status].filter(Boolean).join('，')}
        onPress={props.onPress}
        pressScale={1}
        style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      >
        <Ionicons name={props.icon} size={24} color={theme.colors.accent} accessible={false} />
        <View style={s.rowCopy}>
          <Text style={s.rowTitle}>{props.title}</Text>
          {props.metadata ? <Text style={s.rowMeta}>{props.metadata}</Text> : null}
        </View>
        {props.status ? <StatusPill label={props.status} tone={pillTone(props.tone)} icon={null} /> : null}
        <Ionicons
          name="chevron-forward"
          size={20}
          color={theme.colors.muted}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      </ActionPressable>
    </View>
  );
}

/** A filter pill. Selecting a different value plays one selection haptic. */
function FilterPill(props: {
  label: string;
  accessibilityLabel?: string;
  selected: boolean;
  expanded?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  const { styles: s } = props;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={
        props.expanded === undefined
          ? { selected: props.selected }
          : { selected: props.selected, expanded: props.expanded }
      }
      onPress={props.onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        s.pill,
        props.selected && s.pillSelected,
        pressed && !props.selected && s.pillPressed,
      ]}
    >
      <Text style={[s.pillLabel, props.selected && s.pillLabelSelected]} numberOfLines={1}>
        {props.label}
      </Text>
      {props.expanded === undefined ? null : (
        <DisclosureChevron
          expanded={props.expanded}
          color={props.selected ? theme.colors.accent : theme.colors.textSecondary}
          size={14}
        />
      )}
    </ActionPressable>
  );
}

/** 課務 title; for a teacher who also studies, the 授課／修課 switch sits above it. */
function LearnHeader({ modeSwitch, styles: s }: { modeSwitch?: React.ReactNode; styles: Styles }) {
  return (
    <View style={s.header}>
      {modeSwitch ? <View style={s.modeSwitch}>{modeSwitch}</View> : null}
      <PageTitle title="課務" />
    </View>
  );
}

/** One course row (Figma M05): icon, name over the timetable line, then one pill or a chevron. */
function CourseRow({
  name,
  schedule,
  status,
  first,
  onPress,
  styles: s,
}: {
  name: string;
  schedule: string;
  status: string | null;
  first: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <View style={!first && s.rowBorder}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={[name, schedule, status, '開啟課程'].filter(Boolean).join('，')}
        onPress={onPress}
        pressScale={1}
        style={({ pressed }) => [s.courseRow, pressed && s.courseRowPressed]}
      >
        <Ionicons name="book-outline" size={24} color={theme.colors.accent} accessible={false} />
        <View style={s.rowCopy}>
          <Text style={s.rowTitle} numberOfLines={2}>
            {name}
          </Text>
          {schedule ? <Text style={s.courseSchedule}>{schedule}</Text> : null}
        </View>
        {status ? (
          <StatusPill
            label={status}
            tone={status === '作業待繳' ? ('warning' as const) : ('brand' as const)}
            icon={null}
          />
        ) : (
          <Ionicons name="chevron-forward" size={20} color={theme.colors.muted} accessible={false} />
        )}
      </ActionPressable>
    </View>
  );
}

/** Search, filter pills and rows in the same places as the loaded list. */
function CourseworkSkeleton({ styles: s, label }: { styles: Styles; label?: string }) {
  return (
    <View
      // Inside the loading screen the outer status already speaks for the whole page.
      accessible={Boolean(label)}
      accessibilityLabel={label}
      accessibilityState={label ? { busy: true } : undefined}
      testID="learn-skeleton"
    >
      <SkeletonPulse>
        <View style={s.filters}>
          <View style={[s.search, s.searchSkeleton]} />
          <View style={s.pillRow}>
            {[96, 52, 64, 48, 48].map((width, index) => (
              <View key={index} style={[s.pill, s.pillSkeleton, { width }]} />
            ))}
          </View>
        </View>
        <View style={s.section}>
          <View style={s.list}>
            {[0.62, 0.48, 0.7, 0.54].map((width, index) => (
              <View key={index} style={index > 0 && s.rowBorder}>
                <View style={s.row}>
                  <View style={[s.rowCopy, { gap: 6 }]}>
                    <View style={[s.skeletonBar, { width: 56, height: 11 }]} />
                    <View style={[s.skeletonBar, { width: `${width * 100}%`, height: 15 }]} />
                    <View style={[s.skeletonBar, { width: '36%', height: 12 }]} />
                  </View>
                </View>
              </View>
            ))}
          </View>
        </View>
      </SkeletonPulse>
    </View>
  );
}

/** Three course row placeholders inside the same white list as the loaded courses. */
function CourseCardsSkeleton({ styles: s, label }: { styles: Styles; label?: string }) {
  return (
    <View
      accessible={Boolean(label)}
      accessibilityLabel={label}
      accessibilityState={label ? { busy: true } : undefined}
      testID="learn-skeleton"
    >
      <SkeletonPulse style={s.card}>
        {[0.62, 0.48, 0.7].map((width, index) => (
          <View key={index} style={index > 0 && s.rowBorder}>
            <View style={s.courseRow}>
              <View style={[s.skeletonBar, { width: 24, height: 24 }]} />
              <View style={[s.rowCopy, { gap: 6 }]}>
                <View style={[s.skeletonBar, { width: `${width * 100}%`, height: 15 }]} />
                <View style={[s.skeletonBar, { width: '36%', height: 12 }]} />
              </View>
            </View>
          </View>
        ))}
      </SkeletonPulse>
    </View>
  );
}

/**
 * 課務 while the account role is still being confirmed: the title, the segment track and
 * placeholder cards, so nothing jumps when the real screen replaces it.
 */
export function LearnLoadingScreen() {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  return (
    <AIScreen bottomPadding={bottomPadding} scrollEnabled={false} testID="learn-loading">
      <LearnHeader styles={s} />
      <View accessible accessibilityLabel="正在確認帳號身分" accessibilityState={{ busy: true }}>
        <SkeletonPulse>
          <View style={[s.segments, s.segmentSkeleton]} />
        </SkeletonPulse>
        <CourseCardsSkeleton styles={s} />
      </View>
    </AIScreen>
  );
}

export default function LearnAiFirstScreen({
  modeSwitch,
  courseScope = 'all',
  initialSegment,
}: {
  /** 學習分頁為同時修課的授課者放置「授課／修課」切換。 */
  modeSwitch?: React.ReactNode;
  /** enrolled：只列出以修課身分加入的課程，授課課程留在「授課」。 */
  courseScope?: 'all' | 'enrolled';
  /** Opens a specific segment (deep links, tests); otherwise the last one used. */
  initialSegment?: LearnSegment;
} = {}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const navigation = useNavigation();
  const auth = useAuth();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const timetable = useOptionalSchedule();
  const uid = auth.user?.uid;
  const schoolId = auth.profile?.uid === uid ? auth.profile?.schoolId : undefined;
  const scope = JSON.stringify([uid, schoolId, auth.profile?.role, courseScope]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const [segment, setSegment] = useState<LearnSegment>(initialSegment ?? rememberedSegment);
  const [filter, setFilter] = useState<LearningTaskFilter>('all');
  const [query, setQuery] = useState('');
  const [courseQuery, setCourseQuery] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [coursePickerOpen, setCoursePickerOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [pulling, setPulling] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    setFilter('all');
    setQuery('');
    setCourseQuery('');
    setSelectedCourse('');
    setCoursePickerOpen(false);
    setVisibleCount(PAGE_SIZE);
  }, [scope]);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filter, query, selectedCourse]);
  const [state, setState] = useState<LoadState | null>(null);
  // Another account's or school's result is never shown, not even while the new one loads.
  const visible = state?.scope === scope ? state : null;
  const workspace = useMemo(
    () =>
      visible?.data
        ? buildLearningWorkspace(visible.data.courses, visible.data.tasks, clock)
        : null,
    [visible?.data, clock],
  );
  const selectedGroupId = workspace?.courses.some((course) => course.groupId === selectedCourse)
    ? selectedCourse
    : '';
  const filteredTasks = useMemo(
    () =>
      workspace
        ? filterLearningTasks(workspace.tasks, filter, clock, { query, groupId: selectedGroupId })
        : [],
    [workspace, filter, clock, query, selectedGroupId],
  );
  const timetableCourses = useMemo(
    () => timetableCoursesFromSchedule(timetable?.schedule),
    [timetable?.schedule],
  );
  // The first list to arrive enters once; refreshes and returning to the tab never replay it.
  const stagger = useStagger(Boolean(workspace));

  const load = useCallback(
    async (options: { pulled?: boolean } = {}) => {
      const request = ++generation.current;
      // Keep what is already on screen for this account; only a first read shows the skeleton.
      // A failed-refresh notice stays until the new result arrives, so retrying does not
      // make it vanish and reappear.
      setState((previous) =>
        previous?.scope === scope && previous.data
          ? { ...previous, reloading: true }
          : {
              scope,
              data: null,
              status: 'loading',
              refreshFailed: false,
              reloading: false,
              loadedAt: null,
            },
      );
      if (options.pulled) setPulling(true);
      const current = () => generation.current === request && currentScope.current === scope;
      try {
        if (!uid || !schoolId) throw new Error('missing-session');
        const data = await loadStudentHome(uid, schoolId, 'learning');
        const courses =
          courseScope === 'enrolled'
            ? data.courses.filter((course) => !isTeachingCourseRole(course.role))
            : data.courses;
        const courseIds = new Set(courses.map((course) => course.groupId));
        const tasks = data.tasks.filter(
          (task) => task.kind !== 'assistant_queue' && courseIds.has(task.groupId),
        );
        if (current()) {
          setState({
            scope,
            data: { courses, tasks },
            status: 'ready',
            refreshFailed: false,
            reloading: false,
            loadedAt: new Date(),
          });
        }
      } catch {
        if (current()) {
          // A failed reload keeps the earlier result and says so; a failed first read
          // is an error, never an empty list.
          setState((previous) =>
            previous?.scope === scope && previous.data
              ? { ...previous, refreshFailed: true, reloading: false }
              : {
                  scope,
                  data: null,
                  status: 'error',
                  refreshFailed: false,
                  reloading: false,
                  loadedAt: null,
                },
          );
        }
      } finally {
        // The latest read ends the pull spinner, even when it superseded the pulled one.
        if (current()) setPulling(false);
      }
    },
    [uid, schoolId, scope, courseScope],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      setClock(new Date());
      const ticker = setInterval(() => setClock(new Date()), 60_000);
      return () => {
        generation.current += 1;
        setPulling(false);
        clearInterval(ticker);
      };
    }, [load]),
  );

  const openTask = (task: InboxTask) => {
    const courseRole = workspace?.courses.find((course) => course.groupId === task.groupId)?.role;
    const isTeachingRole =
      courseRole === 'owner' || courseRole === 'instructor' || courseRole === 'moderator';
    if (
      navigateFromInboxTask(navigation, task, {
        role: auth.profile?.role,
        isTeachingRole,
      })
    ) {
      return;
    }
    safeNavigate(navigation, 'CourseHub', {
      groupId: task.groupId,
      groupName: task.groupName,
    });
  };

  const openCourse = (course: { groupId: string; name: string }) =>
    safeNavigate(navigation, 'CourseHub', { groupId: course.groupId, groupName: course.name });

  /** A class opens its course when exactly one loaded course has its name; else the timetable. */
  const openClass = (event: ScheduleEvent) => {
    const key = courseMatchKey(event.title);
    const matches = (visible?.data?.courses ?? []).filter((course) => courseMatchKey(course.name) === key);
    if (key && matches.length === 1) {
      openCourse(matches[0]);
      return;
    }
    safeNavigate(navigation, 'PersonalTimetable');
  };

  const chooseSegment = (next: LearnSegment) => {
    if (next === segment) return;
    animateNext();
    rememberedSegment = next;
    setSegment(next);
  };

  // Filters reset the page size in the same update, so the list re-lays out in one animation.
  const chooseType = (next: LearningTaskFilter) => {
    if (next === filter) return;
    haptics.selection();
    animateNext();
    setFilter(next);
    setVisibleCount(PAGE_SIZE);
  };
  const chooseCourse = (groupId: string) => {
    animateNext();
    if (groupId !== selectedGroupId) {
      haptics.selection();
      setSelectedCourse(groupId);
      setVisibleCount(PAGE_SIZE);
    }
    setCoursePickerOpen(false);
  };
  const toggleCoursePicker = () => {
    animateNext();
    setCoursePickerOpen((open) => !open);
  };

  const courses = workspace?.courses ?? [];
  const selectedCourseName = courses.find((course) => course.groupId === selectedGroupId)?.name;
  const filtering = filter !== 'all' || Boolean(query.trim()) || Boolean(selectedGroupId);
  const firstLoad = !visible || visible.status === 'loading';
  const loadedCourses = visible?.data?.courses ?? [];
  const courseSearch = courseQuery.trim() ? courseMatchKey(courseQuery) : '';
  const shownCourses = courseSearch
    ? loadedCourses.filter((course) => courseMatchKey(course.name).includes(courseSearch))
    : loadedCourses;
  const tronClassEnabled = isTronClassDataFetchEnabled('student-workspace');
  // Providence accounts with the verified workspace read coursework from TronClass directly.
  const hasWorkspace = tronClassEnabled && isProvidenceSchoolId(schoolId);

  const staleNotice =
    visible?.refreshFailed && visible.loadedAt ? (
      <View accessibilityRole="alert" style={s.staleNotice}>
        <View style={{ flex: 1 }}>
          <Text style={[s.staleText, { fontWeight: '600' }]}>正在顯示先前讀取的課務</Text>
          <Text style={s.staleText}>
            {'暫時無法更新，以下是 ' + formatClock(visible.loadedAt) + ' 讀取的課務。'}
          </Text>
        </View>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="重新讀取課務"
          accessibilityState={visible.reloading ? { disabled: true, busy: true } : undefined}
          disabled={visible.reloading}
          onPress={() => void load()}
          pressScale={1}
          hitSlop={{ top: 6, bottom: 6 }}
          style={({ pressed }) => [s.textAction, pressed && s.textActionPressed]}
        >
          <Text style={[s.textActionLabel, visible.reloading && s.textActionBusy]}>
            {/* Same width as 重新讀取, so the notice does not reflow while it runs. */}
            {visible.reloading ? '讀取中…' : '重新讀取'}
          </Text>
        </ActionPressable>
      </View>
    ) : null;

  const readError = (
    <View style={s.block}>
      <StatePanel
        kind="error"
        title="無法讀取課程"
        primaryAction={{ label: '重新讀取', onPress: () => void load() }}
      />
    </View>
  );

  const timetablePanel = (
    <View style={s.block}>
      <LearnWeekSchedule
        onOpenClass={openClass}
        onImportTimetable={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
      />
      <EntryGroup>
        <EntryRow
          icon="calendar-number-outline"
          name="行事曆"
          accessibilityHint="開啟個人行事曆，上方可切換校園行事曆與我的課表"
          onPress={() => safeNavigate(navigation, 'PersonalCalendar')}
        />
        <EntryRow
          icon="book-outline"
          name="讀書計畫"
          onPress={() => safeNavigate(navigation, 'StudyPlan')}
        />
        <EntryRow
          icon="download-outline"
          name="匯入課表"
          onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
        />
      </EntryGroup>
    </View>
  );

  const coursesPanel = (
    <View style={s.block}>
      {hasWorkspace ? <CampusTimetable schoolId={schoolId} view="coursework" /> : null}
      {firstLoad ? (
        <CourseCardsSkeleton styles={s} label="正在讀取課程" />
      ) : visible.status === 'error' || !visible.data ? (
        readError
      ) : (
        <FadeIn {...stagger(0)} style={s.courseList}>
          {staleNotice}
          {loadedCourses.length > COURSE_SEARCH_THRESHOLD ? (
            <View style={s.courseSearchBlock}>
              <View style={s.searchInline}>
                <Ionicons name="search-outline" size={18} color={theme.colors.muted} accessible={false} />
                <TextInput
                  accessibilityLabel="搜尋課程"
                  placeholder="搜尋課程"
                  placeholderTextColor={theme.colors.muted}
                  value={courseQuery}
                  onChangeText={setCourseQuery}
                  returnKeyType="search"
                  autoCorrect={false}
                  autoCapitalize="none"
                  maxLength={80}
                  keyboardAppearance={theme.mode}
                  selectionColor={theme.colors.accent}
                  style={s.searchInput}
                />
              </View>
              {courseSearch ? (
                <Text accessibilityLiveRegion="polite" style={s.searchCount}>
                  {'找到 ' + shownCourses.length + ' 門課程'}
                </Text>
              ) : null}
            </View>
          ) : null}
          {loadedCourses.length === 0 ? (
            courseScope === 'enrolled' ? (
              <StatePanel kind="empty" title="目前沒有修習中的課程" />
            ) : (
              <StatePanel
                kind="empty"
                title="尚未加入課程"
                primaryAction={{
                  label: '加入課程',
                  accessibilityHint: '若已選課，請向授課教師確認成員名單',
                  onPress: () => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' }),
                }}
              />
            )
          ) : (
            shownCourses.length ? (
              <View style={s.card}>
                {shownCourses.map((course, index) => (
                  <CourseRow
                    key={course.groupId}
                    first={index === 0}
                    name={course.name}
                    schedule={courseScheduleLine({ name: course.name }, timetableCourses)}
                    status={courseStatusLabel(course, visible.data!.tasks)}
                    onPress={() => openCourse(course)}
                    styles={s}
                  />
                ))}
              </View>
            ) : null
          )}
        </FadeIn>
      )}
      <EntryGroup>
        <EntryRow
          icon="ribbon-outline"
          name="成績與學分"
          accessibilityHint="學期成績、課程回饋與畢業學分"
          onPress={() => safeNavigate(navigation, 'Grades')}
        />
      </EntryGroup>
      <EntryGroup>
        <EntryRow
          icon="add-circle-outline"
          name="加入課程"
          onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })}
        />
        <EntryRow icon="bookmark-outline" name="收藏" onPress={() => safeNavigate(navigation, 'Saved')} />
        {tronClassEnabled ? (
          <EntryRow
            icon="school-outline"
            name="靜宜玩課雲課程"
            onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
          />
        ) : null}
        <EntryRow
          icon="search-outline"
          name="課綱查詢"
          onPress={() => safeNavigate(navigation, 'CourseCatalog')}
        />
        <EntryRow
          icon="chatbox-ellipses-outline"
          name="課程申訴"
          onPress={() => safeNavigate(navigation, 'CourseAppeals')}
        />
      </EntryGroup>
      {schoolId && !hasWorkspace ? (
        <View style={s.platform}>
          <SectionHeading title="本校教學平台" />
          <SchoolLearningLinks key={scope} schoolId={schoolId} />
        </View>
      ) : null}
    </View>
  );

  const workPanel = firstLoad ? (
    <CourseworkSkeleton styles={s} label="正在讀取課程與待辦" />
  ) : visible.status === 'error' || !visible.data || !workspace ? (
    readError
  ) : (
    <>
      {staleNotice ? <View style={s.padded}>{staleNotice}</View> : null}
      <FadeIn {...stagger(0)}>
        <View style={s.filters}>
          <View style={s.search}>
            <Ionicons
              name="search-outline"
              size={18}
              color={theme.colors.muted}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
            <TextInput
              accessibilityLabel="搜尋課務"
              placeholder="搜尋作業、測驗或課程"
              placeholderTextColor={theme.colors.muted}
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              maxLength={120}
              keyboardAppearance={theme.mode}
              selectionColor={theme.colors.accent}
              style={s.searchInput}
            />
            {query ? (
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="清除搜尋"
                onPress={() => setQuery('')}
                pressScale={1}
                style={({ pressed }) => [s.clear, pressed && s.textActionPressed]}
              >
                <Ionicons name="close-circle" size={18} color={theme.colors.muted} />
              </ActionPressable>
            ) : null}
          </View>
          {/* One row: the course picker first, then the kinds of work. */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.pillRow}
            accessibilityLabel="篩選近期課務"
          >
            {courses.length > 1 ? (
              <FilterPill
                label={selectedCourseName ?? '所有課程'}
                accessibilityLabel={'依課程篩選：' + (selectedCourseName ?? '所有課程')}
                selected={Boolean(selectedGroupId)}
                expanded={coursePickerOpen}
                onPress={toggleCoursePicker}
                styles={s}
              />
            ) : null}
            {courses.length > 1 ? <View style={s.pillDivider} /> : null}
            {TYPE_FILTERS.map(([key, label]) => (
              <FilterPill
                key={key}
                label={label}
                selected={filter === key}
                onPress={() => chooseType(key)}
                styles={s}
              />
            ))}
          </ScrollView>
          {coursePickerOpen && courses.length > 1 ? (
            <View style={s.coursePicker} accessibilityLabel="選擇課程">
              {[{ groupId: '', name: '所有課程' }, ...courses].map((course) => (
                <FilterPill
                  key={course.groupId || 'all-courses'}
                  label={course.name}
                  accessibilityLabel={course.groupId ? '只看：' + course.name : '所有課程'}
                  selected={selectedGroupId === course.groupId}
                  onPress={() => chooseCourse(course.groupId)}
                  styles={s}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View style={s.section}>
          <View style={s.sectionHeading}>
            <Text accessibilityRole="header" style={s.sectionTitle}>
              近期課務
            </Text>
            {/* Counts only while a search or filter narrows the list. */}
            {filtering ? <Text style={s.sectionCount}>{'找到 ' + filteredTasks.length + ' 項'}</Text> : null}
          </View>
          {filteredTasks.length ? (
            <View style={s.list}>
              {filteredTasks.slice(0, visibleCount).map((task, index) => {
                const status = describeLearningTask(task, clock);
                return (
                  <LearnRow
                    key={task.id + ':' + task.groupId}
                    first={index === 0}
                    icon={taskIcon(task.kind)}
                    title={task.title}
                    metadata={task.groupName + (task.subtitle ? ' · ' + task.subtitle : '')}
                    status={status.label}
                    tone={status.tone}
                    onPress={() => openTask(task)}
                    styles={s}
                  />
                );
              })}
            </View>
          ) : (
            <View style={s.emptyBlock}>
              <Text style={s.empty}>
                {filtering ? '目前沒有符合的課務' : '目前沒有待處理的課務'}
              </Text>
              {filtering ? (
                <ActionPressable
                  accessibilityRole="button"
                  onPress={() => {
                    animateNext();
                    setFilter('all');
                    setQuery('');
                    setSelectedCourse('');
                    setVisibleCount(PAGE_SIZE);
                  }}
                  pressScale={1}
                  style={({ pressed }) => [s.textAction, pressed && s.textActionPressed]}
                >
                  <Text style={s.textActionLabel}>清除篩選</Text>
                </ActionPressable>
              ) : null}
            </View>
          )}
          {visibleCount < filteredTasks.length ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={'顯示更多，尚有 ' + (filteredTasks.length - visibleCount) + ' 項'}
              onPress={() => {
                animateNext();
                setVisibleCount((count) => count + PAGE_SIZE);
              }}
              pressScale={1}
              style={({ pressed }) => [s.textAction, pressed && s.textActionPressed]}
            >
              <Text style={s.textActionLabel}>顯示更多</Text>
            </ActionPressable>
          ) : null}
        </View>
        <View style={s.padded}>
          <EntryGroup>
            <EntryRow
              icon="document-text-outline"
              name="作業"
              onPress={() => safeNavigate(navigation, 'Assignments')}
            />
            <EntryRow
              icon="ribbon-outline"
              name="評分與回饋"
              onPress={() => safeNavigate(navigation, 'GradeFeedback')}
            />
            <EntryRow
              icon="timer-outline"
              name="專注計時"
              onPress={() =>
                safeNavigate(navigation, 'PomodoroSession', {
                  owner: uid,
                  schoolId,
                  courseName: selectedCourseName,
                })
              }
            />
          </EntryGroup>
        </View>
      </FadeIn>
    </>
  );

  return (
    <AIScreen
      testID="learn-home"
      bottomPadding={bottomPadding}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => {
            void load({ pulled: true });
            if (segment === 'timetable') void timetable?.refreshSchedule().catch(() => undefined);
          }}
          tintColor={theme.colors.accent}
        />
      }
    >
      <LearnHeader styles={s} modeSwitch={modeSwitch} />
      <View style={s.segments}>
        <SegmentedTabs
          tabs={SEGMENTS}
          selected={segment}
          onSelect={chooseSegment}
          accessibilityLabel="課務分區"
          testID="learn-segments"
        />
      </View>
      {segment === 'timetable' ? timetablePanel : segment === 'courses' ? coursesPanel : workPanel}
    </AIScreen>
  );
}

const createStyles = () => {
  const pad = theme.layout.screenHorizontalPadding;
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    header: { paddingHorizontal: pad, paddingTop: 12, paddingBottom: 4 },
    modeSwitch: { marginBottom: 16 },
    segments: { paddingHorizontal: pad, marginTop: 12, marginBottom: 4 },
    segmentSkeleton: {
      height: kitSize.segmentTrack,
      marginHorizontal: pad,
      paddingHorizontal: 0,
      borderRadius: kitSize.controlRadius,
      backgroundColor: theme.colors.surface2,
    },
    block: { paddingHorizontal: pad, marginTop: 16, gap: 24 },
    courseList: { gap: 12 },
    /** Figma list group: white, rounded, hairline border; rows split by hairlines. */
    card: {
      overflow: 'hidden',
      borderRadius: kitSize.controlRadius,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    courseRow: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 16,
    },
    courseRowPressed: { backgroundColor: theme.colors.surface2 },
    courseSchedule: { ...kitType.small, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'], marginTop: 2 },
    courseSearchBlock: { gap: 8 },
    searchInline: {
      minHeight: kitSize.field,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      borderRadius: kitSize.controlRadius,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    searchCount: { ...kitType.small, color: theme.colors.textSecondary },
    filters: { paddingTop: 16, gap: 10 },
    search: {
      marginHorizontal: pad,
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 14,
      paddingRight: 4,
      borderRadius: theme.radius.md,
      backgroundColor: theme.colors.surfaceInteractive,
    },
    searchSkeleton: { backgroundColor: theme.colors.surface2 },
    searchInput: {
      flex: 1,
      minWidth: 0,
      minHeight: 46,
      paddingVertical: 10,
      color: theme.colors.text,
      fontSize: 16,
    },
    clear: {
      minWidth: 44,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    pillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: pad,
    },
    pill: {
      minHeight: 36,
      maxWidth: 220,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 14,
      borderRadius: theme.radius.full,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    pillSkeleton: { borderColor: 'transparent', backgroundColor: theme.colors.surface2 },
    pillSelected: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
    pillPressed: { backgroundColor: theme.colors.surfaceInteractive },
    pillLabel: {
      flexShrink: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '500',
    },
    pillLabelSelected: { color: theme.colors.accent, fontWeight: '700' },
    pillDivider: { width: hairline, height: 20, backgroundColor: theme.colors.border },
    coursePicker: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: pad,
    },
    section: { paddingHorizontal: pad, marginTop: 28, gap: 6 },
    sectionTitle: { ...kitType.subheading, color: theme.colors.text },
    sectionHeading: {
      flexDirection: 'row',
      alignItems: 'baseline',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: 8,
    },
    sectionCount: {
      ...kitType.small,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    list: {
      overflow: 'hidden',
      borderRadius: kitSize.controlRadius,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    row: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 16,
    },
    rowBorder: { borderTopWidth: hairline, borderTopColor: theme.colors.border },
    rowPressed: { backgroundColor: theme.colors.surface2 },
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: { ...kitType.label, color: theme.colors.text },
    rowMeta: { ...kitType.small, color: theme.colors.textSecondary, marginTop: 2 },
    empty: { ...kitType.label, color: theme.colors.textSecondary, paddingVertical: 14 },
    emptyBlock: { gap: 0 },
    textAction: {
      minHeight: 44,
      alignSelf: 'flex-start',
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    textActionPressed: { opacity: 0.6 },
    textActionLabel: { ...kitType.small, fontWeight: '700', color: theme.colors.accent },
    textActionBusy: { color: theme.colors.textSecondary },
    padded: { paddingHorizontal: pad },
    staleNotice: {
      marginTop: 16,
      paddingLeft: 12,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.warning,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 12,
    },
    staleText: {
      flexShrink: 1,
      ...kitType.small,
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    platform: { gap: 4 },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
  });
};
