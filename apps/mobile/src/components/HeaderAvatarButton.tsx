/**
 * HeaderAvatarButton — 在各 Tab 主畫面左上角顯示的頭像按鈕
 * ═══════════════════════════════════════════════════════════════════════
 * 點擊 → 學校殼層開啟 HeaderDrawer；公開殼層沒有抽屜，改切到「我的」分頁（帳號與登入）。
 */
import React from 'react';
import { Pressable, View, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useAuth } from '../state/auth';
import { useOptionalNotifications } from '../state/notifications';
import { headerDrawer, useHeaderDrawerAvailable } from './HeaderDrawer';
import { isPublicNavigationReady, publicNavigationRef } from '../app/publicNavigation';
import { theme } from '../ui/theme';

export interface HeaderAvatarButtonProps {
  size?: number;
}

export function HeaderAvatarButton({ size = 36 }: HeaderAvatarButtonProps) {
  useThemeVersion();
  const auth = useAuth();
  const notifs = useOptionalNotifications();
  const drawerAvailable = useHeaderDrawerAvailable();
  const onPress = () => {
    if (drawerAvailable) headerDrawer.open();
    else if (
      isPublicNavigationReady() &&
      publicNavigationRef.getRootState()?.routeNames.includes('PublicMe')
    )
      publicNavigationRef.navigate('PublicMe');
  };
  const initial = (auth.profile?.displayName ?? auth.user?.email ?? '訪')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <Pressable
      testID="header-avatar-button"
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={drawerAvailable ? '開啟個人選單' : '前往我的'}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View>
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            width: size,
            height: size,
            borderRadius: size / 2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {auth.user ? (
            <Text
              style={{
                color: theme.colors.text,
                fontSize: size * 0.45,
                fontWeight: '700',
              }}
            >
              {initial}
            </Text>
          ) : (
            <Ionicons name="person-outline" size={size * 0.5} color={theme.colors.text} />
          )}
        </View>
        {/* 紅點：未讀通知 */}
        {(notifs?.unreadCount ?? 0) > 0 ? (
          <View
            style={{
              position: 'absolute',
              top: -2,
              right: -2,
              minWidth: 18,
              height: 18,
              paddingHorizontal: 4,
              borderRadius: 9,
              backgroundColor: theme.colors.danger,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 2,
              borderColor: theme.colors.bg,
            }}
          >
            <Text style={{ color: theme.colors.onDanger, fontSize: 11, fontWeight: '700' }}>
              {notifs && notifs.unreadCount > 9 ? '9+' : notifs?.unreadCount}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export default HeaderAvatarButton;
