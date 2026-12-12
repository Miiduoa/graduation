import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { AGENT_INSIGHT_GROUPS } from '@campus/shared/src/agentInsights';
import type { AgentMindSettings } from '@campus/shared/src/agentMind';
import { agentWhen } from '@campus/shared/src/agentPerception';
import {
  agentReminderCancelLabel,
  agentReminderRepeatLabel,
  agentReminderTextAt,
  upcomingAgentReminders,
} from '@campus/shared/src/agentReminders';
import { describeAgentWatch } from '@campus/shared/src/agentWatch';
import type { AgentNotificationPermission } from '../../services/agentPerception/types';
import { useOptionalAgentPerception, type AgentPerceptionValue } from '../../state/agentPerceptionContext';
import { AIChip } from '../../ui/aiFirst';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { DisclosureChevron } from '../DisclosureChevron';
import { agentCoverageReachText, agentCoverageStatusText } from './AgentNoticedCard';

const LEAD_MINUTES = [5, 10, 15, 20, 30, 45, 60];
const MEMORY_LABELS = { preference: '偏好', goal: '目標', note: '筆記' } as const;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function memoryScopeKey(value: AgentPerceptionValue | null): string | null {
  if (!value?.ready || !value.state || !value.identity) return null;
  const { owner, schoolId, kind, firebaseUid, platformAccountId } = value.identity;
  return JSON.stringify([owner, schoolId, kind, firebaseUid, platformAccountId]);
}

export const AGENT_SETTINGS_TITLE = '留意與通知設定';
/**
 * Only the school sign-out wipes it (auth.tsx clears every owner's scoped storage); signing out of
 * a nuni account leaves that account's copy on the phone, out of everyone else's reach. So the
 * copy names the one sign-out that clears it and the control that clears it at any other time.
 */
export const AGENT_SETTINGS_PRIVACY =
  '資料只保存在這支手機本機。登出學校帳號時會一併清除；其他時候可以用最下方的「清除這台裝置的留意紀錄」。';

type Styles = ReturnType<typeof createStyles>;
type QuietEnd = 'start' | 'end';

function refusal(result: AgentNotificationPermission): string {
  return result === 'granted'
    ? ''
    : result === 'denied'
      ? '手機沒有允許 nuni 發通知，所以系統通知維持關閉。可以到手機的設定允許通知後再試。'
      : '尚未允許通知，系統通知維持關閉。';
}

function ToggleRow({
  s,
  label,
  hint,
  value,
  disabled = false,
  onChange,
}: {
  s: Styles;
  label: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <ActionPressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[s.toggleRow, disabled && s.disabled]}
    >
      <View style={s.rowText}>
        <Text style={s.rowTitle}>{label}</Text>
      </View>
      <View accessible={false} accessibilityElementsHidden aria-hidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Switch
          accessible={false}
          value={value}
          disabled={disabled}
          trackColor={{ false: theme.colors.border, true: theme.colors.accent }}
        />
      </View>
    </ActionPressable>
  );
}

function TextButton({
  s,
  label,
  accessibilityLabel,
  onPress,
  danger = false,
}: {
  s: Styles;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [s.textButton, pressed && s.pressed]}
    >
      <Text style={[s.textButtonLabel, danger && s.danger]}>{label}</Text>
    </ActionPressable>
  );
}

function Group({
  s,
  title,
  count,
  initiallyOpen = false,
  children,
}: {
  s: Styles;
  title: string;
  count?: string;
  initiallyOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={s.group}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={count ? `${title}，${count}` : title}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={s.groupHead}
      >
        <Text style={s.groupTitle}>{title}</Text>
        <View style={s.groupHeadMeta}>
          <DisclosureChevron expanded={open} color={theme.colors.textSecondary} size={16} />
        </View>
      </ActionPressable>
      {open ? <View style={s.groupBody}>{children}</View> : null}
    </View>
  );
}

