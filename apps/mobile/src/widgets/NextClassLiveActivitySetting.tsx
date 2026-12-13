import React, { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, Switch, Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { theme } from '../ui/theme';
import { kitType } from '../ui/kit/tokens';
import { nextClassWriter } from './nextClassBridge';

type Status = { supported: boolean; allowed: boolean; enabled: boolean };
const native = requireOptionalNativeModule<{
  liveActivityStatus(): Promise<Status>;
  setLiveActivityEnabled(enabled: boolean): Promise<void>;
}>('CampusNextClass');

export function liveActivityHint(status: Status): string {
  if (!status.allowed)
    return '即時動態被關掉了，下一堂課還是可以在 App 的課表裡查看。想放回鎖定畫面，可到系統設定開啟。';
  return status.enabled
    ? '上課前一小時，幫你把課名和教室放到鎖定畫面。開過 App 才會開始，之後沒開 App 的日子不一定會出現。'
    : '出門前少找一次課表。開啟後，鎖定畫面也能看到近期下一堂課。';
}
export function NextClassLiveActivitySetting() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios' || !native?.liveActivityStatus) return;
    let mounted = true;
    const refresh = () =>
      native
        .liveActivityStatus()
        .then((value) => {
          if (mounted) setStatus(value);
        })
        .catch(() => {
          if (mounted) setError(true);
        });
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  if (Platform.OS !== 'ios' || !status?.supported) return null;
  const change = async (enabled: boolean) => {
    if (busy || (enabled && !status.allowed)) return;
    setBusy(true);
    setError(false);
    try {
      await native!.setLiveActivityEnabled(enabled);
      await nextClassWriter.refreshActivity();
      setStatus(await native!.liveActivityStatus());
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  // NX239–NX243: one title, one switch, and a named line only for denied / saving / failed.
  const stateLine = !status.allowed
    ? { title: '請允許即時動態', message: '請在手機設定中允許 nuni 使用即時動態。', alert: false }
    : busy
      ? { title: '正在更新即時動態', message: '', alert: false }
      : error
        ? { title: '即時動態未能更新', message: '設定尚未更新，請重試。', alert: true }
        : null;
  return (
    <View
      style={{ padding: 20, gap: 12, backgroundColor: theme.colors.surface, borderRadius: 20 }}
      testID="next-class-live-activity"
    >
      <Text accessibilityRole="header" style={{ ...kitType.subheading, color: theme.colors.text }}>
        下一堂課即時動態
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 12 }}>
        <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>顯示下一堂課</Text>
        <Switch
          accessibilityLabel="下一堂課即時動態"
          accessibilityHint={liveActivityHint(status)}
          value={status.enabled}
          disabled={busy || (!status.allowed && !status.enabled)}
          onValueChange={(value) => void change(value)}
        />
      </View>
      {stateLine ? (
        <View
          accessibilityRole={stateLine.alert ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={{ gap: 4 }}
        >
          <Text
            style={{
              ...kitType.label,
              color: stateLine.alert ? theme.colors.danger : theme.colors.text,
            }}
          >
            {stateLine.title}
          </Text>
          {stateLine.message ? (
            <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>
              {stateLine.message}
            </Text>
          ) : null}
        </View>
      ) : null}
      {!status.allowed ? (
        <Pressable
          accessibilityRole="button"
          style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => void Linking.openSettings().catch(() => setError(true))}
        >
          <Text style={{ ...kitType.label, color: theme.colors.accent }}>前往系統設定</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
