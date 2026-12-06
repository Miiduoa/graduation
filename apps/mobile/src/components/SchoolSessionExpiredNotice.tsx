import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, View } from 'react-native';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { useAuth } from '../state/auth';
import { AppActionIcon } from '../ui/AppActionIcon';
import { theme, softShadowStyle } from '../ui/theme';

type SchoolAuth = Pick<ReturnType<typeof useAuth>, 'user' | 'tokenExpired' | 'signOut'>;

/**
 * 學校連線過期時說明原因。學校 session 過期會讓 App 立刻離開學校分頁、回到公開入口，
 * 所以這個提示必須掛在學校 session 守門之外；否則使用者只會看到畫面突然換掉。
 * 「稍後再說」只關閉提示，不清除過期狀態，學校資料維持鎖定，不會以過期憑證重新進入。
 */
export function SchoolSessionExpiredNotice({ auth }: { auth: SchoolAuth }) {
  const expired = auth.tokenExpired && !!auth.user && !auth.user.isAnonymous;
  const [dismissed, setDismissed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (expired) return;
    setDismissed(false);
    setFailed(false);
  }, [expired]);

  if (!expired || dismissed) return null;

  const signInAgain = async () => {
    setSigningOut(true);
    setFailed(false);
    try {
      await auth.signOut();
    } catch {
      setFailed(true);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setDismissed(true)}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.6)',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 24,
        }}
      >
        <View
          testID="school-session-expired"
          accessibilityViewIsModal
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.xl,
            padding: 28,
            width: '100%',
            maxWidth: 340,
            alignItems: 'center',
            borderWidth: 1,
            borderColor: theme.colors.border,
            ...softShadowStyle(theme.shadows.soft),
          }}
        >
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: theme.colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 16,
            }}
          >
            <AppActionIcon name="ic_session_expired_clock" size={32} />
          </View>
          <Text
            accessibilityRole="header"
            style={{
              color: theme.colors.text,
              fontSize: 18,
              fontWeight: '700',
              textAlign: 'center',
              marginBottom: 8,
            }}
          >
            {ACCOUNT_TERMS.schoolConnection}已過期
          </Text>
          <Text
            style={{
              color: theme.colors.muted,
              fontSize: 14,
              textAlign: 'center',
              lineHeight: 22,
              marginBottom: 24,
            }}
          >
            學校帳號的登入已過期，或已在其他裝置登入。課表、成績等學校資料已先鎖住，重新登入後即可繼續；
            {ACCOUNT_TERMS.platformAccount}與公開服務不受影響。
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, width: '100%' }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setDismissed(true)}
              style={({ pressed }) => ({
                flex: 1,
                paddingVertical: 13,
                borderRadius: theme.radius.md,
                backgroundColor: pressed ? theme.colors.surfaceInteractiveStrong : theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: 'center',
              })}
            >
              <Text style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14 }}>稍後再說</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重新登入學校帳號"
              accessibilityState={{ disabled: signingOut, busy: signingOut }}
              onPress={() => void signInAgain()}
              disabled={signingOut}
              style={({ pressed }) => ({
                flex: 1,
                paddingVertical: 13,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.accent,
                alignItems: 'center',
                opacity: signingOut || pressed ? 0.8 : 1,
              })}
            >
              {signingOut ? (
                <ActivityIndicator size="small" color={theme.colors.onAccent} />
              ) : (
                <Text style={{ color: theme.colors.onAccent, fontWeight: '700', fontSize: 14 }}>
                  重新登入
                </Text>
              )}
            </Pressable>
          </View>
          {failed ? (
            <Text
              accessibilityRole="alert"
              style={{ color: theme.colors.danger, fontSize: 12, textAlign: 'center', marginTop: 14 }}
            >
              沒有完成登出，請再按一次「重新登入」。
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
