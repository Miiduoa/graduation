import React, { useState } from 'react';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { UNIFIED_TABS } from '../services/permissions';
import { tabsWithMessages } from '../app/tabsWithMessages';
import {
  publicTabForShellTab,
  shellTabForPublicTab,
  type PublicTabParamList,
} from '../app/publicShell';
import { useShellTabMemory } from '../app/shellTabMemory';
import { ShellTabBar } from '../components/ShellTabBar';
import { TAB_BAR_SCROLL_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { PreAuthStack } from './PreAuthStack';

const Tab = createBottomTabNavigator<PublicTabParamList, undefined>();

/** 與學校殼層同一組分頁名稱與圖示；公開殼層不分角色，也不顯示學校訊息未讀數。 */
const PUBLIC_SHELL_TABS = tabsWithMessages(UNIFIED_TABS);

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
  return <PreAuthStack initialRouteName="Explore" />;
}
function PublicLearnStack() {
  return <PreAuthStack initialRouteName="PublicLearnHome" />;
}
function PublicConnectStack() {
  return <PreAuthStack initialRouteName="PublicConnectHome" />;
}
function PublicMeStack() {
  return <PreAuthStack initialRouteName="LoginLanding" />;
}

/**
 * 訪客與只登入 nuni 帳號時的五分頁殼層：今天｜探索｜課務｜交流｜我的。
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
      tabBar={(props) => <PublicTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: {
          backgroundColor: theme.colors.bg,
          paddingBottom: TAB_BAR_SCROLL_BOTTOM_PADDING,
        },
      }}
    >
      <Tab.Screen name="PublicToday" component={PublicTodayStack} />
      <Tab.Screen name="PublicExplore" component={PublicExploreStack} />
      <Tab.Screen name="PublicLearn" component={PublicLearnStack} />
      <Tab.Screen name="PublicConnect" component={PublicConnectStack} />
      <Tab.Screen name="PublicMe" component={PublicMeStack} />
    </Tab.Navigator>
  );
}
