/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AssistantHomeScreen } from './AssistantHomeScreen';
import { AssistantAwarenessScreen, AssistantMemoryScreen } from './AssistantAccountScreens';
import { MapStack } from './MapStack';
import { useThemeMode } from '../state/theme';
import { useStackScreenOptions } from '../ui/navigationTheme';

const Stack = createNativeStackNavigator<any, undefined>();

/**
 * 助理分頁（2026-12 分頁收斂：今天｜助理｜課務｜我的）。
 * 首頁是校園助理對話；校園探索以巢狀 MapStack 保留在助理之下，
 * 由助理開啟，route key 與深層連結維持不變。
 */
export function AssistantStack() {
  useThemeMode();
  const screenOptions = useStackScreenOptions();

  return (
    <Stack.Navigator id={undefined} initialRouteName="AIChat" screenOptions={screenOptions}>
      <Stack.Screen
        name="AIChat"
        component={AssistantHomeScreen}
        options={{ title: 'nuni', headerShown: false }}
      />
      <Stack.Screen name="AssistantAwareness" component={AssistantAwarenessScreen} options={{ headerShown: false }} />
      <Stack.Screen name="AssistantMemory" component={AssistantMemoryScreen} options={{ headerShown: false }} />
      <Stack.Screen
        name="校園"
        component={MapStack}
        options={{ title: '校園', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
