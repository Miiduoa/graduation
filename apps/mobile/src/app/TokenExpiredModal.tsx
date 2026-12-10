import React, { useState } from 'react';
import { Modal, Text, View } from 'react-native';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useAuth } from '../state/auth';
import { AppActionIcon } from '../ui/AppActionIcon';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { softShadowStyle, theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

/**
 * Shown when the school session can no longer be refreshed. The primary action
 * signs out (the only way to get a fresh session) and says so; the secondary keeps
 * browsing what is already on this device.
 */
export function TokenExpiredModal() {
  useThemeVersion();
  const auth = useAuth();
  const reducedMotion = useReducedMotion();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleSignOut = async () => {
    setIsLoggingOut(true);
    try {
      await auth.signOut();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleDismiss = () => {
    auth.clearTokenError();
  };

  if (!auth.tokenExpired) return null;

  return (
    <Modal
      visible={auth.tokenExpired}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={handleDismiss}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.overlay,
          justifyContent: 'center',
          alignItems: 'center',
          padding: theme.space.lg,
        }}
      >
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.xl,
            padding: theme.space.lg,
            width: '100%',
            maxWidth: 360,
            alignItems: 'center',
            borderWidth: 1,
            borderColor: theme.colors.border,
            ...softShadowStyle(theme.shadows.soft),
          }}
        >
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{
              width: 52,
              height: 52,
              borderRadius: theme.radius.lg,
              backgroundColor: theme.colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: theme.space.md,
            }}
          >
            <AppActionIcon
              name="ic_session_expired_clock"
              size={26}
              fallback="ionicon"
              color={theme.colors.danger}
            />
          </View>

          <Text
            accessibilityRole="header"
            style={{
              ...theme.typography.headline,
              color: theme.colors.text,
              textAlign: 'center',
              marginBottom: theme.space.sm,
            }}
          >
            登入狀態已過期
          </Text>

          <Text
            style={{
              ...theme.typography.subhead,
              lineHeight: 21,
              color: theme.colors.textSecondary,
              textAlign: 'center',
              marginBottom: theme.space.lg,
            }}
          >
            登入已過期，或帳號已在其他裝置登入。登出後重新登入，才能繼續同步資料。
          </Text>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, width: '100%' }}>
            <ActionPressable
              onPress={handleDismiss}
              accessibilityRole="button"
              style={({ pressed }) => ({
                flexGrow: 1,
                flexBasis: 120,
                minHeight: 44,
                paddingVertical: 12,
                paddingHorizontal: theme.space.md,
                borderRadius: theme.radius.md,
                backgroundColor: pressed
                  ? theme.colors.surfaceInteractiveStrong
                  : theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: 'center',
                justifyContent: 'center',
              })}
            >
              <Text
                style={{ ...theme.typography.headline, fontSize: 15, color: theme.colors.text }}
              >
                離線繼續
              </Text>
            </ActionPressable>

            <ActionPressable
              onPress={handleSignOut}
              disabled={isLoggingOut}
              accessibilityRole="button"
              accessibilityState={{ disabled: isLoggingOut, busy: isLoggingOut }}
              style={({ pressed }) => ({
                flexGrow: 1,
                flexBasis: 120,
                minHeight: 44,
                paddingVertical: 12,
                paddingHorizontal: theme.space.md,
                borderRadius: theme.radius.md,
                backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: isLoggingOut ? 0.8 : 1,
              })}
            >
              <Text
                style={{ ...theme.typography.headline, fontSize: 15, color: theme.colors.onAccent }}
              >
                {isLoggingOut ? '正在登出…' : '登出並重新登入'}
              </Text>
            </ActionPressable>
          </View>

          <Text
            style={{
              ...theme.typography.caption1,
              color: theme.colors.muted,
              textAlign: 'center',
              marginTop: theme.space.md,
            }}
          >
            離線繼續時，只能查看這台裝置上已有的資料。
          </Text>
        </View>
      </View>
    </Modal>
  );
}
