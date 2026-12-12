import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { CampusTimetable } from './tronclass/CampusTimetable';
import { STUDENT_ACADEMIC_SECTIONS } from '@campus/shared/src/academicSections';
import { AICard, AIScreen } from '../ui/aiFirst';
import { useAuth } from '../state/auth';
import { loadStudentHome } from '../data/studentHome';
import type { InboxTask } from '../data/types';
import { safeNavigate } from '../utils/safeNavigate';
import { navigateFromInboxTask } from '../services/inboxActions';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn, SkeletonPulse, useAnimateNextLayout, useStagger } from '../ui/motion';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { SchoolLearningLinks } from '../components/SchoolLearningLinks';
import { StudyTimetable } from '../components/StudyTimetable';
import { SectionSwitcher } from '../components/SectionSwitcher';
import {
  buildLearningWorkspace,
  describeLearningTask,
  filterLearningTasks,
  type LearningTaskFilter,
} from '../features/learningWorkspace';

type SectionId = (typeof STUDENT_ACADEMIC_SECTIONS)[number]['id'];
type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** The other 課務 pages. This screen is 課程與作業, so it is not linked to itself. */
const SECTION_LINKS: ReadonlyArray<{
  id: Exclude<SectionId, 'coursework'>;
  icon: IconName;
  hint: string;
}> = [
  { id: 'timetable', icon: 'calendar-outline', hint: '一週、單日、匯入與空堂' },
  { id: 'grades', icon: 'ribbon-outline', hint: '學期成績與課程回饋' },
  { id: 'credits', icon: 'school-outline', hint: '依修課資料檢查畢業條件' },
  { id: 'calendar', icon: 'calendar-number-outline', hint: '學校行事曆與自己的安排' },
];

const TYPE_FILTERS: ReadonlyArray<[LearningTaskFilter, string]> = [
  ['all', '全部'],
  ['week', '7 天內'],
  ['assignment', '作業'],
  ['quiz', '測驗'],
  ['live', '點名'],
];

const PAGE_SIZE = 20;
const STUDY_TABS = ['課表', '課程', '作業'] as const;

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

function toneColor(tone: RowTone | undefined): string {
  if (tone === 'ai') return theme.colors.accent;
  if (tone === 'success') return theme.colors.success;
  if (tone === 'warning') return theme.colors.warning;
  if (tone === 'danger') return theme.colors.danger;
  return theme.colors.textSecondary;
}

