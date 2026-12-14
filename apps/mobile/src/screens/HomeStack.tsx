/* eslint-disable */
/**
 * HomeStack — Today Tab (精簡版)
 *
 * 只保留核心路由：
 * - TodayHome: RoleAwareTodayScreen（今天）
 * - 公告/活動詳情
 * - 校園社群（舊連結相容入口，主要入口在交流）
 * - 行事曆三個範圍（校園行事曆、個人行事曆、我的課表）與匯入：在今天開啟就留在今天切換
 *
 * 校園問答走 AIChat 畫面，不再用全域覆蓋層。
 *
 * 移除的冗餘路由：
 * - ClassicToday → 與 SmartDashboard 重複
 * - AcademicInsightsScreen → 已整合進 SmartDashboard
 * - CourseAdvisorScreen → 已存在於 AcademicStack (AICourseAdvisor)
 * - CampusPulseScreen → 迷你版已整合進 SmartDashboard
 * - StudyBuddyScreen → 整合進校園社群
 * - GamificationScreen → XP/成就已顯示在 SmartDashboard 頂部
 * - ProactiveScreen → 智慧提醒已整合進 SmartDashboard 的建議卡片
 */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import StudentTodayScreen from './StudentTodayScreen';
import RoleAwareTodayScreen from './RoleAwareTodayScreen';
// 公告與活動入口；舊 AnnouncementsScreen / AnnouncementDetailScreen /
// EventsScreen / EventDetailScreen 已下架
import AnnouncementDetailAiFirstScreen from './AnnouncementDetailAiFirstScreen';
import AnnouncementsListAiFirstScreen from './AnnouncementsListAiFirstScreen';
import EventDetailAiFirstScreen from './EventDetailAiFirstScreen';
import { CampusEventCalendarDraftScreen } from './PersonalCalendarScreen';
import EventsListAiFirstScreen from './EventsListAiFirstScreen';
import { CampusAssistantScreen } from './CampusAssistantScreen';
import { CommunityScreen } from './CommunityScreen';
import { BoardDetailScreen } from './social/BoardDetailScreen';
import { PostComposeScreen } from './social/PostComposeScreen';
import { PostDetailScreen } from './social/PostDetailScreen';
import { StoryComposeScreen } from './social/StoryComposeScreen';
import { CreatorProfileScreen } from './social/CreatorProfileScreen';
import { UnifiedCalendarScreen } from './UnifiedCalendarScreen';
import PersonalCalendarScreen from './PersonalCalendarScreen';
import PersonalTimetableScreen from './PersonalTimetableScreen';
import PersonalImportScreen from './PersonalImportScreen';

import { useThemeMode } from '../state/theme';
import { useAppStackChrome } from '../components/AppTopBar';
import type { CampusActorRole } from '../data';

const Stack = createNativeStackNavigator<any, undefined>();

const HOME_ROUTE_ROLE_REQUIREMENTS: Record<string, CampusActorRole[]> = {
  TodayHome: ['student', 'teacher', 'staff', 'department', 'admin', 'school'],
  CampusSocialScreen: ['student', 'teacher', 'staff', 'department', 'admin', 'school'],
};

export function getHomeRouteRoleRequirements(routeName: string): CampusActorRole[] {
  return (
    HOME_ROUTE_ROLE_REQUIREMENTS[routeName] ?? [
      'student',
      'teacher',
      'staff',
      'department',
      'admin',
      'school',
    ]
  );
}

export function HomeStack() {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} initialRouteName="TodayHome" screenOptions={screenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="TodayHome"
        component={RoleAwareTodayScreen}
        options={{ title: 'Today', headerShown: false }}
      />
      <Stack.Screen
        name="StudentToday"
        component={StudentTodayScreen}
        options={{ title: '今日課程', headerShown: false }}
      />
      <Stack.Screen
        name="公告總覽"
        component={AnnouncementsListAiFirstScreen}
        options={{ title: '公告', headerShown: false }}
      />
      <Stack.Screen
        name="公告詳情"
        component={AnnouncementDetailAiFirstScreen}
        options={{ title: '公告詳情', headerShown: false }}
      />
      <Stack.Screen
        name="活動總覽"
        component={EventsListAiFirstScreen}
        options={{ title: '活動', headerShown: false }}
      />
      <Stack.Screen
        name="AIChat"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      <Stack.Screen
        name="活動詳情"
        component={EventDetailAiFirstScreen}
        options={{ title: '活動詳情', headerShown: false }}
      />
      <Stack.Screen
        name="CampusEventCalendarDraft"
        component={CampusEventCalendarDraftScreen}
        options={{ title: '新增行程', headerShown: false }}
      />
      <Stack.Screen
        name="CampusSocialScreen"
        component={CommunityScreen}
        options={{ title: '校園社群', headerShown: false }}
      />
      <Stack.Screen name="BoardDetail" component={BoardDetailScreen} options={{ title: '看板' }} />
      {/* Separate route keeps the general anonymous draft mounted and untouched. */}
      <Stack.Screen
        name="CreatorPostCompose"
        component={PostComposeScreen}
        options={{ title: '發表貼文' }}
      />
      <Stack.Screen name="PostCompose" component={PostComposeScreen} options={{ title: '發文' }} />
      <Stack.Screen
        name="StoryCompose"
        component={StoryComposeScreen}
        options={{ title: '發 Story' }}
      />
      <Stack.Screen name="PostDetail" component={PostDetailScreen} options={{ title: '貼文' }} />
      <Stack.Screen
        name="CreatorProfile"
        component={CreatorProfileScreen}
        options={{ title: '校園個人頁' }}
      />
      <Stack.Screen
        name="SmartCalendarScreen"
        component={UnifiedCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      {/* 行事曆的「個人」「課表」在今天分頁內切換，返回回到上一個範圍（課務分頁也註冊同一組畫面）。 */}
      <Stack.Screen
        name="PersonalCalendar"
        component={PersonalCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalTimetable"
        component={PersonalTimetableScreen}
        options={{ title: '我的課表', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalImport"
        component={PersonalImportScreen}
        options={{ title: '匯入我的資料', headerShown: false }}
      />
      <Stack.Screen
        name="AIAgentConsole"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
