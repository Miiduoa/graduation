import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import {
  ASSISTANT_WRITE_PERMISSION_DEFINITIONS,
  type AssistantWritePermissionKey,
  type AssistantWritePermissions,
} from '@campus/shared/src/assistantPermissions';
import { AIDetailScreen, AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { RowsSkeleton } from './campusServices/ServiceSkeletons';
import { LearnMore, StatusLine } from './detailParts';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { PlatformAssistantPermissions } from './PlatformAssistantPermissions';
import {
  loadAssistantWritePermissionsState,
  saveAssistantWritePermissions,
  type AssistantPermissionState,
} from '../services/assistantPermissions';

type Props = { navigation?: { goBack?: () => void } };

export function AssistantPermissionsScreen({ navigation }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const platform = useOptionalNuniSession();
  const scope = user?.uid ?? '';
  const active = useRef(scope);
  active.current = scope;
  const hasPlatformState =
    !!platform &&
    !!(platform.session || platform.loading || platform.pendingLogout || platform.error);
  return (
    <AIDetailScreen
      title="助理權限"
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      {!user && !hasPlatformState ? (
        <AICard title="請先登入">
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            登入後即可調整助理可執行的寫入動作。
          </Text>
        </AICard>
      ) : null}
      {hasPlatformState && platform ? <PlatformAssistantPermissions auth={platform} /> : null}
      {user ? (
        <AssistantPermissionsEditor
          key={scope}
          uid={user.uid}
          isScopeCurrent={() => active.current === scope}
        />
      ) : null}
    </AIDetailScreen>
  );
}

function AssistantPermissionsEditor({
  uid,
  isScopeCurrent,
}: {
  uid: string;
  isScopeCurrent: () => boolean;
}) {
  const haptics = useHaptics();
  const [state, setState] = useState<AssistantPermissionState | null>(null);
  const [busy, setBusy] = useState<'load' | 'save' | null>('load');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const current = () => mounted.current && isScopeCurrent();

  const load = async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    setBusy('load');
    setError('');
    try {
      const result = await loadAssistantWritePermissionsState(uid);
      if (current()) {
        setState(result);
        setDirty(false);
        setSaved(false);
        if (result.source === 'unavailable') {
          setError('無法讀取助理權限，已視為全部關閉，請再試一次。');
        }
      }
    } catch {
      if (current()) setError('無法讀取助理權限，請再試一次。');
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (key: AssistantWritePermissionKey, value: boolean) => {
    if (lock.current || !current() || !state || state.source === 'unavailable') return;
    haptics.selection();
    setState({
      ...state,
      permissions: { ...state.permissions, [key]: value },
    });
    setDirty(true);
    setSaved(false);
    setError('');
  };

  const save = async () => {
    if (lock.current || !current() || !state || state.source === 'unavailable') return;
    lock.current = true;
    setBusy('save');
    setError('');
    setSaved(false);
    try {
      await saveAssistantWritePermissions(uid, state.permissions);
      if (current()) {
        haptics.success();
        setSaved(true);
        setDirty(false);
        setState({ ...state, source: 'server' });
      }
    } catch {
      if (current()) {
        haptics.warning();
        setError('尚未確認設定已儲存，變更已保留在此頁。請重試儲存。');
      }
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
    }
  };

  const prefs: AssistantWritePermissions | undefined = state?.permissions;
  const disabled = !!busy || !prefs || state?.source === 'unavailable';
  const loadFailed = !busy && (!state || state.source === 'unavailable');

  return (
    <View>
      <AICard title="學校帳號的寫入動作">
        <View style={{ gap: theme.space.xs, marginBottom: theme.space.sm }}>
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            預設全部關閉；開啟後，助理每次仍須請你確認才會執行。
          </Text>
          <LearnMore topic="助理權限涵蓋範圍">
            <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
              涵蓋服務寫入、助理餐廳草稿下單，以及拆待辦／設提醒等個人待辦佇列；學餐頁一般下單不受「餐廳下單」開關影響。網頁與手機共用同一份設定。
            </Text>
          </LearnMore>
        </View>
        {busy === 'load' && !state ? (
          // The switches appear only once their real values are known.
          <RowsSkeleton label="正在讀取助理權限" rows={5} grouped={false} inset={false} />
        ) : (
          <View>
            {ASSISTANT_WRITE_PERMISSION_DEFINITIONS.map((row) => (
              <View
                key={row.key}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: theme.space.md,
                  minHeight: 56,
                  paddingVertical: theme.space.sm,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: aiTokens.border,
                }}
              >
                <View style={{ flex: 1, gap: theme.space.xxs }}>
                  <Text
                    style={{ ...theme.typography.body, color: aiTokens.text, fontWeight: '600' }}
                  >
                    {row.label}
                  </Text>
                  <Text style={{ ...theme.typography.footnote, color: aiTokens.muted }}>
                    {row.description}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={row.label}
                  value={prefs?.[row.key] ?? false}
                  disabled={disabled}
                  onValueChange={(value) => update(row.key, value)}
                  trackColor={{ false: aiTokens.border, true: aiTokens.ai }}
                />
              </View>
            ))}
          </View>
        )}
      </AICard>

      <View
        style={{
          marginHorizontal: aiTokens.space.md,
          marginBottom: theme.space.lg,
          gap: theme.space.md,
        }}
      >
        {error ? <StatusLine tone="danger">{error}</StatusLine> : null}
        {saved ? <StatusLine tone="success">助理權限已儲存。</StatusLine> : null}
        {dirty ? <StatusLine tone="muted">有尚未儲存的變更。</StatusLine> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          {loadFailed ? (
            <AIButton label="重新讀取" onPress={() => void load()} />
          ) : (
            <AIButton
              label={busy === 'save' ? '儲存中…' : '儲存助理權限'}
              disabled={disabled || !dirty}
              onPress={() => void save()}
            />
          )}
        </View>
      </View>
    </View>
  );
}

export default AssistantPermissionsScreen;
