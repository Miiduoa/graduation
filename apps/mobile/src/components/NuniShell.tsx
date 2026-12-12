import React, { type ReactNode } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { AppTopBar } from './AppTopBar';

/** Consume the top inset once, above the navigator. The tab bar still owns the bottom inset. */
export function NuniShell({
  children,
  asking,
  onAsk,
  onNotifications,
  guest = false,
  unreadCount = 0,
}: {
  children: ReactNode;
  asking: boolean;
  onAsk: () => void;
  onNotifications: () => void;
  guest?: boolean;
  unreadCount?: number;
}) {
  const insets = useSafeAreaInsets();
  useThemeVersion();
  const bodyInsets = React.useMemo(() => ({ ...insets, top: 0 }), [insets]);
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <AppTopBar
        leading={asking ? 'back' : 'brand'}
        onBack={asking ? onAsk : undefined}
        onAsk={asking ? undefined : onAsk}
        onNotifications={onNotifications}
        unreadCount={guest ? 0 : unreadCount}
        askTestID={guest ? 'public-nuni-ask' : 'nuni-ask'}
        backLabel="關閉問 nuni"
        backTestID={guest ? 'public-nuni-ask' : 'nuni-ask'}
        notificationsTestID={guest ? 'public-nuni-notifications' : 'nuni-notifications'}
      />
      <SafeAreaInsetsContext.Provider value={bodyInsets}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  );
}
