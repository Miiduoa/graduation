/* eslint-disable */
/**
 * 學業總覽 — Academic Screen (role router, R726/R727)
 *
 * 整合學業相關功能：學業分析 | 課內成績簿(教師) | 學習分析(教師/管理)
 * 根據使用者角色自動顯示可用的 tab。
 */
import React, { useState, useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../ui/theme';
import { useThemeMode } from '../state/theme';
import { usePermissions } from '../hooks/usePermissions';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { PageTitle, SegmentedTabs, StatePanel } from '../ui/kit';

import { CourseGradebookScreen } from './CourseGradebookScreen';
import { LearningAnalyticsScreen } from './LearningAnalyticsScreen';
import { AcademicInsightsScreen } from './AcademicInsightsScreen';

type TabKey = 'gradebook' | 'analytics' | 'insights';

interface TabDef {
  key: TabKey;
  label: string;
}

// 「成績」分頁（舊版 GradesScreen）已於 2026-12 移除；成績改由 GradesAiFirstScreen（M24）提供。
// 成績唯一入口改為 LearnStack 的 Grades 路由（GradesAiFirstScreen）。
const ALL_TABS: TabDef[] = [
  { key: 'insights', label: '學業分析' },
  { key: 'gradebook', label: '課內成績簿' },
  { key: 'analytics', label: '學習分析' },
];

/** R727: the current work identity may not open 學業總覽 (permission, not an error). */
export function AcademicAccessDenied() {
  useThemeMode();
  // The guarded route hides the stack header, so this panel must carry its own way out.
  const navigation = React.useContext(NavigationContext) as
    | {
        canGoBack?: () => boolean;
        goBack?: () => void;
        navigate?: (route: string, params?: Record<string, unknown>) => void;
      }
    | undefined;
  const { can } = usePermissions();
  const leave = () => {
    if (navigation?.canGoBack?.()) navigation.goBack?.();
    else navigation?.navigate?.('LearnHome');
  };
  const catalog = can('courses.catalog');
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.bg,
        padding: theme.layout.screenHorizontalPadding,
        justifyContent: 'center',
      }}
    >
      <StatePanel
        kind="unavailable"
        title="此身分無法開啟學業總覽"
        message="目前工作身分尚未獲授權使用學業總覽。"
        primaryAction={
          catalog
            ? { label: '開啟課綱查詢', onPress: () => navigation?.navigate?.('CourseCatalog') }
            : { label: '返回', onPress: leave }
        }
        secondaryAction={catalog ? { label: '返回', onPress: leave } : undefined}
        testID="academic-access-denied"
      />
    </View>
  );
}

export function AcademicScreen(props: Record<string, unknown>) {
  useThemeMode();
  const insets = useSafeAreaInsets();
  const topBar = useAppTopBarPresent();
  const { can } = usePermissions();

  const tabs = useMemo(() => {
    const out: TabDef[] = [];
    if (can('courses.view')) {
      out.push(ALL_TABS[0]);
    }
    if (can('courses.grade')) {
      out.push(ALL_TABS[1]);
    }
    if (can('admin.analytics') || can('courses.manage')) {
      out.push(ALL_TABS[2]);
    }
    return out;
  }, [can]);

  const [activeTab, setActiveTab] = useState<TabKey>('insights');

  const route = (props as any)?.route;
  const initialTab = route?.params?.initialTab as TabKey | undefined;
  useEffect(() => {
    if (tabs.length === 0) return;
    if (!tabs.some((t) => t.key === activeTab)) {
      setActiveTab(tabs[0].key);
    }
  }, [tabs, activeTab]);

  useEffect(() => {
    if (initialTab && tabs.some((t) => t.key === initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab, tabs]);

  if (tabs.length === 0) {
    return <AcademicAccessDenied />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <View
        style={{
          paddingTop: (topBar ? 0 : insets.top) + 20,
          paddingBottom: 12,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          gap: 16,
          backgroundColor: theme.colors.bg,
        }}
      >
        <PageTitle title="學業總覽" />
        {tabs.length > 1 ? (
          <SegmentedTabs
            tabs={tabs.map((tab) => ({ id: tab.key, label: tab.label }))}
            selected={activeTab}
            onSelect={(id) => setActiveTab(id as TabKey)}
            accessibilityLabel="學業總覽分頁"
            testID="academic-tabs"
          />
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        {activeTab === 'insights' && <AcademicInsightsScreen />}
        {activeTab === 'gradebook' && <CourseGradebookScreen {...props} />}
        {activeTab === 'analytics' && <LearningAnalyticsScreen {...props} />}
      </View>
    </View>
  );
}

export default AcademicScreen;
