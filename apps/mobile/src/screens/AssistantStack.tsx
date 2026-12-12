/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CampusAssistantScreen } from './CampusAssistantScreen';
import { useThemeMode } from '../state/theme';
import { useAppStackChrome } from '../components/AppTopBar';

const Stack = createNativeStackNavigator<any, undefined>();

/**
 * 助理（Figma 2026-12：M15 問 nuni）。
 * 不在分頁列上：由每個畫面頂部列的「問 nuni」開啟，route key「助理」與
 * campus://assistant 深層連結維持不變。校園服務回到「校園」分頁（MapStack）。
 */
export function AssistantStack() {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} initialRouteName="AIChat" screenOptions={screenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="AIChat"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      {/* M19 任務紀錄 / M18 執行結果：由「接續上次的任務」「最近的任務」開啟。 */}
      <Stack.Screen
        name="AssistantTaskLog"
        getComponent={() => require('./assistant/AssistantTaskLogScreen').AssistantTaskLogScreen}
        options={{ title: '任務紀錄', headerShown: false }}
      />
      <Stack.Screen
        name="AssistantExecutionResult"
        getComponent={() =>
          require('./assistant/AssistantExecutionResultScreen').AssistantExecutionResultScreen
        }
        options={{ title: '執行結果', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
