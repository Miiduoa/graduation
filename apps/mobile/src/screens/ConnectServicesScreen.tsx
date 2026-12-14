/**
 * 社群服務 (Figma M31 「限時動態與社群服務」 → M129): every community area that
 * does not fit the three 交流 sections (校園 / 社團 / 訊息), as name-only rows.
 * Mirrors the web /connect/services page.
 */
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { EntryGroup, EntryRow, SectionHeading } from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { openPublicSocial } from './social/PublicSocialFeed';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

export function ConnectServicesScreen({ navigation }: ServiceScreenProps) {
  const s = useThemeStyleSheet(createStyles);
  const go = (route: string, params?: Record<string, unknown>) => safeNavigate(navigation, route, params);
  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} testID="connect-services">
      <View style={s.section}>
        <SectionHeading title="動態" />
        <EntryGroup testID="connect-services-feeds">
          <EntryRow
            name="動態與收藏"
            icon="sparkles-outline"
            onPress={() => go('CampusSocialScreen')}
            testID="community-feed"
          />
          <EntryRow
            name="限時與打卡"
            icon="flash-outline"
            onPress={() => go('CampusSocialScreen', { initialTab: 'realtime' })}
            testID="community-realtime"
          />
          <EntryRow
            name="追蹤的動態"
            icon="people-outline"
            onPress={() => go('ConnectHome', { tab: 'following' })}
            testID="community-following"
          />
          <EntryRow
            name="校園看板"
            icon="newspaper-outline"
            onPress={() => go('CampusSocialScreen', { initialTab: 'boards' })}
            testID="community-boards"
          />
        </EntryGroup>
      </View>
      <View style={s.section}>
        <SectionHeading title="社群服務" />
        <EntryGroup testID="connect-services-more">
          <EntryRow
            name="學習夥伴"
            icon="school-outline"
            onPress={() => go('CampusSocialScreen', { initialTab: 'buddy' })}
            testID="community-buddy"
          />
          <EntryRow
            name="跨校公開交流"
            icon="globe-outline"
            external
            accessibilityLabel="跨校公開交流（網頁）"
            accessibilityHint="使用 nuni 帳號閱讀與參與公開看板"
            onPress={openPublicSocial}
            testID="community-public"
          />
          <EntryRow
            name="朋友"
            icon="person-outline"
            onPress={() => go('FriendsManage')}
            testID="community-friends"
          />
          <EntryRow
            name="我的社團"
            icon="people-circle-outline"
            onPress={() => go('Clubs')}
            testID="community-clubs"
          />
          <EntryRow
            name="私訊"
            icon="chatbubbles-outline"
            onPress={() => go('Dms')}
            testID="community-dms"
          />
        </EntryGroup>
      </View>
    </ScrollView>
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
    section: { gap: 12 },
  });
