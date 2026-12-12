/**
 * 交流 (Figma M38) — tab root of the 交流 stack.
 * Title, 發表 | 訊息, 校園 / 跨校 / 追蹤 feed, then 看板, 我的社團 and 朋友 entries.
 * Registered as both ConnectHome (the 交流 tab home) and Inbox / MessagesHome.
 * Notifications open from the shared top-bar bell; DMs live on the 訊息 screen.
 */
import React, { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SegmentedTabs,
} from '../ui/kit';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useUnreadMessagingCount } from '../hooks/useUnreadMessagingCount';
import { safeNavigate } from '../utils/safeNavigate';
import { CampusFeedSection } from './social/CampusFeedSection';
import { openPublicSocial, PublicSocialFeed } from './social/PublicSocialFeed';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

type ParentStack = {
  canGoBack?: () => boolean;
  goBack?: () => void;
  getState?: () => {
    type?: string;
    history?: ReadonlyArray<{ type: string; key?: string }>;
    routes?: ReadonlyArray<{
      name?: string;
      key?: string;
      state?: { index?: number; routes?: ReadonlyArray<{ name?: string }> };
    }>;
  };
};

function asParentStack(value: unknown): ParentStack | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return value as ParentStack;
}

/** 只在上一頁確實是 MeHome 時顯示返回，兼容分頁及舊版巢狀堆疊。 */
export function meHomePopFromMessages(
  navigation: { getParent?: () => unknown } | null | undefined,
): (() => void) | null {
  const parent = asParentStack(navigation?.getParent?.());
  const state = parent?.getState?.();
  if (!parent || !state?.routes) return null;
  if (state.type === 'tab') {
    const previous = state.history?.filter((item) => item.type === 'route').at(-2);
    const me = state.routes.find((route) => route.name === '我的');
    const stack = me?.state;
    if (!previous?.key || previous.key !== me?.key || stack?.routes?.[stack.index ?? 0]?.name !== 'MeHome') {
      return null;
    }
  } else if (!state.routes.some((route) => route.name === 'MeHome')) return null;
  if (!parent.canGoBack?.() || typeof parent.goBack !== 'function') return null;
  const goBack = parent.goBack;
  return () => goBack();
}

export type CommunityTab = 'campus' | 'public' | 'following';

const TABS: { id: CommunityTab; label: string }[] = [
  { id: 'campus', label: '校園' },
  { id: 'public', label: '跨校' },
  { id: 'following', label: '追蹤' },
];

export function MessagesLandingScreen({ navigation, route }: ServiceScreenProps) {
  const s = useThemeStyleSheet(createStyles);
  const topBarPresent = useAppTopBarPresent();
  // The shared top bar already offers 返回 when this stack sits inside 我的. As the 交流
  // tab's root it shows the wordmark, so a cross-tab visit from 我的 keeps its own 返回.
  const parentIsTab =
    asParentStack((navigation as { getParent?: () => unknown } | undefined)?.getParent?.())?.getState?.()
      ?.type === 'tab';
  const popToMeHome = topBarPresent && !parentIsTab ? null : meHomePopFromMessages(navigation);
  const auth = useAuth();
  const { school } = useSchool();
  const unread = useUnreadMessagingCount();
  const initialTab = (route as { params?: { tab?: CommunityTab } } | undefined)?.params?.tab;
  const [tab, setTab] = useState<CommunityTab>(
    initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : 'campus',
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const crossCampus = tab === 'public';
  // 跨校貼文在 App 內只能讀；發表與看板交給網頁版。
  const compose = () => {
    if (crossCampus) {
      openPublicSocial();
      return;
    }
    safeNavigate(navigation, 'PostCompose');
  };
  const uid = auth.user?.uid ?? null;
  const schoolId = school?.id ?? null;

  return (
    <View style={s.page}>
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.colors.accent}
            onRefresh={() => {
              setRefreshing(true);
              setRefreshKey((n) => n + 1);
              setTimeout(() => setRefreshing(false), 300);
            }}
          />
        }
      >
        {popToMeHome ? (
          <ActionPressable
            testID="messages-back"
            collapsable={false}
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={popToMeHome}
            pressScale={1}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={s.backBtn}
          >
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} accessible={false} />
          </ActionPressable>
        ) : null}
        <PageTitle title="交流" />

        <View style={s.actions}>
          <View style={s.actionCell}>
            <ActionButton
              label={crossCampus ? '跨校發表（網頁）' : '發表'}
              onPress={compose}
              testID="community-compose"
            />
          </View>
          <View style={s.actionCell}>
            <ActionButton
              label="訊息"
              variant="secondary"
              onPress={() => {
                safeNavigate(navigation, 'Dms');
              }}
              accessibilityLabel={unread > 0 ? `訊息，${unread} 則未讀` : '訊息'}
              testID="community-messages"
            />
            {unread > 0 ? (
              <View pointerEvents="none" style={s.badge} accessible={false}>
                <Text maxFontSizeMultiplier={1.2} style={s.badgeText}>
                  {unread > 99 ? '99+' : unread}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <SegmentedTabs
          tabs={TABS}
          selected={tab}
          onSelect={(id) => setTab(id as CommunityTab)}
          accessibilityLabel="交流分類"
          testID="community-tabs"
        />

        {crossCampus ? (
          // Campus posts and subscriptions are school-scoped; the cross-campus feed reads nuni's public feed.
          <PublicSocialFeed key={refreshKey} onCampus={() => setTab('campus')} />
        ) : (
          <CampusFeedSection
            key={`${tab}:${refreshKey}`}
            mode={tab === 'following' ? 'following' : 'campus'}
            uid={uid}
            schoolId={schoolId}
            navigation={navigation as never}
            onExploreCampus={() => setTab('campus')}
            onCompose={compose}
          />
        )}

        <EntryGroup>
          <EntryRow
            name={crossCampus ? '跨校看板' : '看板與動態'}
            icon="newspaper-outline"
            accessibilityLabel={crossCampus ? '跨校看板（網頁）' : '看板、即時動態與收藏'}
            onPress={
              crossCampus ? openPublicSocial : () => safeNavigate(navigation, 'CampusSocialScreen')
            }
            external={crossCampus}
            testID="community-boards"
          />
          <EntryRow
            name="我的社團"
            icon="people-outline"
            onPress={() => safeNavigate(navigation, 'Clubs')}
            testID="community-clubs"
          />
          <EntryRow
            name="朋友"
            icon="person-outline"
            onPress={() => safeNavigate(navigation, 'FriendsManage')}
            testID="community-friends"
          />
        </EntryGroup>
      </ScrollView>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 8,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
      gap: 24,
    },
    backBtn: {
      width: 44,
      height: 44,
      marginLeft: -12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    actionCell: { flexGrow: 1, flexBasis: 140 },
    badge: {
      position: 'absolute',
      top: -6,
      right: -4,
      minWidth: 22,
      height: 22,
      paddingHorizontal: 6,
      borderRadius: 11,
      backgroundColor: theme.colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: theme.colors.onAccent, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  });