/**
 * The switches for what nuni notices on THIS phone, and everything it holds here: what it was told
 * to remember, to watch and to remind. Port of apps/web AgentPerceptionSettings.tsx; nothing here
 * is sent anywhere. Renders nothing where the provider is not mounted or has not looked yet.
 */
export function AgentPerceptionSettingsSection({ showTitle = true }: { showTitle?: boolean } = {}) {
  const s = useThemeStyleSheet(createStyles);
  const perception = useOptionalAgentPerception();
  const [notice, setNotice] = useState('');
  const [leadOpen, setLeadOpen] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<QuietEnd, string>>>({});
  const [invalid, setInvalid] = useState<QuietEnd[]>([]);
  const currentPerception = useRef(perception);
  currentPerception.current = perception;
  const key = memoryScopeKey(perception);
  const scope = useRef({ key });
  if (scope.current.key !== key) scope.current = { key };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  if (!perception?.ready || !perception.state) return null;
  const { state, now } = perception;
  const settings = state.settings;
  const reminders = upcomingAgentReminders(state.reminders, now);
  const permission = perception.notificationPermission;
  const off = !settings.enabled;
  const update = (patch: Partial<AgentMindSettings>) => perception.updateSettings(patch);

  const confirmForgetAll = () => {
    const requested = scope.current;
    if (!requested.key || !state.memories.length) return;
    let settled = false;
    Alert.alert(
      '忘記所有記得的事？',
      '將清除這台裝置記得的事。提醒與留意項目會保留。',
      [
        { text: '保留記憶', style: 'cancel', onPress: () => { settled = true; } },
        {
          text: '全部忘記', style: 'destructive', onPress: () => {
            if (settled) return;
            settled = true;
            const active = currentPerception.current;
            if (!mounted.current || scope.current !== requested || memoryScopeKey(active) !== requested.key) return;
            active?.forget('all');
          },
        },
      ],
      { cancelable: true, onDismiss: () => { settled = true; } },
    );
  };

  const editQuiet = (end: QuietEnd, text: string) => {
    const value = text.trim();
    if (CLOCK.test(value)) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[end];
        return next;
      });
      setInvalid((current) => current.filter((item) => item !== end));
      update({ quiet: { ...settings.quiet, [end]: value } });
      return;
    }
    setDrafts((current) => ({ ...current, [end]: text }));
    // A time still being typed is not an error yet; a complete-looking one that is not a time is.
    if (value.length >= 5)
      setInvalid((current) => (current.includes(end) ? current : [...current, end]));
    else setInvalid((current) => current.filter((item) => item !== end));
  };
  const leaveQuiet = (end: QuietEnd) => {
    if (drafts[end] === undefined) return;
    setInvalid((current) => (current.includes(end) ? current : [...current, end]));
  };

  const confirmErase = () => {
    Alert.alert(
      '清除這台裝置的留意紀錄？',
      '會清除這支手機上 nuni 整理的內容、記得的事、留意與提醒，以及已排好的系統通知；上面的開關設定會保留。無法復原。',
      [
        { text: '先不要', style: 'cancel' },
        {
          text: '確定清除',
          style: 'destructive',
          onPress: () => void perception.erase().catch(() => undefined),
        },
      ],
    );
  };

  return (
    <View style={s.panel} accessibilityLabel={AGENT_SETTINGS_TITLE}>
      <View style={s.heading}>
        {showTitle ? <Text accessibilityRole="header" style={s.title}>
          {AGENT_SETTINGS_TITLE}
        </Text> : null}
        <Text style={s.status}>{off ? '已關閉' : '持續留意中'}</Text>
      </View>
      <Group s={s} title="持續留意" initiallyOpen>
      <ToggleRow
        s={s}
        label="持續留意"
        hint="關閉後不再整理或提醒，也會清掉已整理出的內容和已排好的系統通知；你交代的提醒、留意和記住的事會保留。"
        value={settings.enabled}
        onChange={(enabled) => update({ enabled })}
      />

        <ToggleRow
          s={s}
          label="在畫面上先告訴我"
          hint="App 開著時，有剛發生、值得注意的事就在畫面上顯示一則簡短提醒。"
          value={settings.nudge}
          disabled={off}
          onChange={(nudge) => update({ nudge })}
        />
        <ToggleRow
          s={s}
          label="使用系統通知"
          hint={
            permission === 'denied'
              ? '手機目前不允許 nuni 發通知；請到手機的設定允許後再回來開啟。'
              : '把已經知道的事（快上課、截止、你設的提醒）事先排成系統通知，App 關著也會照時間送達；新的變化要等下次打開 App 才會發現。勿擾時段內不發，你自己設定的提醒除外。'
          }
          value={settings.systemNotify && permission === 'granted'}
          disabled={off || permission === 'denied'}
          onChange={(systemNotify) => {
            if (!systemNotify) {
              setNotice('');
              update({ systemNotify: false });
              return;
            }
            void perception
              .requestSystemNotifications()
              .then((result) => setNotice(refusal(result)))
              .catch(() => setNotice(refusal('undetermined')));
          }}
        />
        {permission === 'denied' || notice ? (
          <View style={s.noticeBox}>
            {notice ? (
              <Text accessibilityLiveRegion="polite" style={s.meta}>
                {notice}
              </Text>
            ) : null}
            <TextButton
              s={s}
              label="開啟手機設定"
              onPress={() => void Linking.openSettings().catch(() => undefined)}
            />
          </View>
        ) : null}
        <View style={s.field}>
          <Text style={s.rowTitle}>提前提醒</Text>
          <ActionPressable accessibilityRole="button" accessibilityLabel={`提前提醒，${settings.leadMinutes} 分鐘`}
            accessibilityState={{ expanded: leadOpen, disabled: off }} aria-expanded={leadOpen} aria-disabled={off}
            disabled={off} onPress={() => setLeadOpen(value => !value)} style={s.timePicker}>
            <Text style={s.rowTitle}>{settings.leadMinutes} 分鐘</Text>
            <DisclosureChevron expanded={leadOpen} color={theme.colors.accent} size={16} />
          </ActionPressable>
          {leadOpen ? <View accessibilityLabel="上課或活動前幾分鐘提醒" style={s.chips}>
            {[...new Set([...LEAD_MINUTES, settings.leadMinutes])]
              .sort((a, b) => a - b)
              .map((minutes) => (
                <AIChip
                  key={minutes}
                  label={`${minutes} 分鐘`}
                  active={settings.leadMinutes === minutes}
                  onPress={off ? undefined : () => { update({ leadMinutes: minutes }); setLeadOpen(false); }}
                />
              ))}
          </View> : null}
        </View>
        <ToggleRow
          s={s}
          label="啟用安靜時段"
          hint="這段時間不發系統通知；畫面上的提醒與你設定的提醒不受影響。"
          value={settings.quiet.enabled}
          disabled={off}
          onChange={(enabled) => update({ quiet: { ...settings.quiet, enabled } })}
        />
        <View style={s.times}>
          {(['start', 'end'] as const).map((end) => {
            const label = end === 'start' ? '開始' : '結束';
            const error = invalid.includes(end)
              ? `請輸入完整的${label}時間（24 小時制），例如 ${end === 'start' ? '22:30' : '07:00'}。`
              : '';
            return (
              <View key={end} style={s.time}>
                <Text style={s.rowTitle}>勿擾{label}</Text>
                <TextInput
                  accessibilityLabel={`勿擾${label}時間`}
                  accessibilityHint={error || '24 小時制，例如 22:30'}
                  value={drafts[end] ?? settings.quiet[end]}
                  editable={!off && settings.quiet.enabled}
                  onChangeText={(text) => editQuiet(end, text)}
                  onBlur={() => leaveQuiet(end)}
                  placeholder={end === 'start' ? '22:30' : '07:00'}
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  style={[s.input, error ? s.inputError : null]}
                />
                {error ? <Text style={[s.meta, s.danger]}>{error}</Text> : null}
              </View>
            );
          })}
        </View>
      </Group>

      <Group s={s} title="提醒內容">
        {AGENT_INSIGHT_GROUPS.map((group) => {
          const muted = group.kinds.every((kind) => settings.mutedKinds.includes(kind));
          return (
            <ToggleRow
              key={group.id}
              s={s}
              label={group.label}
              hint={group.hint}
              value={!muted}
              disabled={off}
              onChange={(on) =>
                update({
                  mutedKinds: on
                    ? settings.mutedKinds.filter((kind) => !group.kinds.includes(kind))
                    : [...new Set([...settings.mutedKinds, ...group.kinds])],
                })
              }
            />
          );
        })}
      </Group>

      <Group s={s} title="學習與紀錄">
        <ToggleRow
          s={s}
          label="從對話記住我說的事"
          hint="你提到自己的稱呼、習慣或目標時記下來，每次都會顯示記了什麼；健康、信仰、財務等私人內容要你親口交代才會記。"
          value={settings.learn}
          onChange={(learn) => update({ learn })}
        />
        <ToggleRow
          s={s}
          label="記錄我常用的功能"
          hint="只記錄開過哪些畫面與時間，用來學習你的習慣；關閉時會一併清除。"
          value={settings.activity}
          disabled={off}
          onChange={(activity) => update({ activity })}
        />
      </Group>

      <Group s={s} title="記得的事" count={`${state.memories.length} 件`}>
        {state.memories.length === 0 ? (
          <Text style={s.meta}>
            還沒有。可以對 nuni 說「記住：我對花生過敏」，或在對話中自然提到。
          </Text>
        ) : (
          <>
            {state.memories.map((memory) => (
              <View key={memory.id} style={s.item}>
                <View style={s.rowText}>
                  <Text style={s.rowTitle}>{memory.text}</Text>
                  <Text style={s.meta}>
                    {MEMORY_LABELS[memory.kind]}・
                    {memory.source === 'told' ? '你要我記住的' : '從對話記下的'}・
                    {agentWhen(memory.updatedAt, now)}
                  </Text>
                </View>
                <TextButton
                  s={s}
                  label="忘記"
                  accessibilityLabel={`忘記：${memory.text}`}
                  onPress={() => perception.forget([memory.id])}
                />
              </View>
            ))}
            <TextButton s={s} label="全部忘記" danger onPress={confirmForgetAll} />
          </>
        )}
      </Group>

      <Group
        s={s}
        title="交代的留意與提醒"
        count={`${state.watches.length} 個留意・${reminders.length} 個提醒`}
      >
        {state.watches.length === 0 && reminders.length === 0 ? (
          <Text style={s.meta}>
            還沒有。可以對 nuni 說「幫我留意獎學金的公告」或「明天早上八點提醒我帶報告」。
          </Text>
        ) : null}
        {state.watches.map((watch) => (
          <View key={watch.id} style={s.item}>
            <View style={s.rowText}>
              <Text style={s.rowTitle}>{watch.text}</Text>
              <Text style={s.meta}>
                {describeAgentWatch(watch)}
                {watch.lastHitAt ? `・上次有消息 ${agentWhen(watch.lastHitAt, now)}` : ''}
              </Text>
            </View>
            <TextButton
              s={s}
              label="不再留意"
              accessibilityLabel={`不再留意：${watch.text}`}
              onPress={() => perception.unwatch([watch.id])}
            />
          </View>
        ))}
        {reminders.map((reminder) => (
          <View key={reminder.id} style={s.item}>
            <View style={s.rowText}>
              <Text style={s.rowTitle}>{agentReminderTextAt(reminder, now)}</Text>
              <Text style={s.meta}>
                {agentWhen(reminder.at, now)}
                {reminder.repeat ? `・${agentReminderRepeatLabel(reminder.repeat)}重複` : ''}
              </Text>
            </View>
            <TextButton
              s={s}
              label="取消"
              accessibilityLabel={agentReminderCancelLabel(reminder, now)}
              onPress={() => perception.cancelReminders([reminder.id])}
            />
          </View>
        ))}
      </Group>

      <Group s={s} title="資料來源">
        {perception.coverage.length === 0 ? (
          <Text style={s.meta}>{off ? '持續留意關閉時不讀取任何資料。' : '還沒有讀到資料。'}</Text>
        ) : (
          perception.coverage.map((line) => (
            <View key={line.domain} style={s.item}>
              <View style={s.rowText}>
                <Text style={s.rowTitle}>{line.label}</Text>
                <Text style={s.meta}>
                  {line.status === 'ready' ? '已更新' : line.status === 'partial' ? '部分資料尚待更新' : agentCoverageStatusText(line)}
                  {agentCoverageReachText(line, now)}
                  {line.checkedAt && (line.status === 'ready' || line.status === 'partial')
                    ? `・${agentWhen(line.checkedAt, now)} 讀取`
                    : ''}
                </Text>
              </View>
            </View>
          ))
        )}
        <TextButton
          s={s}
          label="重新讀取一次"
          onPress={() => void perception.refresh().catch(() => undefined)}
        />
      </Group>

      <View style={s.eraseRow}>
        <TextButton s={s} label="資料與隱私" onPress={() => Alert.alert('資料與隱私', AGENT_SETTINGS_PRIVACY)} />
        <TextButton s={s} label="清除這台裝置的留意紀錄" danger onPress={confirmErase} />
      </View>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    panel: { gap: theme.space.md, paddingHorizontal: theme.layout.screenHorizontalPadding, paddingTop: theme.layout.contentPaddingTop },
    heading: { gap: 2 },
    title: { color: theme.colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700' },
    status: { color: theme.colors.accent, fontSize: 16, lineHeight: 26, fontWeight: '600' },
    toggleRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { color: theme.colors.text, fontSize: 16, lineHeight: 26, fontWeight: '400' },
    meta: { color: theme.colors.textSecondary, fontSize: 16, lineHeight: 26 },
    groupHeadMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
    disabled: { opacity: 0.52 },
    group: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      overflow: 'hidden',
    },
    groupHead: {
      minHeight: 44,
      paddingHorizontal: theme.layout.cardPadding,
      paddingVertical: theme.layout.cardPadding,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    groupTitle: {
      color: theme.colors.text,
      fontSize: 17,
      lineHeight: 26,
      fontWeight: '600',
      flexShrink: 1,
    },
    groupBody: {
      gap: theme.space.md,
      paddingHorizontal: theme.layout.cardPadding,
      paddingBottom: theme.layout.cardPadding,
    },
    noticeBox: { gap: 4 },
    field: { gap: 6 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    times: { gap: theme.space.md },
    timePicker: { minHeight: 52, padding: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10 },
    time: { gap: 4, minWidth: 120, flexGrow: 1 },
    input: {
      minHeight: 52,
      fontSize: 16,
      lineHeight: 26,
      color: theme.colors.text,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      fontVariant: ['tabular-nums'],
    },
    inputError: { borderColor: theme.colors.danger },
    item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
    textButton: {
      minHeight: 44,
      minWidth: 44,
      justifyContent: 'center',
      alignSelf: 'flex-start',
      paddingHorizontal: 4,
    },
    textButtonLabel: {
      color: theme.colors.accent,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
    },
    danger: { color: theme.colors.danger },
    pressed: { opacity: 0.65 },
    eraseRow: { paddingTop: 4 },
  });