function formatClock(date: Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** Full-width list row: the background changes while pressed; rows never scale. */
function LearnRow(props: {
  title: string;
  metadata?: string;
  status?: string;
  tone?: RowTone;
  first?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  const { styles: s } = props;
  return (
    // The hairline sits on a square wrapper so the pressed tint can round without bending it.
    <View style={!props.first && s.rowBorder}>
      <ActionPressable
        accessibilityRole="button"
        onPress={props.onPress}
        pressScale={1}
        style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      >
        <View style={s.rowCopy}>
          {props.status ? (
            <Text style={[s.rowStatus, { color: toneColor(props.tone) }]}>{props.status}</Text>
          ) : null}
          <Text style={s.rowTitle}>{props.title}</Text>
          {props.metadata ? <Text style={s.rowMeta}>{props.metadata}</Text> : null}
        </View>
        <Ionicons
          name="chevron-forward"
          size={16}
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

/** 課務 title with the summary line; the line keeps its height while nothing is known yet. */
function LearnHeader({
  summary,
  modeSwitch,
  styles: s,
}: {
  summary?: React.ReactNode;
  modeSwitch?: React.ReactNode;
  styles: Styles;
}) {
  return (
    <View style={s.header}>
      {modeSwitch ? <View style={s.modeSwitch}>{modeSwitch}</View> : null}
      <Text accessibilityRole="header" style={s.title}>
        課務
      </Text>
      {summary ?? (
        <View
          style={s.summaryPlaceholder}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
    </View>
  );
}

/** Links to the sibling 課務 pages. They navigate, so they are buttons, not tabs. */
function SectionLinks({
  onOpen,
  styles: s,
}: {
  onOpen?: (screen: string) => void;
  styles: Styles;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={s.links}
      contentContainerStyle={s.linksContent}
      accessibilityLabel="其他課務頁面"
    >
      {SECTION_LINKS.map((link) => {
        const section = STUDENT_ACADEMIC_SECTIONS.find((item) => item.id === link.id)!;
        return onOpen ? (
          <ActionPressable
            key={link.id}
            accessibilityRole="button"
            accessibilityLabel={section.label}
            accessibilityHint={link.hint}
            onPress={() => onOpen(section.mobileScreen)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => [s.linkPill, pressed && s.pillPressed]}
          >
            <Ionicons name={link.icon} size={16} color={theme.colors.accent} />
            <Text style={s.linkLabel}>{section.label}</Text>
          </ActionPressable>
        ) : (
          <View key={link.id} style={[s.linkPill, s.linkPillSkeleton]}>
            <View style={[s.skeletonBar, { width: 16, height: 16 }]} />
            <View style={[s.skeletonBar, { width: section.label.length * 14, height: 12 }]} />
          </View>
        );
      })}
    </ScrollView>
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
          <View style={s.sectionHeading}>
            <View style={[s.skeletonBar, { width: 72, height: 18, marginVertical: 4 }]} />
            <View style={[s.skeletonBar, { width: 32, height: 12, marginVertical: 3.5 }]} />
          </View>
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

/**
 * 課務 while the account role is still being confirmed: the student layout's header,
 * page links, timetable card and coursework list as placeholders, so nothing jumps
 * when the real screen replaces it.
 */
export function LearnLoadingScreen() {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  return (
    <AIScreen bottomPadding={bottomPadding} scrollEnabled={false} testID="learn-loading">
      <LearnHeader styles={s} />
      <View accessible accessibilityLabel="正在確認帳號身分" accessibilityState={{ busy: true }}>
        <SkeletonPulse>
          <SectionLinks styles={s} />
        </SkeletonPulse>
        {/* The timetable card's own frame and loading lines (LearningNextClassCard). */}
        <AICard title="今天的課表" badge="個人課表" badgeTone="muted">
          <SkeletonPulse style={s.cardSkeleton}>
            <View style={[s.skeletonBar, { width: '58%', height: 18, marginVertical: 4 }]} />
            <View style={[s.skeletonBar, { width: '44%', height: 13, marginVertical: 3.5 }]} />
            <View style={[s.skeletonBar, { width: '72%', height: 12, marginVertical: 3 }]} />
          </SkeletonPulse>
        </AICard>
        <CourseworkSkeleton styles={s} />
      </View>
    </AIScreen>
  );
}

export default function LearnAiFirstScreen({
  modeSwitch,
  courseScope = 'all',
}: {
  /** 學習分頁為同時修課的授課者放置「授課／修課」切換。 */
  modeSwitch?: React.ReactNode;
  /** enrolled：只列出以修課身分加入的課程，授課課程留在「授課」。 */
  courseScope?: 'all' | 'enrolled';
} = {}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const navigation = useNavigation();
  const auth = useAuth();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const { fontScale } = useWindowDimensions();
  const uid = auth.user?.uid;
  const schoolId = auth.profile?.uid === uid ? auth.profile?.schoolId : undefined;
  const workspaceEnabled = isTronClassDataFetchEnabled('student-workspace');
  const hasWorkspace = isProvidenceSchoolId(schoolId) && workspaceEnabled;
  const scope = JSON.stringify([uid, schoolId, auth.profile?.role, courseScope]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const [tab, setTab] = useState<(typeof STUDY_TABS)[number]>('課表');
  const [filter, setFilter] = useState<LearningTaskFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [coursePickerOpen, setCoursePickerOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [pulling, setPulling] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    setTab('課表');
    setFilter('all');
    setQuery('');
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

  return (
    <AIScreen
      testID="learn-home"
      bottomPadding={bottomPadding}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => void load({ pulled: true })}
          tintColor={theme.colors.accent}
        />
      }
    >
      <LearnHeader
        styles={s}
        modeSwitch={modeSwitch}
        summary={
          workspace ? (
            // The numbers themselves are the summary; a zero overdue count is left out.
            <Text style={s.summary}>
              {workspace.courses.length + ' 門課程 · ' + workspace.upcomingCount + ' 項 7 天內到期'}
              {workspace.overdueCount > 0 ? (
                <Text style={s.summaryAlert}>
                  {' · ' + workspace.overdueCount + ' 項逾期可補交'}
                </Text>
              ) : null}
            </Text>
          ) : undefined
        }
      />
      <SectionLinks styles={s} onOpen={(screen) => safeNavigate(navigation, screen)} />

      {hasWorkspace && <CampusTimetable schoolId={schoolId} view="coursework" />}

      <LearningNextClassCard
        onOpenTimetable={() => safeNavigate(navigation, 'PersonalTimetable')}
        onImportTimetable={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
      />

      {firstLoad ? (
        <CourseworkSkeleton styles={s} label="正在讀取課程與待辦" />
      ) : visible.status === 'error' || !visible.data || !workspace ? (
        <View accessibilityRole="alert" style={s.errorBlock}>
          <Text style={s.errorText}>無法讀取課程與待辦，請確認登入狀態與網路後重試。</Text>
          <ActionPressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={({ pressed }) => [s.primaryAction, pressed && s.primaryActionPressed]}
          >
            <Text style={s.primaryActionText}>重新讀取</Text>
          </ActionPressable>
        </View>
      ) : (
        <>
          <SectionLinks styles={s} onOpen={(screen) => safeNavigate(navigation, screen)} />
          {hasWorkspace && <CampusTimetable schoolId={schoolId} view="coursework" />}
          {firstLoad ? (
            <CourseworkSkeleton styles={s} label="正在讀取課程與待辦" />
          ) : visible.status === 'error' || !visible.data || !workspace ? (
            <View accessibilityRole="alert" style={s.errorBlock}>
              <Text style={s.errorText}>無法讀取課程與待辦，請確認登入狀態與網路後重試。</Text>
              <ActionPressable
                accessibilityRole="button"
                onPress={() => void load()}
                style={({ pressed }) => [s.primaryAction, pressed && s.primaryActionPressed]}
              >
                <Text style={s.primaryActionText}>重新讀取</Text>
              </ActionPressable>
            </View>
          ) : (
            <>
              {visible.refreshFailed && visible.loadedAt ? (
                <View accessibilityRole="alert" style={s.staleNotice}>
                  <Text style={s.staleText}>
                    {'暫時無法更新，以下是 ' + formatClock(visible.loadedAt) + ' 讀取的課務。'}
                  </Text>
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel="重新讀取課務"
                    accessibilityState={
                      visible.reloading ? { disabled: true, busy: true } : undefined
                    }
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
              ) : null}
              {tab === '作業' ? (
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
                            accessibilityLabel={
                              course.groupId ? '只看：' + course.name : '所有課程'
                            }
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
                      <Text style={s.sectionCount}>{filteredTasks.length + ' 項'}</Text>
                    </View>
                    {filteredTasks.length ? (
                      <View style={s.list}>
                        {filteredTasks.slice(0, visibleCount).map((task, index) => {
                          const status = describeLearningTask(task, clock);
                          return (
                            <LearnRow
                              key={task.id + ':' + task.groupId}
                              first={index === 0}
                              title={task.title}
                              metadata={
                                task.groupName + (task.subtitle ? ' · ' + task.subtitle : '')
                              }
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
                          {filtering
                            ? '目前沒有符合條件的課務，請調整搜尋或篩選。'
                            : '已載入的課程目前沒有待處理的事項。'}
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
                        onPress={() => {
                          animateNext();
                          setVisibleCount((count) => count + PAGE_SIZE);
                        }}
                        pressScale={1}
                        style={({ pressed }) => [s.textAction, pressed && s.textActionPressed]}
                      >
                        <Text style={s.textActionLabel}>
                          {'顯示更多（尚有 ' + (filteredTasks.length - visibleCount) + ' 項）'}
                        </Text>
                      </ActionPressable>
                    ) : null}
                  </View>
                </FadeIn>
              ) : (
                <FadeIn {...stagger(1)} style={s.section}>
                  <Text accessibilityRole="header" style={s.sectionTitle}>
                    我的課程
                  </Text>
                  {visible.data.courses.length ? (
                    <View style={s.list}>
                      {visible.data.courses.map((course, index) => {
                        const counts = [
                          course.assignmentCount > 0
                            ? String(course.assignmentCount) + ' 份作業'
                            : null,
                          course.quizCount > 0 ? String(course.quizCount) + ' 項測驗' : null,
                          course.unreadCount > 0 ? String(course.unreadCount) + ' 則未讀' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        // One primary action (open the course) and one secondary (its grades).
                        // Course posts live inside the course page.
                        return (
                          <View
                            key={course.groupId}
                            style={[
                              s.courseRow,
                              index > 0 && s.rowBorder,
                              fontScale >= 1.3 && s.courseRowStacked,
                            ]}
                          >
                            <ActionPressable
                              accessibilityRole="button"
                              accessibilityLabel={[course.name, counts, '開啟課程']
                                .filter(Boolean)
                                .join('，')}
                              onPress={() =>
                                safeNavigate(navigation, 'CourseHub', {
                                  groupId: course.groupId,
                                  groupName: course.name,
                                })
                              }
                              pressScale={1}
                              style={({ pressed }) => [s.courseEntry, pressed && s.rowPressed]}
                            >
                              <View style={s.rowCopy}>
                                <Text style={s.rowTitle}>{course.name}</Text>
                                {counts ? <Text style={s.rowMeta}>{counts}</Text> : null}
                              </View>
                            </ActionPressable>
                            <ActionPressable
                              accessibilityRole="button"
                              accessibilityLabel={course.name + '，課程成績'}
                              onPress={() =>
                                safeNavigate(navigation, 'CourseGradebook', {
                                  groupId: course.groupId,
                                  groupName: course.name,
                                  sourceSystem: 'workspace',
                                })
                              }
                              hitSlop={{ top: 4, bottom: 4 }}
                              style={({ pressed }) => [s.secondaryAction, pressed && s.pillPressed]}
                            >
                              <Text style={s.secondaryActionText}>課程成績</Text>
                            </ActionPressable>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={s.empty}>
                      {courseScope === 'enrolled'
                        ? '目前沒有以修課身分加入的課程。授課課程請切換到「授課」查看。'
                        : '尚未加入課程。若已選課，請向授課教師確認成員名單。'}
                    </Text>
                  )}
                </FadeIn>
              )}
            </>
          )}
        </>
      )}

      <View style={s.section}>
        <Text accessibilityRole="header" style={s.sectionTitle}>
          其他入口
        </Text>
        <View style={s.list}>
          {workspaceEnabled && (
            <LearnRow
              first
              title="靜宜玩課雲課程與作業"
              onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
              styles={s}
            />
          )}
          <LearnRow
            first={!workspaceEnabled}
            title="匯入我的資料"
            onPress={() => safeNavigate(navigation, 'PersonalImport')}
            styles={s}
          />
          <LearnRow
            title="專注計時"
            onPress={() => safeNavigate(navigation, 'PomodoroSession', {
              owner: uid, schoolId, courseName: selectedCourseName,
            })}
            styles={s}
          />
          <LearnRow
            title="課程申訴"
            onPress={() => safeNavigate(navigation, 'CourseAppeals')}
            styles={s}
          />
          <LearnRow
            title="課綱查詢"
            onPress={() => safeNavigate(navigation, 'CourseCatalog')}
            styles={s}
          />
        </View>
        {schoolId && !(isTronClassDataFetchEnabled('student-workspace') && isProvidenceSchoolId(schoolId)) ? (
          <View style={s.platform}>
            <Text style={s.platformTitle}>本校教學平台</Text>
            <SchoolLearningLinks key={scope} schoolId={schoolId} />
          </View>
        ) : null}
      </View>
    </AIScreen>
  );
}

const createStyles = () => {
  const pad = theme.layout.screenHorizontalPadding;
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    switcher: { marginHorizontal: 20, marginVertical: 16 },
    header: { paddingHorizontal: pad, paddingTop: 18, paddingBottom: 4, gap: 2 },
    modeSwitch: { marginBottom: 16 },
    title: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 32,
      lineHeight: 40,
      fontWeight: '700',
      letterSpacing: 0,
    },
    summary: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    summaryPlaceholder: { height: 20 },
    summaryAlert: { color: theme.colors.danger, fontWeight: '700' },
    links: { flexGrow: 0, marginTop: 12, marginBottom: 16 },
    linksContent: { paddingHorizontal: pad, gap: 8 },
    linkPill: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 14,
      borderRadius: theme.radius.full,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    linkPillSkeleton: { borderColor: 'transparent', backgroundColor: theme.colors.surface2 },
    linkLabel: { color: theme.colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
    cardSkeleton: { gap: 10 },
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
    sectionTitle: {
      color: theme.colors.text,
      fontSize: 19,
      lineHeight: 26,
      fontWeight: '700',
    },
    sectionHeading: {
      flexDirection: 'row',
      alignItems: 'baseline',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: 8,
    },
    sectionCount: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontVariant: ['tabular-nums'],
    },
    list: {
      borderTopWidth: hairline,
      borderTopColor: theme.colors.border,
      borderBottomWidth: hairline,
      borderBottomColor: theme.colors.border,
    },
    row: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      // The pressed tint reaches a little past the text, like the Today rows.
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    rowBorder: { borderTopWidth: hairline, borderTopColor: theme.colors.border },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    rowCopy: { flex: 1, minWidth: 0 },
    rowStatus: { fontSize: 12, lineHeight: 17, fontWeight: '700', marginBottom: 2 },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '700',
    },
    rowMeta: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 2,
    },
    empty: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 22,
      paddingVertical: 14,
    },
    emptyBlock: { gap: 0 },
    textAction: {
      minHeight: 44,
      alignSelf: 'flex-start',
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    textActionPressed: { opacity: 0.6 },
    textActionLabel: {
      color: theme.colors.accent,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '700',
    },
    textActionBusy: { color: theme.colors.textSecondary },
    courseRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
    },
    courseRowStacked: { flexWrap: 'wrap' },
    courseEntry: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 180,
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      marginLeft: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    secondaryAction: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      borderRadius: theme.radius.full,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    secondaryActionText: {
      color: theme.colors.text,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
    },
    errorBlock: {
      marginHorizontal: pad,
      marginTop: 20,
      paddingLeft: 12,
      paddingVertical: 4,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.danger,
      gap: 8,
    },
    errorText: { color: theme.colors.text, fontSize: 14, lineHeight: 22 },
    staleNotice: {
      marginHorizontal: pad,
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
      color: theme.colors.text,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    primaryAction: {
      alignSelf: 'flex-start',
      minHeight: 44,
      paddingHorizontal: 18,
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
      backgroundColor: theme.colors.accent,
    },
    primaryActionPressed: { backgroundColor: theme.colors.accentHover },
    primaryActionText: {
      color: theme.colors.onAccent,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '700',
    },
    platform: { marginTop: 20, gap: 4 },
    platformTitle: {
      color: theme.colors.text,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '700',
    },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
  });
};
