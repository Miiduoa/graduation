import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../state/auth';
import { subscribeToNetworkStatus, type NetworkStatus } from '../services/offline';
import { theme } from '../ui/theme';

function isOnline(status: NetworkStatus): boolean {
  return status.isConnected && status.isInternetReachable !== false;
}

/**
 * 已登入學校帳號，但讀不到帳號資料（常見於離線冷啟動）。
 * 不知道帳號屬於哪所學校前，學校內容不開啟，也不把使用者當成訪客；
 * 網路恢復或 App 回到前景時自動再讀一次，也可以手動重試或登出。
 */
export function SchoolProfileUnavailable() {
  const auth = useAuth();
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const mountedRef = useRef(true);
  const retryingRef = useRef(false);
  const refreshProfileRef = useRef(auth.refreshProfile);
  refreshProfileRef.current = auth.refreshProfile;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retry = useCallback(async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      // 讀取失敗時帳號層會保留錯誤，這個畫面會繼續顯示。
      await refreshProfileRef.current();
    } catch (error) {
      console.warn('[SchoolProfileUnavailable] Retry failed:', error);
    } finally {
      retryingRef.current = false;
      if (mountedRef.current) setRetrying(false);
    }
  }, []);

  useEffect(() => {
    let previous: NetworkStatus | null = null;
    const unsubscribeNetwork = subscribeToNetworkStatus((status) => {
      const wasOnline = previous ? isOnline(previous) : null;
      previous = status;
      // 只在「從未連線變成連線」時重試；剛顯示時已在線就不自動重試，避免反覆讀取。
      if (wasOnline === false && isOnline(status)) void retry();
    });
    let appState = AppState.currentState;
    const appStateSubscription = AppState.addEventListener('change', (next) => {
      const cameBack = appState !== 'active' && next === 'active';
      appState = next;
      if (cameBack) void retry();
    });
    return () => {
      unsubscribeNetwork();
      appStateSubscription.remove();
    };
  }, [retry]);

  const signOut = async () => {
    setSigningOut(true);
    try {
      await auth.signOutWithWarning();
    } finally {
      if (mountedRef.current) setSigningOut(false);
    }
  };

  const busy = retrying || auth.profileLoading;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <SafeAreaView
        testID="school-profile-unavailable"
        style={{ flex: 1, justifyContent: 'center', padding: 24 }}
      >
        <Text
          accessibilityRole="header"
          style={{
            color: theme.colors.text,
            fontSize: 20,
            fontWeight: '700',
            textAlign: 'center',
            marginBottom: 12,
          }}
        >
          讀不到你的學校資料
        </Text>
        <Text
          style={{
            color: theme.colors.muted,
            fontSize: 14,
            lineHeight: 22,
            textAlign: 'center',
            marginBottom: 8,
          }}
        >
          你仍登入著學校帳號，但目前讀不到帳號資料，課表、成績等學校內容先不開啟。請確認網路連線後重試；網路恢復或回到 App 時也會自動再試一次。
        </Text>
        {auth.profileError ? (
          <Text
            accessibilityRole="alert"
            style={{
              color: theme.colors.muted,
              fontSize: 13,
              lineHeight: 20,
              textAlign: 'center',
              marginBottom: 24,
            }}
          >
            {auth.profileError}
          </Text>
        ) : (
          <View style={{ height: 16 }} />
        )}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="登出學校帳號"
            accessibilityState={{ disabled: signingOut, busy: signingOut }}
            disabled={signingOut}
            onPress={() => void signOut()}
            style={({ pressed }) => ({
              flex: 1,
              paddingVertical: 13,
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.surfaceInteractiveStrong : theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
              alignItems: 'center',
              opacity: signingOut ? 0.8 : 1,
            })}
          >
            <Text style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14 }}>登出</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新讀取學校資料"
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={() => void retry()}
            style={({ pressed }) => ({
              flex: 1,
              paddingVertical: 13,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.accent,
              alignItems: 'center',
              opacity: busy || pressed ? 0.8 : 1,
            })}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.colors.onAccent} />
            ) : (
              <Text style={{ color: theme.colors.onAccent, fontWeight: '700', fontSize: 14 }}>重試</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}
