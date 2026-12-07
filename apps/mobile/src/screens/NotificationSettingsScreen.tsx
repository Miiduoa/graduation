import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { AIDetailScreen, AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { CardListSkeleton } from './campusServices/ServiceSkeletons';
import { StatusLine } from './detailParts';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { AssignmentWatchEditor } from './AssignmentWatchEditor';
import { LectureWatchEditor } from './LectureWatchEditor';
import { AnnouncementTopicEditor } from './AnnouncementTopicEditor';
import {
  libraryDueWatchLabel,
  libraryDueWatchDescription,
  prepareNotificationPreferencesForSave,
  quietHoursTimeKeys,
  type QuietHoursTimeKey,
} from '@campus/shared/src/notifications';
import {
  type NotificationPreferences,
  type NotificationPreferenceState,
  type PushRegistrationResult,
  loadNotificationPreferencesState,
  saveNotificationPreferences,
  enablePushNotificationsForUser,
  openNotificationSettings,
} from '../services/notifications';

type BooleanKey = Exclude<keyof NotificationPreferences, 'quietHoursStart' | 'quietHoursEnd'>;
const categories: Array<{ key: BooleanKey; label: string }> = [
  { key: 'announcements', label: '公告通知' },
  { key: 'events', label: '活動通知' },
  { key: 'groups', label: '群組通知' },
  { key: 'assignments', label: '作業通知' },
  { key: 'grades', label: '成績通知' },
  { key: 'messages', label: '私訊通知' },
  { key: 'libraryDueWatch', label: libraryDueWatchLabel },
];
const pushMessages: Record<PushRegistrationResult['status'], string> = {
  enabled: '這台裝置已完成推播註冊。',
  denied: '系統通知權限已關閉，請到裝置設定開啟。',
  unsupported: '此裝置目前不支援推播註冊，請使用手機上的正式版本。',
  unconfigured: '此版本尚未完成推播服務設定，請待更新後重試。',
  unavailable: '暫時無法完成推播註冊，請再試一次。',
};

const quietHoursFields: Record<
  QuietHoursTimeKey,
  { label: string; accessibility: string; error: string }
> = {
  quietHoursStart: {
    label: '開始',
    accessibility: '免打擾開始時間',
    error: '請輸入完整的開始時間（24 小時制），例如 22:30。',
  },
  quietHoursEnd: {
    label: '結束',
    accessibility: '免打擾結束時間',
    error: '請輸入完整的結束時間（24 小時制），例如 08:00。',
  },
};

type Props = { navigation?: { goBack?: () => void } };

export function NotificationSettingsScreen({ navigation }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school, selectionReady, selection } = useSchool();
  const topicSchoolId = selectionReady ? selection.schoolId ?? '' : '';
  const scope = JSON.stringify([user?.uid, school.id, topicSchoolId]);
  const active = useRef(scope);
  active.current = scope;
  if (!user)
    return (
      <AIDetailScreen
        title="通知設定"
        onBack={() => navigation?.goBack?.()}
        bottomPadding={theme.space.xl}
      >
        <AICard title="請先登入">
          <Text style={{ color: aiTokens.muted }}>登入後即可調整通知設定。</Text>
        </AICard>
      </AIDetailScreen>
    );
  return (
    <NotificationEditor
      key={scope}
      navigation={navigation}
      uid={user.uid}
      schoolId={school.id}
      topicSchoolId={topicSchoolId}
      isScopeCurrent={() => active.current === scope}
    />
  );
}

