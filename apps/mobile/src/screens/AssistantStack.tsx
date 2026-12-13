/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AssistantHomeScreen } from './AssistantHomeScreen';
import { AssistantAwarenessScreen, AssistantMemoryScreen } from './AssistantAccountScreens';
import { MapStack } from './MapStack';
import { useThemeMode } from '../state/theme';
import { useAppStackChrome } from '../components/AppTopBar';

const Stack = createNativeStackNavigator<any, undefined>();

/**
 * 問 nuni 的對話與帳號工具（Figma 2026-12：M15 問 nuni）。
 * 不在分頁列上：由每個畫面頂部列的「問 nuni」開啟，route key「助理」與
 * campus://assistant 深層連結維持不變。保留校園舊路由供尚未切換的導覽容器使用。
 */
export function AssistantStack({ navigation }: {
  navigation?: { getState: () => { routeNames: readonly string[] } };
} = {}) {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} initialRouteName="AIChat" screenOptions={screenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="AIChat"
        component={AssistantHomeScreen}
        options={{ title: 'nuni', headerShown: false }}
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
      <Stack.Screen name="AssistantAwareness" component={AssistantAwarenessScreen} options={{ headerShown: false }} />
      <Stack.Screen name="AssistantMemory" component={AssistantMemoryScreen} options={{ headerShown: false }} />
      {/* 新分頁已註冊時，不讓相同名稱的舊堆疊攔截跨分頁導覽。 */}
      {!navigation?.getState().routeNames.includes('校園') && (
        <Stack.Screen
          name="校園"
          component={MapStack}
          options={{ title: '校園', headerShown: false }}
        />
      )}
    </Stack.Navigator>
  );
}
