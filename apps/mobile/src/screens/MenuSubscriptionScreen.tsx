/* eslint-disable */
import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, Pressable, ScrollView, Switch, RefreshControl } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldPicker,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useDataSource } from '../hooks/useDataSource';
import { analytics } from '../services/analytics';
import { schedulePushNotification, cancelNotification } from '../services/notifications';
type SubscriptionDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

type SubscriptionTime = 'breakfast' | 'lunch' | 'dinner';

type CafeteriaSub = {
  id: string;
  schoolId: string;
  name: string;
  enabled: boolean;
};

type Subscription = {
  id: string;
  cafeteriaId: string;
  cafeteriaName: string;
  schoolId?: string;
  days: SubscriptionDay[];
  times: SubscriptionTime[];
  enabled: boolean;
  notificationIds?: string[];
};

type SubscriptionSettings = {
  notifyTime: number;
  pushEnabled: boolean;
};

const SUBSCRIPTIONS_STORAGE_KEY = '@menu_subscriptions';
const SETTINGS_STORAGE_KEY = '@menu_subscription_settings';

const DAYS: { key: SubscriptionDay; label: string; short: string }[] = [
  { key: 'mon', label: '週一', short: '一' },
  { key: 'tue', label: '週二', short: '二' },
  { key: 'wed', label: '週三', short: '三' },
  { key: 'thu', label: '週四', short: '四' },
  { key: 'fri', label: '週五', short: '五' },
  { key: 'sat', label: '週六', short: '六' },
  { key: 'sun', label: '週日', short: '日' },
];

const TIMES: {
  key: SubscriptionTime;
  label: string;
  time: string;
  icon: string;
  hour: number;
  minute: number;
}[] = [
  { key: 'breakfast', label: '早餐', time: '07:00', icon: 'sunny', hour: 7, minute: 0 },
  { key: 'lunch', label: '午餐', time: '11:30', icon: 'partly-sunny', hour: 11, minute: 30 },
  { key: 'dinner', label: '晚餐', time: '17:00', icon: 'moon', hour: 17, minute: 0 },
];

// Expo numbers Sunday as 1. Work in whole minutes of the week so leads can cross midnight.
export function menuReminderTrigger(
  day: SubscriptionDay,
  hour: number,
  minute: number,
  lead: number,
) {
  const dayIndex = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(day);
  const weekMinutes = 7 * 24 * 60;
  const absolute = dayIndex * 24 * 60 + hour * 60 + minute - lead;
  const wrapped = ((absolute % weekMinutes) + weekMinutes) % weekMinutes;
  return {
    weekday: Math.floor(wrapped / (24 * 60)) + 1,
    hour: Math.floor(wrapped / 60) % 24,
    minute: wrapped % 60,
    repeats: true,
  };
}

// Cafeterias are loaded from DataSource only
const DEFAULT_CAFETERIAS: CafeteriaSub[] = [];

const LEAD_TIMES = [15, 30, 60] as const;

/**
 * Figma SV946–SV960: one list, then create / manage / settings screens. Every write
 * (device schedule + local save) reports its own result; nothing claims success early.
 */
type MenuView =
  | { kind: 'list' }
  | { kind: 'create'; problem?: 'required' | 'scope' }
  | { kind: 'created'; sub: Subscription }
  | { kind: 'manage'; subId: string }
  | { kind: 'deleteConfirm'; subId: string }
  | { kind: 'mutationError'; sub?: Subscription }
  | { kind: 'settings'; result?: 'saved' | 'partial' | 'failed' };

export function MenuSubscriptionScreen() {
  const uid = useAuth().user?.uid ?? 'guest';
  return <MenuSubscriptions key={uid} uid={uid} />;
}

