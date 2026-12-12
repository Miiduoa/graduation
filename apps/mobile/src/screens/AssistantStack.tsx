/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AssistantHomeScreen } from './AssistantHomeScreen';
import { AssistantAwarenessScreen, AssistantMemoryScreen } from './AssistantAccountScreens';
import { MapStack } from './MapStack';
import { useThemeMode } from '../state/theme';
import { useStackScreenOptions } from '../ui/navigationTheme';

const Stack = createNativeStackNavigator<any, undefined>();

/** 問 nuni 的對話與帳號工具。保留校園舊路由供尚未切換的導覽容器使用。 */
export function AssistantStack({ navigation }: {
  navigation?: { getState: () => { routeNames: readonly string[] } };
} = {}) {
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
