/**
 * 交流 (Figma M31) — tab root of the 交流 stack.
 * Title, 校園 / 社團 / 訊息 sections, the campus feed, then 發布貼文 and
 * 限時動態與社群服務 (ConnectServices: 看板、追蹤、跨校、朋友、社團…).
 * route.params.tab ('following' | 'public') still opens those feeds here.
 * Registered as ConnectHome (the 交流 tab home) and MessagesHome.
 * Notifications open from the shared top-bar bell; DMs live on Dms.
 * Inbox 深連結與社群入口仍開本畫面（公開交流 landing）。
 */
import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { ActionButton, PageTitle, SectionHeading, SegmentedTabs } from '../ui/kit';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useUnreadMessagingCount } from '../hooks/useUnreadMessagingCount';
import { safeNavigate } from '../utils/safeNavigate';
import { CampusFeedSection } from './social/CampusFeedSection';
import { openPublicSocial, PublicSocialFeed } from './social/PublicSocialFeed';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { meHomePopFromMessages } from './meHomePopFromMessages';

export { meHomePopFromMessages } from './meHomePopFromMessages';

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

export type CommunityTab = 'campus' | 'public' | 'following';

const FEEDS: readonly CommunityTab[] = ['campus', 'public', 'following'];

const FEED_TITLES: Record<Exclude<CommunityTab, 'campus'>, string> = {
  following: '追蹤的動態',
  public: '跨校交流',
};

type Section = 'campus' | 'clubs' | 'messages';

function feedFrom(value: unknown): CommunityTab {
  return FEEDS.includes(value as CommunityTab) ? (value as CommunityTab) : 'campus';
}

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
  const paramTab = (route as { params?: { tab?: unknown } } | undefined)?.params?.tab;
  const [tab, setTab] = useState<CommunityTab>(() => feedFrom(paramTab));
  // 社群服務的「追蹤的動態」navigates back here with a tab param; clear it once used
  // so the same entry switches the feed again after 校園貼文.
  useEffect(() => {
    if (paramTab === undefined) return;
    setTab(feedFrom(paramTab));
    (navigation as { setParams?: (params: Record<string, unknown>) => void } | undefined)?.setParams?.({
      tab: undefined,
    });
  }, [paramTab, navigation]);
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

        <SegmentedTabs<Section>
          tabs={[
            { id: 'campus', label: '校園' },
            { id: 'clubs', label: '社團' },
            { id: 'messages', label: '訊息', badge: unread > 0 ? unread : undefined, badgeUnit: '則未讀' },
          ]}
          // 追蹤的動態 and 跨校交流 open here from 社群服務 or old links; while one shows,
          // 校園 is not selected, so pressing it returns to campus posts.
          selected={tab === 'campus' ? 'campus' : undefined}
          onSelect={(id) => {
            if (id === 'campus') setTab('campus');
            if (id === 'clubs') safeNavigate(navigation, 'Clubs');
            if (id === 'messages') safeNavigate(navigation, 'Dms');
          }}
          accessibilityLabel="社群分類"
          testID="community-tabs"
        />

        {tab !== 'campus' ? (
          <SectionHeading
            title={FEED_TITLES[tab]}
            actionLabel="校園貼文"
            onAction={() => setTab('campus')}
            testID="community-feed-heading"
          />
        ) : null}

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

        <View style={s.footerActions}>
          <ActionButton
            label={crossCampus ? '跨校發表（網頁）' : '發布貼文'}
            variant="ghost"
            onPress={compose}
            testID="community-compose"
          />
          <ActionButton
            label="限時動態與社群服務"
            variant="ghost"
            onPress={() => {
              safeNavigate(navigation, 'ConnectServices');
            }}
            testID="community-services"
          />
        </View>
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
    footerActions: { gap: 12 },
  });