function MenuSubscriptions({ uid }: { uid: string }) {
  const subscriptionsKey = `${SUBSCRIPTIONS_STORAGE_KEY}_${uid}`;
  const settingsKey = `${SETTINGS_STORAGE_KEY}_${uid}`;
  const { school } = useSchool();
  const ds = useDataSource();

  useThemeVersion();
  const [view, setView] = useState<MenuView>({ kind: 'list' });
  const [lastSettings, setLastSettings] = useState<SubscriptionSettings | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [notifyTime, setNotifyTime] = useState(30);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cafeterias, setCafeterias] = useState<CafeteriaSub[]>(DEFAULT_CAFETERIAS);
  /** A failed cafeteria read is not the same as a campus with no cafeterias. */
  const [cafeteriaError, setCafeteriaError] = useState(false);

  const [newSubCafeteria, setNewSubCafeteria] = useState<string>('');
  const [newSubDays, setNewSubDays] = useState<SubscriptionDay[]>([]);
  const [newSubTimes, setNewSubTimes] = useState<SubscriptionTime[]>([]);

  const loadCafeterias = useCallback(async () => {
    if (!school?.id) {
      setCafeterias([]);
      return;
    }

    try {
      const menus = await ds.listMenus(school.id);
      setCafeteriaError(false);
      if (menus && menus.length > 0) {
        const converted: CafeteriaSub[] = Array.from(
          new Map(
            menus
              .filter((menu) => !!menu.cafeteria)
              .map((menu) => [
                menu.cafeteria,
                {
                  id: menu.cafeteria,
                  schoolId: school.id,
                  name: menu.cafeteria,
                  enabled: true,
                },
              ]),
          ).values(),
        );
        setCafeterias(converted);
      } else {
        setCafeterias([]);
      }
    } catch (error) {
      console.warn('Failed to load cafeterias:', error);
      setCafeterias([]);
      setCafeteriaError(true);
    }
  }, [ds, school?.id]);

  const loadSubscriptions = useCallback(async () => {
    try {
      const stored = await AsyncStorage.getItem(subscriptionsKey);
      if (stored) {
        setSubscriptions(JSON.parse(stored));
      }
    } catch (error) {
      console.warn('Failed to load subscriptions:', error);
    }
  }, [subscriptionsKey]);

  const loadSettings = useCallback(async () => {
    try {
      const stored = await AsyncStorage.getItem(settingsKey);
      if (stored) {
        const settings: SubscriptionSettings = JSON.parse(stored);
        setNotifyTime([15, 30, 60].includes(settings.notifyTime) ? settings.notifyTime : 30);
        setPushEnabled(settings.pushEnabled !== false);
      }
    } catch (error) {
      console.warn('Failed to load settings:', error);
    }
  }, [settingsKey]);

  const saveSubscriptions = async (subs: Subscription[]) => {
    await AsyncStorage.setItem(subscriptionsKey, JSON.stringify(subs));
    setSubscriptions(subs);
  };

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      await Promise.all([loadCafeterias(), loadSubscriptions(), loadSettings()]);
      setLoading(false);
    };
    init();
  }, [loadCafeterias, loadSubscriptions, loadSettings]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadCafeterias(), loadSubscriptions()]);
    setRefreshing(false);
  }, [loadCafeterias, loadSubscriptions]);

  async function scheduleNotificationsForSubscription(sub: Subscription, lead: number) {
    const ids: string[] = [];
    try {
      for (const day of sub.days) {
        for (const timeKey of sub.times) {
          const meal = TIMES.find((time) => time.key === timeKey);
          if (!meal) throw new Error('未知的餐點時段');
          const id = await schedulePushNotification({
            title: `${sub.cafeteriaName} ${meal.label}菜單`,
            body: `${meal.label}用餐前提醒。點選查看你的菜單訂閱。`,
            data: {
              type: 'menu_subscription',
              uid,
              ...(sub.schoolId ? { schoolId: sub.schoolId } : {}),
              cafeteriaId: sub.cafeteriaId,
              meal: timeKey,
            },
            trigger: menuReminderTrigger(day, meal.hour, meal.minute, lead),
          });
          ids.push(id);
        }
      }
      return ids;
    } catch (error) {
      await Promise.all(ids.map((id) => cancelNotification(id)));
      throw error;
    }
  }

  const cancelNotificationsForSubscription = (sub: Subscription) =>
    Promise.all((sub.notificationIds ?? []).map((id) => cancelNotification(id)));

  const handleToggleSubscription = async (subId: string) => {
    const sub = subscriptions.find((s) => s.id === subId);
    if (!sub) return;

    setSaving(true);
    try {
      let updatedNotificationIds = sub.notificationIds ?? [];

      if (sub.enabled) {
        await cancelNotificationsForSubscription(sub);
        updatedNotificationIds = [];
      } else if (pushEnabled) {
        updatedNotificationIds = await scheduleNotificationsForSubscription(sub, notifyTime);
      }

      const updated = subscriptions.map((s) =>
        s.id === subId ? { ...s, enabled: !s.enabled, notificationIds: updatedNotificationIds } : s,
      );
      try {
        await saveSubscriptions(updated);
      } catch (error) {
        if (!sub.enabled)
          await Promise.all(updatedNotificationIds.map((id) => cancelNotification(id)));
        throw error;
      }

      analytics.logEvent('toggle_menu_subscription', {
        subscription_id: subId,
        enabled: !sub.enabled,
      });
      setView({ kind: 'manage', subId });
    } catch (error) {
      console.warn('Failed to toggle subscription:', error);
      setView({ kind: 'mutationError', sub });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSubscription = async (subId: string) => {
    const sub = subscriptions.find((s) => s.id === subId);
    if (!sub) return;
    setSaving(true);
    try {
      await cancelNotificationsForSubscription(sub);
      const updated = subscriptions.filter((s) => s.id !== subId);
      await saveSubscriptions(updated);

      analytics.logEvent('delete_menu_subscription', {
        subscription_id: subId,
        cafeteria: sub.cafeteriaName,
      });
      setView({ kind: 'list' });
    } catch (error) {
      console.warn('Failed to delete subscription:', error);
      setView({ kind: 'mutationError', sub });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSubscription = async () => {
    if (!newSubCafeteria || newSubDays.length === 0 || newSubTimes.length === 0) {
      setView({ kind: 'create', problem: 'required' });
      return;
    }

    const cafeteria = cafeterias.find((c) => c.id === newSubCafeteria);
    if (!cafeteria || cafeteria.schoolId !== school?.id) {
      setNewSubCafeteria('');
      setView({ kind: 'create', problem: 'scope' });
      return;
    }
    setSaving(true);
    try {
      const newSub: Subscription = {
        id: `s${Date.now()}`,
        cafeteriaId: newSubCafeteria,
        cafeteriaName: cafeteria.name,
        schoolId: cafeteria.schoolId,
        days: newSubDays,
        times: newSubTimes,
        enabled: true,
        notificationIds: [],
      };

      if (pushEnabled) {
        newSub.notificationIds = await scheduleNotificationsForSubscription(newSub, notifyTime);
      }

      try {
        await saveSubscriptions([...subscriptions, newSub]);
      } catch (error) {
        await cancelNotificationsForSubscription(newSub);
        throw error;
      }

      setNewSubCafeteria('');
      setNewSubDays([]);
      setNewSubTimes([]);

      analytics.logEvent('create_menu_subscription', {
        cafeteria_id: newSubCafeteria,
        cafeteria_name: cafeteria.name,
        days_count: newSubDays.length,
        times_count: newSubTimes.length,
      });
      setView({ kind: 'created', sub: newSub });
    } catch (error) {
      console.warn('Failed to create subscription:', error);
      setView({ kind: 'mutationError' });
    } finally {
      setSaving(false);
    }
  };

  const toggleDay = (day: SubscriptionDay) => {
    setNewSubDays((old) => (old.includes(day) ? old.filter((d) => d !== day) : [...old, day]));
  };

  const toggleTime = (time: SubscriptionTime) => {
    setNewSubTimes((old) => (old.includes(time) ? old.filter((t) => t !== time) : [...old, time]));
  };

  const formatDays = (days: SubscriptionDay[]): string => {
    if (days.length === 7) return '每天';
    if (
      days.length === 5 &&
      ['mon', 'tue', 'wed', 'thu', 'fri'].every((d) => days.includes(d as SubscriptionDay))
    ) {
      return '平日';
    }
    if (days.length === 2 && ['sat', 'sun'].every((d) => days.includes(d as SubscriptionDay))) {
      return '週末';
    }
    return DAYS.filter((day) => days.includes(day.key)).map((day) => day.label).join('、');
  };

  const formatTimes = (times: SubscriptionTime[]): string => {
    return TIMES.filter((time) => times.includes(time.key))
      .map((time) => `${time.label} ${time.time}`)
      .join('、');
  };

  const updateSettings = async (settings: SubscriptionSettings) => {
    setSaving(true);
    setLastSettings(settings);
    const staged: string[] = [];
    let cancellationFailed = false;
    try {
      const updated: (Subscription & { notificationIds: string[] })[] = [];
      for (const sub of subscriptions) {
        const ids =
          settings.pushEnabled && sub.enabled
            ? await scheduleNotificationsForSubscription(sub, settings.notifyTime)
            : [];
        staged.push(...ids);
        updated.push({ ...sub, notificationIds: ids });
      }

      // Retain both sets of native IDs until cancellation succeeds, including across app restarts.
      const tracked = updated.map((sub, index) => ({
        ...sub,
        notificationIds: [...sub.notificationIds, ...(subscriptions[index]!.notificationIds ?? [])],
      }));
      await saveSubscriptions(tracked);
      staged.length = 0;
      for (const [index, sub] of subscriptions.entries()) {
        const oldIds = sub.notificationIds ?? [];
        const results = await Promise.allSettled(oldIds.map((id) => cancelNotification(id)));
        const remaining = oldIds.filter((_, i) => results[i]?.status === 'rejected');
        if (remaining.length) {
          updated[index]!.notificationIds.push(...remaining);
          cancellationFailed = true;
        }
      }
      if (cancellationFailed) {
        await saveSubscriptions(updated);
        throw new Error('部分舊提醒尚未取消');
      }
      await AsyncStorage.multiSet([
        [subscriptionsKey, JSON.stringify(updated)],
        [settingsKey, JSON.stringify(settings)],
      ]);
      setSubscriptions(updated);
      setNotifyTime(settings.notifyTime);
      setPushEnabled(settings.pushEnabled);
      setView({ kind: 'settings', result: 'saved' });
      return true;
    } catch (error) {
      await Promise.allSettled(staged.map((id) => cancelNotification(id)));
      console.warn('Failed to update menu reminders:', error);
      // Only a failed cancellation of old reminders leaves a partial update; any other
      // failure means the new settings were not applied at all.
      setView({ kind: 'settings', result: cancellationFailed ? 'partial' : 'failed' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handlePushToggle = async (value: boolean) => {
    if (!(await updateSettings({ pushEnabled: value, notifyTime }))) return;
    analytics.logEvent('toggle_menu_push_notifications', { enabled: value });
  };

  const handleNotifyTimeChange = (mins: number) =>
    updateSettings({ pushEnabled, notifyTime: mins });

  const pad = theme.layout?.screenHorizontalPadding ?? 20;
  const scrollProps = {
    style: { flex: 1, backgroundColor: theme.colors.bg },
    contentContainerStyle: { gap: 20, paddingHorizontal: pad, paddingTop: 8, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24 },
    keyboardShouldPersistTaps: 'handled' as const,
  };
  const reminderRows = (sub: Subscription) => [
    { label: '餐廳', value: sub.cafeteriaName },
    { label: '星期與時段', value: `${formatDays(sub.days)} · ${formatTimes(sub.times)}` },
  ];
  const backToList = () => setView({ kind: 'list' });
  const openCreate = () => setView({ kind: 'create' });

  if (loading) {
    return (
      <ScrollView {...scrollProps}>
        <PageTitle title="我的菜單提醒" />
        <StatePanel kind="loading" title="正在讀取菜單提醒" />
      </ScrollView>
    );
  }

  if (view.kind === 'created') {
    return (
      <ScrollView {...scrollProps}>
        <StatePanel
          kind="done"
          title="菜單提醒已建立"
          rows={[
            ...reminderRows(view.sub),
            {
              label: '提前通知',
              value: pushEnabled ? `${notifyTime} 分鐘` : '菜單通知已關閉',
              tone: pushEnabled ? 'default' : 'warning',
            },
          ]}
          primaryAction={{ label: '返回我的提醒', onPress: backToList }}
          secondaryAction={{ label: '提醒設定', onPress: () => setView({ kind: 'settings' }) }}
          testID="menu-reminder-created"
        />
      </ScrollView>
    );
  }

  if (view.kind === 'mutationError') {
    return (
      <ScrollView {...scrollProps}>
        <StatePanel
          kind="error"
          title="菜單提醒尚未變更"
          message="未能完成建立、停用或刪除，請重新讀取後再試。"
          rows={view.sub ? reminderRows(view.sub) : undefined}
          primaryAction={{
            label: '重新讀取提醒',
            onPress: () => {
              void handleRefresh();
              backToList();
            },
          }}
          testID="menu-reminder-mutation-error"
        />
      </ScrollView>
    );
  }

  if (view.kind === 'manage' || view.kind === 'deleteConfirm') {
    const sub = subscriptions.find((s) => s.id === view.subId);
    if (!sub) {
      return (
        <ScrollView {...scrollProps}>
          <StatePanel
            kind="empty"
            title="找不到這則菜單提醒"
            primaryAction={{ label: '返回我的提醒', onPress: backToList }}
          />
        </ScrollView>
      );
    }
    if (view.kind === 'deleteConfirm') {
      return (
        <ScrollView {...scrollProps}>
          <PageTitle title="刪除這則菜單提醒" />
          <SummaryCard rows={reminderRows(sub)} />
          <ButtonPair>
            <ActionButton label="保留提醒" variant="ghost" disabled={saving} onPress={() => setView({ kind: 'manage', subId: sub.id })} />
            <ActionButton
              label="確認刪除"
              variant="danger"
              loading={saving}
              disabled={saving}
              accessibilityHint="刪除後會取消這則提醒在此裝置上的通知"
              onPress={() => void handleDeleteSubscription(sub.id)}
            />
          </ButtonPair>
        </ScrollView>
      );
    }
    return (
      <ScrollView {...scrollProps}>
        <PageTitle title={sub.enabled ? '管理菜單提醒' : '菜單提醒已停用'} />
        <SummaryCard
          rows={reminderRows(sub)}
          titleAccessory={
            sub.enabled ? <StatusPill status="done" label="已啟用" /> : <StatusPill status="cancelled" label="已停用" />
          }
          title={sub.cafeteriaName}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: kitSize.entryRow }}>
            <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>啟用此提醒</Text>
            <Switch
              accessibilityLabel="啟用此提醒"
              value={sub.enabled}
              disabled={saving}
              onValueChange={() => void handleToggleSubscription(sub.id)}
              trackColor={{ false: theme.colors.border, true: theme.colors.accent }}
            />
          </View>
        </SummaryCard>
        <ActionButton
          label={sub.enabled ? '停用提醒' : '重新啟用'}
          variant="secondary"
          loading={saving}
          disabled={saving}
          onPress={() => void handleToggleSubscription(sub.id)}
        />
        <ButtonPair>
          <ActionButton label="返回名單" variant="ghost" onPress={backToList} />
          <ActionButton label="刪除提醒" variant="danger" onPress={() => setView({ kind: 'deleteConfirm', subId: sub.id })} />
        </ButtonPair>
      </ScrollView>
    );
  }

  if (view.kind === 'settings') {
    const activeCount = subscriptions.filter((s) => s.enabled).length;
    const result = view.result;
    return (
      <ScrollView {...scrollProps}>
        <PageTitle title="菜單提醒設定" />
        {result === 'saved' ? (
          pushEnabled ? (
            <StatePanel kind="done" title="菜單提醒設定已套用" rows={[{ label: '提前通知時間', value: `${notifyTime} 分鐘` }]} />
          ) : (
            <StatePanel
              kind="unavailable"
              title="菜單通知已關閉"
              primaryAction={{ label: '開啟菜單通知', onPress: () => void handlePushToggle(true) }}
            />
          )
        ) : result === 'partial' ? (
          <StatePanel
            kind="error"
            title="提醒尚未全部更新"
            message="部分舊提醒尚未取消，請重新套用。"
            primaryAction={{
              label: '重新套用',
              onPress: () => void updateSettings(lastSettings ?? { pushEnabled, notifyTime }),
            }}
            testID="menu-reminder-settings-partial"
          />
        ) : result === 'failed' ? (
          <StatePanel
            kind="error"
            title="菜單提醒設定未套用"
            message="這次變更沒有完成，請重新套用。"
            primaryAction={{
              label: '重新套用',
              onPress: () => void updateSettings(lastSettings ?? { pushEnabled, notifyTime }),
            }}
            testID="menu-reminder-settings-failed"
          />
        ) : null}
        <SummaryCard>
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: kitSize.entryRow }}>
            <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>啟用菜單通知</Text>
            <Switch
              accessibilityLabel="啟用菜單通知"
              value={pushEnabled}
              disabled={saving}
              onValueChange={(value) => void handlePushToggle(value)}
              trackColor={{ false: theme.colors.border, true: theme.colors.accent }}
            />
          </View>
        </SummaryCard>
        {pushEnabled ? (
          <View style={{ gap: 12 }}>
            <SectionHeading title="提前通知時間" />
            <EntryGroup>
              {LEAD_TIMES.map((mins) => (
                <EntryRow
                  key={mins}
                  name={`${mins} 分鐘`}
                  selected={notifyTime === mins}
                  disabled={saving}
                  onPress={() => void handleNotifyTimeChange(mins)}
                />
              ))}
            </EntryGroup>
          </View>
        ) : null}
        <SummaryCard
          rows={[
            { label: '啟用中的訂閱', value: `${activeCount} 則` },
            { label: '全部訂閱', value: `${subscriptions.length} 則` },
          ]}
        />
        <ActionButton label="返回我的提醒" variant="ghost" onPress={backToList} />
      </ScrollView>
    );
  }

  if (view.kind === 'create') {
    const scopeCafeterias = cafeterias.filter((c) => c.schoolId === school?.id);
    if (!scopeCafeterias.length && cafeteriaError) {
      return (
        <ScrollView {...scrollProps}>
          <PageTitle title="新增菜單提醒" />
          <StatePanel
            kind="error"
            title="無法讀取餐廳清單"
            primaryAction={{ label: '重新讀取', onPress: () => void handleRefresh() }}
            secondaryAction={{ label: '返回我的提醒', onPress: backToList }}
            testID="menu-reminder-cafeteria-error"
          />
        </ScrollView>
      );
    }
    if (!scopeCafeterias.length) {
      return (
        <ScrollView {...scrollProps}>
          <PageTitle title="新增菜單提醒" />
          <StatePanel
            kind="empty"
            title="目前沒有可用餐廳"
            message="請重新整理目前校園的餐廳清單。"
            primaryAction={{ label: '重新整理', onPress: () => void handleRefresh() }}
            secondaryAction={{ label: '返回我的提醒', onPress: backToList }}
          />
        </ScrollView>
      );
    }
    const missingDays = view.problem === 'required' && newSubDays.length === 0;
    const missingTimes = view.problem === 'required' && newSubTimes.length === 0;
    const missingCafeteria = (view.problem === 'required' || view.problem === 'scope') && !newSubCafeteria;
    const chip = (label: string, selected: boolean, onPress: () => void) => (
      <Pressable
        key={label}
        accessibilityRole="checkbox"
        accessibilityLabel={label}
        accessibilityState={{ checked: selected }}
        onPress={onPress}
        style={{
          minHeight: kitSize.touch,
          minWidth: 64,
          paddingHorizontal: 14,
          borderRadius: kitSize.controlRadius,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: selected ? theme.colors.accent : theme.colors.border,
          backgroundColor: selected ? theme.colors.accentSoft : theme.colors.surface,
        }}
      >
        <Text style={{ ...kitType.small, fontWeight: '500', color: selected ? theme.colors.accent : theme.colors.text }}>
          {label}
        </Text>
      </Pressable>
    );
    const problemLine = (show: boolean) =>
      show ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          請完成選擇
        </Text>
      ) : null;
    return (
      <ScrollView {...scrollProps}>
        <PageTitle
          title={
            view.problem === 'required'
              ? '請選擇餐廳、星期與時段'
              : view.problem === 'scope'
                ? '重新選擇目前校園餐廳'
                : '新增菜單提醒'
          }
        />
        <View style={{ gap: 12 }}>
          <SectionHeading title="餐廳 *" />
          <EntryGroup>
            {scopeCafeterias.map((c) => (
              <EntryRow
                key={c.id}
                name={c.name}
                icon="restaurant-outline"
                selected={newSubCafeteria === c.id}
                onPress={() => setNewSubCafeteria(c.id)}
              />
            ))}
          </EntryGroup>
          {problemLine(missingCafeteria)}
        </View>
        <View style={{ gap: 12 }}>
          <SectionHeading title="星期 *" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {DAYS.map((day) => chip(day.label, newSubDays.includes(day.key), () => toggleDay(day.key)))}
          </View>
          <ButtonPair>
            <ActionButton label="選擇平日" variant="ghost" onPress={() => setNewSubDays(['mon', 'tue', 'wed', 'thu', 'fri'])} />
            <ActionButton label="選擇週末" variant="ghost" onPress={() => setNewSubDays(['sat', 'sun'])} />
          </ButtonPair>
          <ActionButton label="選擇每天" variant="ghost" onPress={() => setNewSubDays(DAYS.map((d) => d.key))} />
          {problemLine(missingDays)}
        </View>
        <View style={{ gap: 12 }}>
          <SectionHeading title="餐點時段 *" />
          <EntryGroup>
            {TIMES.map((time) => (
              <EntryRow
                key={time.key}
                name={`${time.label} ${time.time}`}
                selected={newSubTimes.includes(time.key)}
                onPress={() => toggleTime(time.key)}
              />
            ))}
          </EntryGroup>
          {problemLine(missingTimes)}
        </View>
        <ButtonPair>
          <ActionButton label="取消" variant="ghost" disabled={saving} onPress={backToList} />
          <ActionButton label="建立提醒" loading={saving} disabled={saving} onPress={() => void handleCreateSubscription()} />
        </ButtonPair>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      {...scrollProps}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.colors.accent} />
      }
    >
      <PageTitle title="我的菜單提醒" />
      {school?.name ? <FieldPicker label="校園" value={school.name} /> : null}
      {subscriptions.length === 0 ? (
        <StatePanel
          kind="empty"
          title="尚未設定菜單提醒"
          primaryAction={{ label: '新增提醒', onPress: openCreate }}
          testID="menu-reminder-empty"
        />
      ) : (
        <>
          {!pushEnabled ? (
            <StatePanel
              kind="unavailable"
              title="菜單通知已關閉"
              primaryAction={{ label: '開啟菜單通知', onPress: () => void handlePushToggle(true) }}
            />
          ) : null}
          <View style={{ gap: 12 }}>
            {subscriptions.map((sub) => (
              <TaskCard
                key={sub.id}
                title={sub.cafeteriaName}
                status={
                  sub.enabled ? <StatusPill status="done" label="已啟用" /> : <StatusPill status="cancelled" label="已停用" />
                }
                meta={`${formatDays(sub.days)} · ${formatTimes(sub.times)}`}
                onPress={() => setView({ kind: 'manage', subId: sub.id })}
                accessibilityHint="管理這則菜單提醒"
              />
            ))}
          </View>
          <ActionButton label="新增提醒" icon="add" onPress={openCreate} />
        </>
      )}
      <ButtonPair>
        <ActionButton label="提醒設定" variant="secondary" onPress={() => setView({ kind: 'settings' })} />
        <ActionButton label="重新整理" variant="ghost" loading={refreshing} onPress={() => void handleRefresh()} />
      </ButtonPair>
    </ScrollView>
  );
}
