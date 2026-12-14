import {
  matchesNotificationFilter,
  matchesNotificationSegment,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_SEGMENTS,
  notificationListFilter,
  notificationTypeLabel,
  type NotificationCategory,
  type NotificationListMode,
  type NotificationSegment,
} from '@campus/shared/src/notificationListFilter';
import {
  groupNotificationsByDay,
  notificationCreatedMs,
  notificationSource,
  notificationStatusPill,
  notificationTimeLabel,
} from '@campus/shared/src/notificationPresentation';
import type { NotificationCenterRow } from '@campus/shared/src/notificationCenter';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { rootNavigateNested } from '../app/rootNavigation';
import { theme } from '../ui/theme';
import { useThemeStyleSheet, useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import {
  ActionButton,
  EntryRow,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  kitSize,
  kitType,
} from '../ui/kit';
import { useNotificationCenter } from '../hooks/useNotificationCenter';
import { useAuth } from '../state/auth';
import { useNotifications, type Notification } from '../state/notifications';
import { applyNotificationDestination } from '../utils/applyNotificationDestination';
import { resolveNotificationRow } from '../utils/notificationDestination';
import { isRouteRegistered } from '../utils/routeRegistry';

type ReadIssue = 'syncFailed' | 'markFailed' | 'openFailed' | 'openAndSyncFailed' | 'batchFailed';

/** Figma SV990–SV993 copy for per-notification read / open problems. */
const READ_ISSUE_COPY: Record<
  Exclude<ReadIssue, 'batchFailed'>,
  { title: string; message: string }
> = {
  syncFailed: { title: '已讀狀態尚未同步', message: '此通知保留未讀，請重試同步。' },
  markFailed: { title: '已讀狀態尚未同步', message: '標為已讀失敗，請確認連線後再試。' },
  openFailed: {
    title: '通知內容暫時打不開',
    message: '已讀已同步，內容暫時無法開啟。請稍後重試。',
  },
  openAndSyncFailed: {
    title: '通知內容與已讀都待確認',
    message: '內容暫時打不開，已讀也尚未同步；此通知保留未讀。',
  },
};

/** Figma SV994–SV996 titles for notifications that cannot be opened here. */
function blockedTitle(code: string | undefined): string {
  if (code === 'school_mismatch') return '通知屬於其他學校';
  if (code === 'role_denied') return '此帳號無法開啟通知內容';
  return '通知缺少目的地資料';
}

/** One entry of the list: an inbox notification, or a row this phone keeps (noticed here, or a reply). */
type Listed =
  | { local: false; key: string; createdAt: unknown; row: Notification }
  | { local: true; key: string; createdAt: unknown; row: NotificationCenterRow };

/** Newest first, keeping the order of entries from the same moment; undated ones last. */
function newestFirst(items: Listed[]): Listed[] {
  return items
    .map((item, index) => ({ item, index, at: notificationCreatedMs(item.createdAt) ?? 0 }))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map((entry) => entry.item);
}

export default function NotificationsAiFirstScreen() {
  const s = useThemeStyleSheet(createStyles);
  useThemeVersion();
  const navigation = useNavigation<{
    navigate: (route: string, params?: unknown) => void;
    goBack?: () => void;
  }>();
  const auth = useAuth();
  const uid = auth.user?.uid ?? null;
  const schoolId = auth.profile?.schoolId ?? null;
  const {
    notifications,
    unreadCount,
    loading,
    loadingMore,
    hasMore,
    error,
    markAsRead,
    markAllAsRead,
    loadMore,
    reload,
  } = useNotifications();
  const center = useNotificationCenter();
  const scrollRef = useRef<ScrollView>(null);
  const scrollPositions = useRef({ all: 0, unread: 0 });
  const [filter, setFilter] = useState<NotificationListMode>('all');
  const [segment, setSegment] = useState<NotificationSegment>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<NotificationCategory>('all');
  const hasSearchFilters = !!query.trim() || category !== 'all';
  const [blockedNotice, setBlockedNotice] = useState<{
    id: string;
    reason: string;
    code?: string;
  } | null>(null);
  type ReadResult = { pending: boolean; unconfirmed: boolean; error?: ReadIssue };
  const ownerKey = JSON.stringify([uid, schoolId, auth.profile?.role]);
  const currentSession = useRef({
    ownerKey,
    generation: 0,
    reads: new Map<string, ReadResult>(),
    batchPending: false,
  });
  if (currentSession.current.ownerKey !== ownerKey) {
    currentSession.current = {
      ownerKey,
      generation: currentSession.current.generation + 1,
      reads: new Map(),
      batchPending: false,
    };
  }
  const session = currentSession.current;
  const { reads } = session;
  const [, refresh] = useState(0);
  const [focused, setFocused] = useState(false);
  const batchPending = session.batchPending;
  const mounted = useRef(false);
  const focusGeneration = useRef(0);
  const visibleUnreadCount =
    unreadCount +
    notifications.filter((row) => row.read && reads.get(row.id)?.unconfirmed).length +
    center.unreadCount;
  const filteredRows = notificationListFilter(
    notifications,
    filter,
    (row) => !!reads.get(row.id)?.unconfirmed,
  ).filter(
    (row) =>
      matchesNotificationSegment(row, segment) && matchesNotificationFilter(row, query, category),
  );
  // Classes, coursework and replies this phone keeps sit in the same list as the inbox.
  const localRows = center.rows.filter(
    (row) =>
      (filter !== 'unread' || !row.read) &&
      matchesNotificationSegment(row, segment) &&
      matchesNotificationFilter(row, query, category),
  );
  const hasAny = notifications.length > 0 || center.rows.length > 0;
  const update = useCallback((generation: number) => {
    if (mounted.current && currentSession.current.generation === generation)
      refresh((value) => value + 1);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setBlockedNotice(null);
    setFilter('all');
    setSegment('all');
    setFiltersOpen(false);
    setQuery('');
    setCategory('all');
    scrollPositions.current = { all: 0, unread: 0 };
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [ownerKey]);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      focusGeneration.current += 1;
      return () => {
        if (currentSession.current === session) setFocused(false);
        focusGeneration.current += 1;
      };
    }, [session]),
  );

  const selectFilter = (mode: NotificationListMode) => {
    if (mode === filter) return;
    focusGeneration.current += 1;
    const y = scrollPositions.current[mode];
    setFilter(mode);
    requestAnimationFrame(() => {
      if (mounted.current && currentSession.current === session) {
        scrollRef.current?.scrollTo({ y, animated: false });
      }
    });
  };

  const updateSearch = (nextQuery: string, nextCategory: NotificationCategory) => {
    if (nextQuery === query && nextCategory === category) return;
    focusGeneration.current += 1;
    setQuery(nextQuery);
    setCategory(nextCategory);
    setBlockedNotice(null);
    scrollPositions.current = { all: 0, unread: 0 };
  };

  const syncRead = async (id: string, explicit: boolean) => {
    if (reads.get(id)?.pending || session.batchPending) return undefined;
    const row = notifications.find((item) => item.id === id);
    if (!row) return undefined;
    const result: ReadResult = {
      pending: true,
      unconfirmed: !row.read || !!reads.get(id)?.unconfirmed,
    };
    reads.set(id, result);
    update(session.generation);
    const marked = await markAsRead(id).catch(() => false);
    if (currentSession.current !== session) return undefined;
    result.pending = false;
    result.unconfirmed = !marked;
    result.error = marked ? undefined : explicit ? 'markFailed' : 'syncFailed';
    update(session.generation);
    return marked;
  };

  const openNotification = async (id: string) => {
    if (reads.get(id)?.pending || session.batchPending) return;
    const row = notifications.find((item) => item.id === id);
    if (!row) return;
    const generation = focusGeneration.current;
    const stillHere = () =>
      mounted.current &&
      currentSession.current === session &&
      focusGeneration.current === generation;
    const destination = resolveNotificationRow(row, { uid, schoolId, role: auth.profile?.role });
    if (destination.ok === false) {
      setBlockedNotice({ id, reason: destination.reason, code: destination.code });
      return;
    }
    setBlockedNotice(null);
    const marked = await syncRead(id, false);
    if (marked === undefined || !stillHere()) return;
    let opened = false;
    try {
      opened = applyNotificationDestination(destination, { navigation, role: auth.profile?.role });
    } catch {
      opened = false;
    }
    if (!opened && stillHere()) {
      reads.get(id)!.error = marked ? 'openFailed' : 'openAndSyncFailed';
      update(session.generation);
    }
  };

  const markOneExplicit = async (id: string) => {
    const marked = await syncRead(id, true);
    if (marked && mounted.current && currentSession.current === session) {
      setBlockedNotice((previous) => (previous?.id === id ? null : previous));
    }
  };

  const markAllExplicit = async () => {
    if (session.batchPending || [...reads.values()].some((result) => result.pending)) return;
    center.markAllRead();
    const ids = notifications.filter((row) => !row.read).map((row) => row.id);
    session.batchPending = true;
    const results = ids.map((id) => {
      const result: ReadResult = { pending: true, unconfirmed: true };
      reads.set(id, result);
      return [id, result] as const;
    });
    update(session.generation);
    const marked = await markAllAsRead().catch(() => false);
    if (currentSession.current !== session) return;
    for (const [, result] of results) {
      result.pending = false;
      result.unconfirmed = !marked;
      result.error = marked ? undefined : 'batchFailed';
    }
    session.batchPending = false;
    update(session.generation);
  };

  const anyPending = batchPending || [...reads.values()].some((result) => result.pending);
  const now = Date.now();
  const listed = newestFirst([
    ...filteredRows.map((row): Listed => ({ local: false, key: row.id, createdAt: row.createdAt, row })),
    ...localRows.map((row): Listed => ({ local: true, key: row.id, createdAt: row.createdAt, row })),
  ]);
  const groups = groupNotificationsByDay(listed, now);
  const batchFailed = notifications.some((row) => reads.get(row.id)?.error === 'batchFailed');
  const rowIssues = focused
    ? filteredRows.flatMap((row) => {
        const result = reads.get(row.id);
        return result?.error && result.error !== 'batchFailed'
          ? [{ row, result, issue: result.error }]
          : [];
      })
    : [];
  const blockedRow =
    blockedNotice && filteredRows.some((row) => row.id === blockedNotice.id) ? blockedNotice : null;
  const blockedDisabled = !!(blockedRow && reads.get(blockedRow.id)?.pending) || batchPending;

  const selectSegment = (next: NotificationSegment) => {
    if (next === segment) return;
    focusGeneration.current += 1;
    setSegment(next);
    setBlockedNotice(null);
  };

  const openSettings = () => {
    if (isRouteRegistered(navigation as never, 'NotificationSettings')) {
      navigation.navigate('NotificationSettings');
    } else {
      rootNavigateNested('我的', 'NotificationSettings');
    }
  };

  const filterPanelOpen = filtersOpen || hasSearchFilters || filter === 'unread';

  return (
    <ScrollView
      ref={scrollRef}
      onScroll={(event) => {
        scrollPositions.current[filter] = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={64}
      keyboardShouldPersistTaps="handled"
      style={s.page}
      contentContainerStyle={s.content}
    >
      <PageTitle title="通知" />

      <View style={s.segmentRow}>
        <View style={s.segmentTrack}>
          <SegmentedTabs
            tabs={NOTIFICATION_SEGMENTS.map((item) => ({ id: item.value, label: item.label }))}
            selected={segment}
            onSelect={selectSegment}
            accessibilityLabel="通知分類"
            testID="notifications-segments"
          />
        </View>
        {hasAny ? (
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="篩選通知"
            accessibilityState={{ expanded: filterPanelOpen }}
            onPress={() => setFiltersOpen((open) => !open)}
            pressScale={1}
            style={({ pressed }) => [
              s.filterButton,
              filterPanelOpen && s.filterButtonActive,
              pressed && s.pressed,
            ]}
          >
            <Ionicons
              name="options-outline"
              size={22}
              color={filterPanelOpen ? theme.colors.accent : theme.colors.text}
            />
          </ActionPressable>
        ) : null}
      </View>

      {hasAny && filterPanelOpen ? (
        <View style={s.filterPanel} testID="notifications-filter-panel">
          <Text style={s.filterLabel}>顯示範圍</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="通知篩選" style={s.chipRow}>
            {(['all', 'unread'] as const).map((mode) => {
              const active = filter === mode;
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={mode === 'all' ? '顯示全部通知' : '顯示未讀通知'}
                  onPress={() => selectFilter(mode)}
                  style={({ pressed }) => [s.chip, active && s.chipSelected, pressed && s.pressed]}
                >
                  <Text style={[s.chipText, active && s.chipTextSelected]}>
                    {mode === 'all' ? '全部' : `未讀（${visibleUnreadCount}）`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            accessibilityLabel="搜尋通知"
            placeholder="搜尋通知"
            placeholderTextColor={theme.colors.muted}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={200}
            value={query}
            onChangeText={(value) => updateSearch(value, category)}
            style={s.searchInput}
          />
          <Text style={s.filterLabel}>通知類型</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="通知類型" style={s.chipRow}>
            {NOTIFICATION_CATEGORIES.map((item) => {
              const selected = item.value === category;
              return (
                <Pressable
                  key={item.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => updateSearch(query, item.value)}
                  style={({ pressed }) => [
                    s.chip,
                    selected && s.chipSelected,
                    pressed && s.pressed,
                  ]}
                >
                  <Text style={[s.chipText, selected && s.chipTextSelected]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {hasSearchFilters ? (
            <ActionButton
              label="清除搜尋與類型"
              variant="ghost"
              onPress={() => updateSearch('', 'all')}
            />
          ) : null}
        </View>
      ) : null}

      {loading ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="讀取通知"
          accessibilityState={{ busy: true }}
          style={s.list}
        >
          {[0, 1, 2].map((key) => (
            <View key={key} style={[s.card, s.skeletonCard]}>
              <View style={[s.skeletonLine, { width: '70%' }]} />
              <View style={[s.skeletonLine, { width: '40%' }]} />
            </View>
          ))}
        </View>
      ) : error ? (
        <StatePanel
          kind="error"
          title="通知讀取失敗"
          message="請確認網路後重新讀取。"
          primaryAction={{ label: '重新讀取通知', onPress: reload }}
        />
      ) : !hasAny ? (
        <StatePanel
          kind="empty"
          title="目前沒有通知"
          secondaryAction={{ label: '重新讀取通知', onPress: reload }}
        />
      ) : (
        <View style={s.ledger}>
          {hasSearchFilters ? (
            <Text style={s.searchCount} accessibilityLiveRegion="polite">
              {`符合 ${listed.length} 則，共載入 ${notifications.length + center.rows.length} 則`}
            </Text>
          ) : null}

          {blockedRow ? (
            <View accessibilityRole="alert" style={[s.statusCard, s.statusWarning]}>
              <Text style={s.statusTitle}>{blockedTitle(blockedRow.code)}</Text>
              <Text style={s.statusMessage}>{blockedRow.reason}</Text>
              {blockedRow.code !== 'school_mismatch' && blockedRow.code !== 'role_denied'
                ? // With nowhere to open, this is the only place the notification's content can be read.
                  (() => {
                    const body = notifications.find((row) => row.id === blockedRow.id)?.body?.trim();
                    return body ? <Text style={s.blockedBody}>{body}</Text> : null;
                  })()
                : null}
              <View style={s.statusActions}>
                <ActionButton
                  label="關閉說明"
                  variant="ghost"
                  fullWidth={false}
                  onPress={() => setBlockedNotice(null)}
                />
                <ActionButton
                  label="標成已讀"
                  variant="secondary"
                  fullWidth={false}
                  disabled={blockedDisabled}
                  onPress={() => void markOneExplicit(blockedRow.id)}
                />
              </View>
            </View>
          ) : null}

          {focused && batchFailed ? (
            <View accessibilityRole="alert" style={[s.statusCard, s.statusDanger]}>
              <Text style={[s.statusTitle, s.dangerText]}>全部已讀同步失敗</Text>
              <Text style={s.statusMessage}>已保留未讀狀態，請確認連線後再試。</Text>
              <ActionButton
                label="重試全部已讀"
                variant="secondary"
                disabled={anyPending}
                onPress={() => void markAllExplicit()}
              />
            </View>
          ) : null}

          {rowIssues.map(({ row, result, issue }) => {
            const copy = READ_ISSUE_COPY[issue as Exclude<ReadIssue, 'batchFailed'>];
            const name = row.title || row.id;
            const disabled = result.pending || batchPending;
            return (
              <View
                key={`issue-${row.id}`}
                accessibilityRole="alert"
                style={[s.statusCard, s.statusDanger]}
              >
                <Text style={[s.statusTitle, s.dangerText]}>{copy.title}</Text>
                <Text style={s.statusMessage}>{`${name}：${copy.message}`}</Text>
                <View style={s.statusActions}>
                  {issue === 'openFailed' ? (
                    <ActionButton
                      label="重試開啟"
                      accessibilityLabel={`重試開啟：${name}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={disabled}
                      onPress={() => void openNotification(row.id)}
                    />
                  ) : null}
                  {result.unconfirmed ? (
                    <ActionButton
                      label="重試已讀同步"
                      accessibilityLabel={`重試已讀同步：${name}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={disabled}
                      onPress={() => void markOneExplicit(row.id)}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}

          {listed.length === 0 ? (
            <View style={s.filteredEmpty}>
              {hasSearchFilters || segment !== 'all' ? (
                <>
                  <Text style={s.emptyTitle}>已載入通知沒有符合項目</Text>
                </>
              ) : hasMore ? (
                <>
                  <Text style={s.emptyTitle}>已載入通知都已讀</Text>
                  <Text style={s.emptyMessage}>較早的通知尚未載入。</Text>
                </>
              ) : (
                <Text style={s.emptyTitle}>目前沒有未讀通知。</Text>
              )}
              {!hasSearchFilters && (segment !== 'all' || filter === 'unread') ? (
                // One way back to the whole list, whether a segment, 只看未讀 or both narrowed it.
                <ActionButton
                  label="查看全部通知"
                  variant="secondary"
                  onPress={() => {
                    if (segment !== 'all') selectSegment('all');
                    if (filter === 'unread') selectFilter('all');
                  }}
                />
              ) : null}
            </View>
          ) : (
            groups.map((group) => (
              <View key={group.key} style={s.group}>
                <Text accessibilityRole="header" style={s.groupTitle}>
                  {group.label}
                </Text>
                <View style={s.list}>
                  {group.rows.map((item) => {
                    if (item.local === true) {
                      return (
                        <LocalNotificationCard
                          key={item.key}
                          row={item.row}
                          now={now}
                          disabled={batchPending}
                          onPress={() => {
                            if (!batchPending) center.open(item.row);
                          }}
                        />
                      );
                    }
                    const row = item.row;
                    const time = notificationTimeLabel(notificationCreatedMs(row.createdAt), now);
                    const source = notificationSource({
                      schoolId: row.schoolId,
                      data: row.data as Record<string, unknown> | undefined,
                    });
                    const result = reads.get(row.id);
                    const pending = !!result?.pending;
                    const isUnread = !row.read || !!result?.unconfirmed;
                    const pill = notificationStatusPill(
                      { type: row.type, data: row.data as Record<string, unknown> | undefined },
                      isUnread,
                    );
                    const meta = [source, time].filter(Boolean).join(' · ');
                    const disabled = pending || batchPending;
                    return (
                      <View key={row.id} accessibilityState={{ busy: pending, disabled }}>
                        <ActionPressable
                          accessibilityRole="button"
                          accessibilityLabel={[
                            row.title || '通知',
                            notificationTypeLabel(row.type),
                            source,
                            row.body,
                            time,
                            pill && pill.label !== '未讀' ? pill.label : null,
                            isUnread ? '未讀' : '已讀',
                          ]
                            .filter(Boolean)
                            .join('，')}
                          accessibilityState={{ disabled }}
                          disabled={disabled}
                          pressScale={1}
                          onPress={() => void openNotification(row.id)}
                          style={({ pressed }) => [
                            s.card,
                            pill ? s.cardWithPill : null,
                            disabled && s.cardMuted,
                            pressed && !disabled && s.pressed,
                          ]}
                        >
                          <View style={s.cardTop}>
                            <Text
                              numberOfLines={2}
                              style={[s.cardTitle, !isUnread && s.cardTitleRead]}
                            >
                              {row.title || '通知'}
                            </Text>
                            {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
                          </View>
                          {meta ? (
                            <Text numberOfLines={1} style={s.cardMeta}>
                              {meta}
                            </Text>
                          ) : null}
                          {pending ? (
                            <ActivityIndicator
                              accessibilityLabel={`正在同步已讀：${row.title || row.id}`}
                              accessibilityState={{ busy: true, disabled: true }}
                              color={theme.colors.accent}
                              style={s.pending}
                            />
                          ) : null}
                        </ActionPressable>
                      </View>
                    );
                  })}
                </View>
              </View>
            ))
          )}

          {visibleUnreadCount > 0 && !hasSearchFilters ? (
            <ActionButton
              label="全部標為已讀"
              variant="ghost"
              disabled={anyPending}
              onPress={() => void markAllExplicit()}
            />
          ) : null}

          {hasMore ? (
            <ActionButton
              label={loadingMore ? '正在載入更早通知' : '載入更早通知'}
              variant="secondary"
              loading={loadingMore}
              disabled={loadingMore}
              onPress={() => void loadMore()}
            />
          ) : null}
        </View>
      )}

      <EntryRow name="通知設定" icon="settings-outline" onPress={openSettings} />
    </ScrollView>
  );
}

/** A row this phone keeps: a class or coursework reminder it noticed, or a reply nuni finished. */
function LocalNotificationCard({
  row,
  now,
  disabled,
  onPress,
}: {
  row: NotificationCenterRow;
  now: number;
  disabled: boolean;
  onPress: () => void;
}) {
  const s = useThemeStyleSheet(createStyles);
  const isUnread = !row.read;
  const label = notificationTypeLabel(row.type);
  const time = notificationTimeLabel(notificationCreatedMs(row.createdAt), now);
  const pill = notificationStatusPill({ type: row.type, data: {} }, isUnread);
  const meta = [label, time].filter(Boolean).join(' · ');
  const title = row.title || label;
  return (
    <View accessibilityState={{ disabled }} testID={`notification-local-${row.id}`}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={[title, label, row.body, time, isUnread ? '未讀' : '已讀']
          .filter(Boolean)
          .join('，')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        pressScale={1}
        onPress={onPress}
        style={({ pressed }) => [
          s.card,
          pill ? s.cardWithPill : null,
          disabled && s.cardMuted,
          pressed && !disabled && s.pressed,
        ]}
      >
        <View style={s.cardTop}>
          <Text numberOfLines={2} style={[s.cardTitle, !isUnread && s.cardTitleRead]}>
            {title}
          </Text>
          {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
        </View>
        {meta ? (
          <Text numberOfLines={1} style={s.cardMeta}>
            {meta}
          </Text>
        ) : null}
      </ActionPressable>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 8,
      paddingBottom: 40,
      gap: 16,
    },
    segmentRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    segmentTrack: { flex: 1 },
    filterButton: {
      width: kitSize.segmentTrack,
      height: kitSize.segmentTrack,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: kitSize.controlRadius,
      backgroundColor: theme.colors.surface2,
    },
    filterButtonActive: { backgroundColor: theme.colors.accentSoft },
    filterPanel: {
      gap: 10,
      padding: 16,
      borderRadius: kitSize.controlRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    filterLabel: { ...kitType.small, color: theme.colors.textSecondary },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      minHeight: kitSize.touch,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 12,
      backgroundColor: theme.colors.surface2,
    },
    chipSelected: { backgroundColor: theme.colors.accentSoft },
    chipText: { ...kitType.small, color: theme.colors.textSecondary },
    chipTextSelected: { color: theme.colors.accent, fontWeight: '600' },
    searchInput: {
      minHeight: 48,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.border,
      color: theme.colors.text,
      backgroundColor: theme.colors.surface,
      ...kitType.body,
    },
    ledger: { gap: 16 },
    searchCount: { ...kitType.small, color: theme.colors.textSecondary },
    statusCard: {
      gap: 6,
      padding: 16,
      borderRadius: kitSize.controlRadius,
    },
    statusWarning: { backgroundColor: theme.colors.warningSoft },
    statusDanger: { backgroundColor: theme.colors.dangerSoft },
    statusTitle: { ...kitType.label, color: theme.colors.text },
    dangerText: { color: theme.colors.danger },
    statusMessage: { ...kitType.small, color: theme.colors.text },
    blockedBody: { ...kitType.body, color: theme.colors.text },
    statusActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
    filteredEmpty: { gap: 12, paddingVertical: 12 },
    emptyTitle: { ...kitType.subheading, color: theme.colors.text },
    emptyMessage: { ...kitType.small, color: theme.colors.textSecondary },
    group: { gap: 10 },
    groupTitle: { ...kitType.subheading, color: theme.colors.text },
    list: { gap: 10 },
    card: {
      minHeight: 86,
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderRadius: kitSize.controlRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    cardWithPill: { minHeight: 92 },
    cardMuted: { opacity: 0.6 },
    cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    cardTitle: { ...kitType.label, color: theme.colors.text, flex: 1 },
    cardTitleRead: { color: theme.colors.textSecondary },
    cardMeta: {
      ...kitType.small,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    pending: { alignSelf: 'flex-start', marginTop: 4 },
    skeletonCard: { gap: 10 },
    skeletonLine: { height: 14, borderRadius: 7, backgroundColor: theme.colors.surface2 },
    pressed: { backgroundColor: theme.colors.surface2 },
  });
