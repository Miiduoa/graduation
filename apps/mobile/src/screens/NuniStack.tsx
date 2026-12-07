/**
 * NuniStack — 底部「nuni」分頁（對話首頁，預設分頁）
 *
 * - NuniHome：問候、膠囊輸入框（含語音模式）、三個建議。
 * - AIChat：與「今天」分頁同一個 CampusAssistantScreen；從 nuni 首頁開啟的對話留在這個分頁，
 *   返回即回到 nuni 首頁。HomeStack 的 AIChat 仍保留給既有呼叫端。
 */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import NuniHomeScreen from './NuniHomeScreen';
import { CampusAssistantScreen } from './CampusAssistantScreen';
import { useThemeMode } from '../state/theme';
import { createStackScreenOptions } from '../ui/navigationTheme';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Stack = createNativeStackNavigator<any, undefined>();

export function NuniStack() {
  useThemeMode();
  return (
    <Stack.Navigator
      id={undefined}
      initialRouteName="NuniHome"
      screenOptions={createStackScreenOptions()}
    >
      <Stack.Screen
        name="NuniHome"
        component={NuniHomeScreen}
        options={{ title: 'nuni', headerShown: false }}
      />
      <Stack.Screen
        name="AIChat"
        component={CampusAssistantScreen}
        options={{ title: '校園助理', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
