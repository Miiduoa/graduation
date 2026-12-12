/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CreditAuditScreen } from './CreditAuditScreen';
import { CreditAuditInputScreen } from './CreditAuditInputScreen';
import CreditSummaryScreen from './CreditSummaryScreen';
import CreditPlanningScreen from './CreditPlanningScreen';
import CreditTranscriptReviewScreen from './CreditTranscriptReviewScreen';
import { useAppStackChrome } from '../components/AppTopBar';
import { useThemeMode } from '../state/theme';

const Stack = createNativeStackNavigator<any, undefined>();

export function CreditAuditStack() {
  useThemeMode();
  // 掛在課務堆疊內的子堆疊：由這裡提供頂部列（首頁即顯示返回），課務堆疊不再為它加一次。
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} screenOptions={screenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="CreditAudit"
        component={CreditSummaryScreen}
        options={{ title: '學分試算', headerShown: false }}
      />
      <Stack.Screen
        name="CreditAuditLegacy"
        component={CreditAuditScreen}
        options={{ title: '完整學分試算' }}
      />
      <Stack.Screen
        name="CreditAuditInput"
        component={CreditAuditInputScreen}
        options={{ title: '新增修課' }}
      />
      <Stack.Screen
        name="CreditPlanning"
        component={CreditPlanningScreen}
        options={{ title: '未來學分規劃', headerShown: false }}
      />
      <Stack.Screen
        name="CreditTranscriptReview"
        component={CreditTranscriptReviewScreen}
        options={{ title: '已修學分核對', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