function NotificationEditor({
  navigation,
  uid,
  schoolId,
  topicSchoolId,
  isScopeCurrent,
}: {
  navigation?: Props['navigation'];
  uid: string;
  schoolId: string;
  topicSchoolId: string;
  isScopeCurrent: () => boolean;
}) {
  const haptics = useHaptics();
  const [state, setState] = useState<NotificationPreferenceState | null>(null);
  const [busy, setBusy] = useState<'load' | 'save' | 'push' | null>('load');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState<'server' | 'local' | null>(null);
  const [push, setPush] = useState<PushRegistrationResult['status'] | null>(null);
  const [invalidTimes, setInvalidTimes] = useState<QuietHoursTimeKey[]>([]);
  const timeInputs = useRef<Record<QuietHoursTimeKey, TextInput | null>>({
    quietHoursStart: null,
    quietHoursEnd: null,
  });
  // The last loaded or acknowledged preferences; unfinished hidden times fall back to these.
  const baseline = useRef<NotificationPreferences | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  const current = () => mounted.current && isScopeCurrent();
  const scope = { schoolId, isCurrent: current };
  const load = async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    setBusy('load');
    setError('');
    try {
      const result = await loadNotificationPreferencesState(uid, scope);
      if (current()) {
        baseline.current = result.preferences;
        setState(result);
        setDirty(false);
        setSaved(null);
        setInvalidTimes([]);
      }
    } catch {
      if (current()) setError('無法讀取通知設定，請再試一次。');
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
    // A new keyed editor owns each account and school context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const update = <K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ): boolean => {
    if (lock.current || !current() || !state || state.source === 'unavailable') return false;
    setState({ ...state, preferences: { ...state.preferences, [key]: value } });
    setDirty(true);
    setSaved(null);
    setError('');
    if (key === 'quietHoursStart' || key === 'quietHoursEnd')
      setInvalidTimes((fields) => fields.filter((field) => field !== key));
    else if (key === 'enabled' || key === 'quietHoursEnabled') setInvalidTimes([]);
    return true;
  };
  const save = async () => {
    if (lock.current || !current() || !state || state.source === 'unavailable') return;
    const prepared = prepareNotificationPreferencesForSave(state.preferences, baseline.current);
    if (prepared.ok === false) {
      setInvalidTimes(prepared.invalidTimes);
      timeInputs.current[prepared.invalidTimes[0]]?.focus();
      return;
    }
    lock.current = true;
    setBusy('save');
    setError('');
    setSaved(null);
    setInvalidTimes([]);
    try {
      const watchEdited = state.pendingWatchEdit === true ||
        prepared.preferences.libraryDueWatch !== baseline.current?.libraryDueWatch;
      const result = await saveNotificationPreferences(uid, prepared.preferences, scope, watchEdited);
      if (current()) {
        const preferences = { ...prepared.preferences,
          libraryDueWatch: result.libraryDueWatch ?? prepared.preferences.libraryDueWatch };
        baseline.current = preferences;
        setSaved(result.status);
        setState({ preferences, source: result.status,
          ...(result.status === 'local' && watchEdited ? { pendingWatchEdit: true } : {}) });
        setDirty(false);
        // Success only for the server's acknowledgement; a device-only copy is unconfirmed.
        if (result.status === 'server') haptics.success();
        else haptics.warning();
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
  const enablePush = async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    setBusy('push');
    setPush(null);
    try {
      const result = await enablePushNotificationsForUser(uid, current);
      if (current()) {
        setPush(result.status);
        if (result.status === 'enabled') haptics.success();
        else haptics.warning();
      }
    } catch {
      if (current()) {
        haptics.warning();
        setPush('unavailable');
      }
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
    }
  };
  const prefs = state?.preferences;
  const disabled = !!busy || !prefs || state?.source === 'unavailable';
  const toggle = (key: BooleanKey, label: string, dependent = false) => (
    <View
      key={key}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.space.md,
        minHeight: 48,
        paddingVertical: theme.space.xs,
      }}
    >
      <Text style={{ ...theme.typography.body, color: aiTokens.text, flex: 1 }}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={prefs?.[key] ?? false}
        disabled={disabled || (dependent && !prefs?.enabled)}
        onValueChange={(value) => {
          if (update(key, value)) haptics.selection();
        }}
        trackColor={{ false: aiTokens.border, true: aiTokens.ai }}
      />
    </View>
  );
  const initialLoad = busy === 'load' && !state;
  return (
    <AIDetailScreen
      title="通知設定"
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard title="通知設定">
        <View style={{ gap: theme.space.md }}>
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            設定套用到這個帳號；系統通知權限要在每台裝置分別開啟。
          </Text>
          {error ? <StatusLine tone="danger">{error}</StatusLine> : null}
          {(!state || state.source === 'unavailable') && !busy ? (
            <>
              {error ? null : (
                <StatusLine tone="warning">尚未取得帳號的通知設定，讀取成功後才能修改。</StatusLine>
              )}
              <AIButton label="重新讀取" onPress={() => void load()} />
            </>
          ) : null}
          {state?.source === 'cache' && !dirty ? (
            <StatusLine tone="warning">
              目前顯示此裝置保留的設定，尚未確認伺服器的最新內容。
            </StatusLine>
          ) : null}
          {(state?.source === 'local' || saved === 'local') && !dirty ? (
            <StatusLine tone="warning">
              設定已保留在這台裝置，尚未確認伺服器已儲存。請連線後重試儲存。
            </StatusLine>
          ) : null}
          {saved === 'server' && !dirty ? (
            <StatusLine tone="success">設定已儲存至帳號。</StatusLine>
          ) : null}
          {dirty ? <StatusLine tone="muted">有尚未儲存的變更。</StatusLine> : null}
          {prefs ? toggle('enabled', '通知總開關') : null}
        </View>
      </AICard>
      {initialLoad ? (
        // Same cards as the loaded form, so nothing jumps when the settings arrive.
        <CardListSkeleton label="正在讀取通知設定" cards={2} lines={4} />
      ) : null}
      {prefs && state?.source !== 'unavailable' ? (
        <>
          <AICard title="通知類型">
            {categories.map(({ key, label }) => toggle(key, label, true))}
            <Text style={{ color: aiTokens.muted }}>{libraryDueWatchDescription}</Text>
          </AICard>
          <AICard title="免打擾">
            <View style={{ gap: theme.space.md }}>
              {toggle('quietHoursEnabled', '啟用免打擾', true)}
              <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
                使用台北時間（UTC+8），以 24 小時制設定。
              </Text>
              {quietHoursTimeKeys.map((key) => {
                const fieldError = invalidTimes.includes(key)
                  ? quietHoursFields[key].error
                  : undefined;
                return (
                  <View key={key} style={{ gap: theme.space.xs }}>
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.md }}
                    >
                      <Text style={{ ...theme.typography.body, color: aiTokens.text }}>
                        {quietHoursFields[key].label}
                      </Text>
                      <TextInput
                        ref={(node) => {
                          timeInputs.current[key] = node;
                        }}
                        accessibilityLabel={quietHoursFields[key].accessibility}
                        accessibilityHint={fieldError}
                        value={prefs[key]}
                        editable={!disabled && prefs.enabled && prefs.quietHoursEnabled}
                        onChangeText={(value) => update(key, value)}
                        placeholder="22:30"
                        placeholderTextColor={aiTokens.muted}
                        maxLength={5}
                        style={{
                          ...theme.typography.body,
                          fontVariant: ['tabular-nums'],
                          color: aiTokens.text,
                          borderColor: fieldError ? aiTokens.danger : aiTokens.border,
                          borderWidth: 1,
                          borderRadius: theme.radius.md,
                          paddingHorizontal: theme.space.md,
                          paddingVertical: 10,
                          minHeight: 44,
                          minWidth: 100,
                        }}
                      />
                    </View>
                    {fieldError ? <StatusLine tone="danger">{fieldError}</StatusLine> : null}
                  </View>
                );
              })}
            </View>
          </AICard>
          <View style={{ marginHorizontal: aiTokens.space.md, marginBottom: aiTokens.space.md }}>
            <AIButton
              label={
                busy === 'save'
                  ? '正在儲存…'
                  : error || state.source === 'local'
                    ? '重試儲存'
                    : '儲存設定'
              }
              disabled={disabled}
              onPress={() => void save()}
            />
          </View>
        </>
      ) : null}
      <AnnouncementTopicEditor uid={uid} schoolId={topicSchoolId} />
      <LectureWatchEditor schoolId={topicSchoolId} />
      <AssignmentWatchEditor schoolId={topicSchoolId} />
      <AICard title="這台裝置的推播">
        <View style={{ gap: theme.space.md }}>
          {push ? (
            <StatusLine tone={push === 'enabled' ? 'success' : 'warning'}>
              {pushMessages[push]}
            </StatusLine>
          ) : (
            <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
              開啟系統權限並註冊這台裝置，才能接收推播。
            </Text>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
            <AIButton
              label={busy === 'push' ? '正在設定…' : push ? '重新檢查推播' : '啟用推播通知'}
              disabled={!!busy}
              onPress={() => void enablePush()}
            />
            {push === 'denied' ? (
              <AIButton
                label="開啟系統設定"
                variant="ghost"
                disabled={!!busy}
                onPress={openNotificationSettings}
              />
            ) : null}
          </View>
        </View>
      </AICard>
    </AIDetailScreen>
  );
}
