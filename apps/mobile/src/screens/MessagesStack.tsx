import HomeworkSubmitScreen from './HomeworkSubmitScreen';
import { MessagesLandingScreen } from './MessagesLandingScreen';
import { meHomePopFromMessages } from './meHomePopFromMessages';
/* eslint-disable */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useThemeMode } from '../state/theme';
import { useAppStackChrome, useAppTopBarPresent } from '../components/AppTopBar';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
// 訊息 Tab 主入口（舊版 InboxScreen / MessagesHomeScreen /
// AssignmentDetailScreen 已下架）
import { GroupsScreen } from './GroupsScreen';
import { GroupDetailScreen } from './GroupDetailScreen';
import { GroupMembersScreen } from './GroupMembersScreen';
import { GroupPostScreen } from './GroupPostScreen';
import { GroupAssignmentsScreen } from './GroupAssignmentsScreen';
import { DmsScreen } from './DmsScreen';
import { FriendSearchScreen } from './FriendSearchScreen';
import { FriendsManageScreen } from './FriendsManageScreen';
import { FollowingListsScreen } from './FollowingListsScreen';
import { ChatScreen } from './ChatScreen';
import { DmNewScreen } from './DmNewScreen';
import { ClubsScreen } from './ClubsScreen';
import { ClubDetailScreen } from './ClubDetailScreen';
import { AdminCourseVerifyScreen } from './AdminCourseVerifyScreen';
import { SchoolManagementGuard } from '../ui/SchoolManagementGuard';
import { CommunityScreen } from './CommunityScreen';
import { BoardDetailScreen } from './social/BoardDetailScreen';
import { PostComposeScreen } from './social/PostComposeScreen';
import { PostDetailScreen } from './social/PostDetailScreen';
import { StoryComposeScreen } from './social/StoryComposeScreen';
import { CreatorProfileScreen } from './social/CreatorProfileScreen';
import NotificationsAiFirstScreen from './NotificationsAiFirstScreen';

const Stack = createNativeStackNavigator<any, undefined>();

function GuardedMessagesAdminCourseVerify(props: any) {
  return (
    <SchoolManagementGuard adminOnly>
      <AdminCourseVerifyScreen {...props} />
    </SchoolManagementGuard>
  );
}

/** Drawer / 深連結的 Inbox 開 DMs；從「我的」進來時保留返回 MeHome。 */
function InboxDmsScreen(props: any) {
  const topBarPresent = useAppTopBarPresent();
  const parentIsTab = props?.navigation?.getParent?.()?.getState?.()?.type === 'tab';
  const popToMeHome =
    topBarPresent && !parentIsTab ? null : meHomePopFromMessages(props?.navigation);
  return (
    <View style={inboxStyles.page}>
      {popToMeHome ? (
        <ActionPressable
          testID="messages-back"
          collapsable={false}
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={popToMeHome}
          pressScale={1}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={inboxStyles.backBtn}
        >
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} accessible={false} />
        </ActionPressable>
      ) : null}
      <DmsScreen {...props} />
    </View>
  );
}

const inboxStyles = StyleSheet.create({
  page: { flex: 1 },
  backBtn: {
    width: 44,
    height: 44,
    marginLeft: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export function MessagesStack() {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} initialRouteName="ConnectHome" screenOptions={screenOptions} screenLayout={screenLayout}>
      {/* 交流分頁首頁（Figma）：沿用 ConnectHome 路由名稱，畫面為 MessagesLandingScreen。 */}
      <Stack.Screen name="ConnectHome" component={MessagesLandingScreen} options={{ title: '交流', headerShown: false }} />
      <Stack.Screen
        name="Inbox"
        component={InboxDmsScreen}
        options={{ title: '訊息', headerShown: false }}
      />
      <Stack.Screen
        name="MessagesHome"
        component={MessagesLandingScreen}
        options={{ title: '交流', headerShown: false }}
      />
      {/* 沿用同一組畫面與權限；HomeStack 保留舊程式導覽的路由。 */}
      <Stack.Screen
        name="CampusSocialScreen"
        component={CommunityScreen}
        options={{ title: '校園社群', headerShown: false }}
      />
      <Stack.Screen name="BoardDetail" component={BoardDetailScreen} options={{ title: '看板' }} />
      <Stack.Screen name="PostCompose" component={PostComposeScreen} options={{ title: '發表' }} />
      <Stack.Screen
        name="CreatorPostCompose"
        component={PostComposeScreen}
        options={{ title: '發表' }}
      />
      <Stack.Screen name="PostDetail" component={PostDetailScreen} options={{ title: '貼文' }} />
      <Stack.Screen
        name="StoryCompose"
        component={StoryComposeScreen}
        options={{ title: '發 Story' }}
      />
      <Stack.Screen
        name="CreatorProfile"
        component={CreatorProfileScreen}
        options={{ title: '校園個人頁' }}
      />
      <Stack.Screen
        name="Notifications"
        component={NotificationsAiFirstScreen}
        options={{ title: '通知', headerShown: false }}
      />
      <Stack.Screen name="Groups" component={GroupsScreen} options={{ title: '群組' }} />
      <Stack.Screen name="GroupDetail" component={GroupDetailScreen} options={{ title: '群組' }} />
      <Stack.Screen
        name="GroupMembers"
        component={GroupMembersScreen}
        options={{ title: '成員' }}
      />
      <Stack.Screen name="GroupPost" component={GroupPostScreen} options={{ title: '貼文' }} />
      <Stack.Screen
        name="GroupAssignments"
        component={GroupAssignmentsScreen}
        options={{ title: '作業' }}
      />
      <Stack.Screen
        name="AssignmentDetail"
        component={HomeworkSubmitScreen}
        options={{ title: '繳交作業' }}
      />
      <Stack.Screen
        name="AdminCourseVerify"
        component={GuardedMessagesAdminCourseVerify}
        options={{ title: '課程認證' }}
      />
      <Stack.Screen name="Dms" component={DmsScreen} options={{ title: '訊息' }} />
      <Stack.Screen name="DmNew" component={DmNewScreen} options={{ title: '選擇對話對象' }} />
      {/* 交流「我的社團」：在本堆疊內開啟，返回回到交流。 */}
      <Stack.Screen name="Clubs" component={ClubsScreen} options={{ title: '社團' }} />
      <Stack.Screen name="ClubDetail" component={ClubDetailScreen} options={{ title: '社團' }} />
      <Stack.Screen
        name="FriendsManage"
        component={FriendsManageScreen}
        options={{ title: '朋友' }}
      />
      <Stack.Screen
        name="FriendSearch"
        component={FriendSearchScreen}
        options={{ title: '新增朋友' }}
      />
      <Stack.Screen
        name="FollowingLists"
        component={FollowingListsScreen}
        options={{ title: '追蹤與粉絲' }}
      />
      {/* 單則送出中／未確認／失敗與重試由 ChatScreen + messagingInboxModel 處理，不在此重構。 */}
      <Stack.Screen name="Chat" component={ChatScreen} options={{ title: '對話' }} />
    </Stack.Navigator>
  );
}
