/**
 * 作業 (Figma M08): one list of the student's assignments, split into
 * 待完成 / 已繳交 and grouped by real deadline. Rows come from the nuni course
 * reads; nothing is seeded. TronClass keeps its own list behind one entry row.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  ASSIGNMENT_SORTS,
  ASSIGNMENT_STATUS_FILTERS,
  assignmentAccessibilityLabel,
  assignmentFromNuniTask,
  assignmentMeta,
  assignmentPill,
  assignmentTab,
  groupAssignmentsByDue,
  matchesAssignmentQuery,
  matchesAssignmentStatus,
  sortAssignments,
  type AssignmentOverviewItem,
  type AssignmentSort,
  type AssignmentStatusFilter,
  type AssignmentTab,
} from '@campus/shared/src/assignmentsOverview';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { ContextActions } from '../ui/ContextActions';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  TaskCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { workspaceDraftParams } from '../services/workspaceEntry';
import { useNuniCoursework } from './assignments/useNuniCoursework';

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0];
  route?: { params?: { tab?: unknown } };
};

const TABS: ReadonlyArray<{ id: AssignmentTab; label: string }> = [
  { id: 'todo', label: '待完成' },
  { id: 'submitted', label: '已繳交' },
];

function FilterSheet({
  status,
  sort,
  onApply,
  onClose,
}: {
  status: AssignmentStatusFilter;
  sort: AssignmentSort;
  onApply: (status: AssignmentStatusFilter, sort: AssignmentSort) => void;
  onClose: () => void;
}) {
  const [draftStatus, setDraftStatus] = useState(status);
  const [draftSort, setDraftSort] = useState(sort);
  return (
    <View testID="assignments-filter" style={{ gap: 12 }}>
      <SectionHeading title="狀態" />
      <EntryGroup>
        {ASSIGNMENT_STATUS_FILTERS.map(([id, label]) => (
          <EntryRow
            key={id}
            name={label}
            selected={draftStatus === id}
            onPress={() => setDraftStatus(id)}
          />
        ))}
      </EntryGroup>
      <SectionHeading title="排序" />
      <EntryGroup>
        {ASSIGNMENT_SORTS.map(([id, label]) => (
          <EntryRow key={id} name={label} selected={draftSort === id} onPress={() => setDraftSort(id)} />
        ))}
      </EntryGroup>
      <ButtonPair>
        <ActionButton
          variant="ghost"
          label="清除篩選"
          onPress={() => {
            onApply('all', 'due');
            onClose();
          }}
        />
        <ActionButton
          label="套用"
          onPress={() => {
            onApply(draftStatus, draftSort);
            onClose();
          }}
        />
      </ButtonPair>
    </View>
  );
}

export default function AssignmentsScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const { state, reload, accountId } = useNuniCoursework();
  const [tab, setTab] = useState<AssignmentTab>(
    route?.params?.tab === 'submitted' ? 'submitted' : 'todo',
  );
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AssignmentStatusFilter>('all');
  const [sort, setSort] = useState<AssignmentSort>('due');
  const [filterOpen, setFilterOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const tronClassEnabled = isTronClassDataFetchEnabled('student-workspace');

  const items = useMemo<AssignmentOverviewItem[]>(() => {
    if (state.status !== 'ready') return [];
    return state.agenda.tasks
      .map(assignmentFromNuniTask)
      .filter((item): item is AssignmentOverviewItem => item !== null);
  }, [state]);

  const searching = query.trim().length > 0;
  const filtered = status !== 'all';
  const visible = items.filter(
    (item) =>
      (filtered ? matchesAssignmentStatus(item, status, now) : assignmentTab(item) === tab) &&
      matchesAssignmentQuery(item, query),
  );
  const firstTodo = sortAssignments(
    items.filter((item) => assignmentTab(item) === 'todo'),
    'due',
  )[0];

  const open = (item: AssignmentOverviewItem) => {
    safeNavigate(navigation, 'NuniWorkspace', {
      tab: 'courses',
      workspaceId: item.courseId,
      assignmentId: item.id,
      assistantAccountId: accountId,
    });
  };

  const card = (item: AssignmentOverviewItem) => {
    const pill = assignmentPill(item, now);
    return (
      <TaskCard
        key={`${item.source}:${item.courseId}:${item.id}`}
        testID={`assignment-${item.id}`}
        title={item.title}
        status={pill ? <StatusPill label={pill.label} tone={pill.tone} icon={null} /> : undefined}
        meta={assignmentMeta(item, now)}
        accessibilityLabel={assignmentAccessibilityLabel(item, now)}
        onPress={() => open(item)}
      />
    );
  };

  const groups =
    sort === 'course'
      ? Array.from(
          sortAssignments(visible, 'course').reduce((map, item) => {
            const list = map.get(item.courseName) ?? [];
            list.push(item);
            map.set(item.courseName, list);
            return map;
          }, new Map<string, AssignmentOverviewItem[]>()),
        ).map(([label, list]) => ({ key: label, label, items: list }))
      : groupAssignmentsByDue(visible, now).map((group) => ({
          key: group.bucket,
          label: group.label,
          items: group.items,
        }));

  let body: React.ReactNode;
  if (state.status === 'signed-out') {
    body = (
      <StatePanel
        kind="unavailable"
        title="登入後查看作業"
        primaryAction={{
          label: '登入',
          onPress: () => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' }),
        }}
      />
    );
  } else if (state.status === 'loading') {
    body = (
      <View testID="assignments-loading" accessibilityLabel="正在讀取作業" style={{ gap: 12 }}>
        {[0, 1, 2].map((index) => (
          <View
            key={index}
            style={{
              height: 86,
              borderRadius: kitSize.controlRadius,
              backgroundColor: theme.colors.surface2,
            }}
          />
        ))}
      </View>
    );
  } else if (state.status === 'error') {
    body = (
      <StatePanel
        kind="error"
        title="無法讀取作業"
        message={state.message}
        primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
      />
    );
  } else if (state.agenda.studiedCourseCount === 0) {
    body = (
      <StatePanel kind="empty" title="還沒有加入課程">
        <EntryGroup>
          <EntryRow
            icon="add-circle-outline"
            name="加入課程"
            onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })}
          />
        </EntryGroup>
      </StatePanel>
    );
  } else {
    const partial = state.agenda.failedCourseIds.length > 0;
    body = (
      <View style={{ gap: 20 }}>
        {partial ? (
          <StatePanel
            kind="error"
            variant="plain"
            title="部分課程未讀取"
            primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
          />
        ) : null}
        {searching ? (
          <Text accessibilityLiveRegion="polite" style={{ ...kitType.small, color: theme.colors.textSecondary }}>
            {'找到 ' + visible.length + ' 項'}
          </Text>
        ) : null}
        {groups.length ? (
          groups.map((group) => (
            <View key={group.key} style={{ gap: 12 }}>
              <SectionHeading title={group.label} />
              {group.items.map(card)}
            </View>
          ))
        ) : (
          <StatePanel
            kind="empty"
            title={
              searching || filtered
                ? '沒有符合條件的作業'
                : tab === 'todo'
                  ? '目前沒有待完成的作業'
                  : '還沒有繳交紀錄'
            }
          />
        )}
        {!filtered && tab === 'todo' && firstTodo ? (
          <ActionButton
            variant="secondary"
            label="安排讀書時間"
            accessibilityHint={`從「${firstTodo.title}」開始安排`}
            onPress={() => {
              safeNavigate(
                navigation,
                'CampusAssistant',
                workspaceDraftParams(`幫我安排時間準備「${firstTodo.title}」`, 'student'),
              );
            }}
          />
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      testID="assignments-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle
        title="作業"
        trailing={
          state.status === 'ready' ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel="篩選"
              accessibilityState={{ expanded: filterOpen }}
              onPress={() => setFilterOpen((value) => !value)}
              pressScale={1}
              style={({ pressed }) => [styles.iconButton, pressed && { backgroundColor: theme.colors.surface2 }]}
            >
              <Ionicons
                name="options-outline"
                size={kitSize.icon}
                color={filtered ? theme.colors.accent : theme.colors.text}
              />
            </ActionPressable>
          ) : undefined
        }
      />
      <ContextActions screen="assignments" />
      {state.status === 'ready' && state.agenda.studiedCourseCount > 0 ? (
        <>
          <View
            style={[
              styles.search,
              { borderColor: theme.colors.border, backgroundColor: theme.colors.surface },
            ]}
          >
            <Ionicons name="search-outline" size={20} color={theme.colors.muted} accessible={false} />
            <TextInput
              accessibilityLabel="搜尋作業"
              placeholder="作業或課程名稱"
              placeholderTextColor={theme.colors.muted}
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              maxLength={80}
              keyboardAppearance={theme.mode}
              selectionColor={theme.colors.accent}
              style={{ flex: 1, ...kitType.body, color: theme.colors.text }}
            />
          </View>
          {filterOpen ? (
            <FilterSheet
              status={status}
              sort={sort}
              onApply={(nextStatus, nextSort) => {
                setStatus(nextStatus);
                setSort(nextSort);
              }}
              onClose={() => setFilterOpen(false)}
            />
          ) : filtered ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <StatusPill
                label={ASSIGNMENT_STATUS_FILTERS.find(([id]) => id === status)?.[1] ?? ''}
                tone="brand"
                icon={null}
              />
              <ActionPressable
                accessibilityRole="button"
                onPress={() => setStatus('all')}
                pressScale={1}
                style={styles.textAction}
              >
                <Text style={{ ...kitType.label, color: theme.colors.accent }}>清除篩選</Text>
              </ActionPressable>
            </View>
          ) : (
            <SegmentedTabs
              tabs={TABS}
              selected={tab}
              onSelect={(id) => setTab(id as AssignmentTab)}
              accessibilityLabel="作業狀態"
              testID="assignments-tabs"
            />
          )}
        </>
      ) : null}
      {body}
      <EntryGroup>
        <EntryRow
          icon="ribbon-outline"
          name="評分與回饋"
          onPress={() => safeNavigate(navigation, 'GradeFeedback')}
        />
        {tronClassEnabled ? (
          <EntryRow
            icon="school-outline"
            name="靜宜玩課雲作業"
            accessibilityHint="需連接靜宜玩課雲帳號"
            onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
          />
        ) : null}
      </EntryGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  iconButton: {
    width: kitSize.touch,
    height: kitSize.touch,
    borderRadius: kitSize.controlRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    minHeight: kitSize.field,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: kitSize.controlRadius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  textAction: { minHeight: kitSize.touch, justifyContent: 'center' },
});
