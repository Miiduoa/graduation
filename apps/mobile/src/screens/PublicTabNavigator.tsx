import React, { useState } from 'react';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { UNIFIED_TABS } from '../services/permissions';
import {
  publicTabForShellTab,
  shellTabForPublicTab,
  type PublicTabParamList,
} from '../app/publicShell';
import { useShellTabMemory } from '../app/shellTabMemory';
import { NuniShell } from '../components/NuniShell';
import { ShellTabBar } from '../components/ShellTabBar';
import { theme } from '../ui/theme';
import { PreAuthStack } from './PreAuthStack';

const Tab = createBottomTabNavigator<PublicTabParamList, undefined>();

/** 與學校殼層同一組分頁名稱與圖示；公開殼層不分角色，也不顯示學校訊息未讀數。 */
const PUBLIC_SHELL_TABS = UNIFIED_TABS;

function PublicTabBar(props: BottomTabBarProps) {
  return (
    <ShellTabBar
      {...props}
      tabs={PUBLIC_SHELL_TABS}
      shellTabOf={shellTabForPublicTab}
      testIDPrefix="public-tab-"
    />
  );
}

function PublicTodayStack() {
  return <PreAuthStack initialRouteName="PublicTodayHome" />;
}
function PublicExploreStack() {
  return <PreAuthStack initialRouteName="CampusDirectory" />;
}
function PublicConnectStack() {
  return <PreAuthStack initialRouteName="PublicConnectHome" />;
}
function PublicAssistantStack() {
  return <PreAuthStack initialRouteName="AIChat" />;
}
function PublicLearnStack() {
  return <PreAuthStack initialRouteName="PublicLearnHome" />;
}
function PublicMeStack() {
  return <PreAuthStack initialRouteName="LoginLanding" />;
}

/**
 * 訪客與只登入 nuni 帳號時的五分頁殼層：今天｜課務｜校園｜交流｜我的。
 * 學校 session 就緒時 App 改掛學校殼層（SchoolSessionBoundary 守門不變），
 * 兩個殼層之間以 ShellTabMemory 保留目前分頁。
 */
export function PublicTabNavigator() {
  const memory = useShellTabMemory();
  // 只在掛載時決定起始分頁；之後由使用者切換或深層連結決定。
  const [initialTab] = useState(() => publicTabForShellTab(memory.initial()));
  return (
    <Tab.Navigator
      id={undefined}
      initialRouteName={initialTab}
      backBehavior="history"
      layout={({ children, state, navigation }) => {
        const current = state.routes[state.index];
        const asking =
          current.name === 'PublicAssistant' &&
          (getFocusedRouteNameFromRoute(current) ?? 'AIChat') === 'AIChat';
        return (
          <NuniShell
            guest
            asking={asking}
            onAsk={() => {
              if (!asking) navigation.navigate('PublicAssistant', { screen: 'AIChat', pop: true });
              else if (navigation.canGoBack()) navigation.goBack();
              else navigation.navigate('PublicToday');
            }}
            onNotifications={() =>
              navigation.navigate('PublicConnect', {
                screen: 'SchoolConnection',
                params: { feature: '通知' },
                initial: false,
                pop: true,
              })
            }
          >
            {children}
          </NuniShell>
        );
      }}
      tabBar={(props) => <PublicTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: {
          backgroundColor: theme.colors.bg,
        },
      }}
    >
      <Tab.Screen name="PublicToday" component={PublicTodayStack} />
      <Tab.Screen name="PublicLearn" component={PublicLearnStack} />
      <Tab.Screen name="PublicExplore" component={PublicExploreStack} />
      <Tab.Screen name="PublicConnect" component={PublicConnectStack} />
      <Tab.Screen name="PublicMe" component={PublicMeStack} />
      <Tab.Screen name="PublicAssistant" component={PublicAssistantStack} />
    </Tab.Navigator>
  );
}
