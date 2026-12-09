import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { rootNavigateNested } from '../../app/rootNavigation';
import {
  buddyContactAccess,
  buddyContactFailureMessage,
  resolveBuddyChatRoute,
} from '../../services/studyBuddyContact';
import type { BuddyMatch } from '../../services/studyBuddyEngine';
import { useAuth } from '../../state/auth';
import { useSchool } from '../../state/school';
import { Button } from '../../ui/components';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { useCampusSocialStackNav } from '../social/CampusSocialNavContext';

/** 私訊服務沒有回應時改成可重試的失敗，不讓按鈕一直停在載入中。 */
const OPEN_TIMEOUT_MS = 20000;

type Attempt =
  | { scope: string; status: 'loading' }
  | { scope: string; status: 'error'; message: string };

/**
 * 學伴卡片上的「聯絡學伴」。先向私訊服務確認，確認後直接進入對話畫面；
 * 配對資料沒有對應的 App 帳號時停用並說明原因。
 */
export function BuddyContactButton({ match }: { match: BuddyMatch }) {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const stackNav = useCampusSocialStackNav();
  const access = buddyContactAccess(match, { uid: auth.user?.uid, schoolId: school?.id });
  const scope = access.allowed
    ? `${access.peer.viewerUid}:${access.peer.schoolId}:${access.peer.peerUid}`
    : '';
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const request = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    const pending = request.current;
    if (!pending) return;
    request.current = null;
    pending.abort();
    setAttempt(null);
  }, []);

  // 換帳號、換學校、換對象或離開學伴分頁後，進行中的確認不再有效。
  useEffect(() => cancel, [scope, cancel]);
  // 切到其他畫面後，遲到的回應不應該再把人帶進對話。
  useEffect(() => stackNav?.addListener('blur', cancel), [stackNav, cancel]);

  const open = async () => {
    if (!access.allowed || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(() => controller.abort(), OPEN_TIMEOUT_MS);
    setAttempt({ scope, status: 'loading' });
    try {
      const route = await resolveBuddyChatRoute(access.peer, controller.signal);
      if (request.current !== controller) return;
      setAttempt(null);
      rootNavigateNested('訊息', 'Chat', route);
    } catch (error) {
      if (request.current !== controller) return;
      setAttempt({ scope, status: 'error', message: buddyContactFailureMessage(error) });
    } finally {
      clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  };

  const current = attempt?.scope === scope ? attempt : null;
  const loading = current?.status === 'loading';
  const failure = current?.status === 'error' ? current.message : null;
  const blocked = access.allowed === false ? access.reason : null;
  const notice = blocked ?? failure;

  return (
    <View style={s.wrap}>
      <Button
        text={loading ? '正在開啟對話…' : failure ? '再試一次' : '聯絡學伴'}
        accessibilityLabel={`${failure ? '再試一次，' : ''}聯絡學伴 ${match.displayName}`}
        kind="primary"
        icon="chatbubbles-outline"
        fullWidth
        disabled={blocked !== null}
        loading={loading}
        onPress={open}
      />
      {notice ? (
        <Text
          accessibilityRole={failure ? 'alert' : undefined}
          accessibilityLiveRegion={failure ? 'polite' : 'none'}
          style={[s.notice, !!failure && s.failure]}
        >
          {notice}
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    wrap: { marginTop: theme.space.md, gap: theme.space.xs },
    notice: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary },
    failure: { color: theme.colors.danger },
  });
