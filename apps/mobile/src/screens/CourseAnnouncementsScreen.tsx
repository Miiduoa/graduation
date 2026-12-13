import React from 'react';
import { ScrollView, View } from 'react-native';
import { courseAnnouncements } from '@campus/shared/src/courseAnnouncements';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { PageTitle, StatePanel, StatusPill } from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0] & { goBack?: () => void };
  route?: { params?: { groupId?: unknown; groupName?: unknown } };
};

/**
 * 課程公告 (M72 list) for a nuni / school course. Those courses have no announcement model
 * yet, so the adapter reports `unavailable` and this screen shows the honest empty state.
 * TronClass course announcements stay in the TronClass workspace.
 */
export default function CourseAnnouncementsScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const groupId = typeof route?.params?.groupId === 'string' ? route.params.groupId : '';
  const groupName = typeof route?.params?.groupName === 'string' ? route.params.groupName.trim() : '';
  const result = groupId ? courseAnnouncements({ kind: 'nuni', courseId: groupId }) : null;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
      testID="course-announcements"
    >
      <PageTitle title="課程公告" />
      {groupName ? (
        <View style={{ flexDirection: 'row' }}>
          <StatusPill label={groupName} tone="neutral" icon={null} />
        </View>
      ) : null}
      {!result ? (
        <StatePanel
          kind="empty"
          title="請先選擇課程"
          primaryAction={{ label: '回到課程列表', onPress: () => safeNavigate(navigation, 'LearnHome') }}
        />
      ) : (
        <StatePanel
          kind="empty"
          title="尚無課程公告"
          secondaryAction={{ label: '返回課程', onPress: () => navigation?.goBack?.() }}
          testID="course-announcements-empty"
        />
      )}
    </ScrollView>
  );
}
