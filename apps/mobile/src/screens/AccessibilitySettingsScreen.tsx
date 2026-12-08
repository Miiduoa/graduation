import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, Switch, Text, View } from 'react-native';
import { AIDetailScreen, AICard, AISection, AIRow, AIButton } from '../ui/aiFirst';
import { useTheme } from '../state/theme';
import { useOptionalAccessibility } from '../state/accessibility';
import { useOptionalPreferences } from '../state/preferences';
import { useSystemReduceMotionStatus } from '../hooks/useReducedMotion';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';

type Props = { navigation?: { goBack?: () => void; navigate?: (screen: string) => void } };
type SystemStatus = 'loading' | 'enabled' | 'disabled' | 'unavailable';
const statusLabels: Record<SystemStatus, string> = {
  loading: '正在讀取…',
  enabled: '已開啟',
  disabled: '未開啟',
  unavailable: '目前無法讀取',
};

function statusLabel(status: SystemStatus): string {
  switch (status) {
    case 'loading':
    case 'enabled':
    case 'disabled':
    case 'unavailable':
      return statusLabels[status];
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

/**
 * An in-app preference that takes effect at once: the platform switch carries the
 * name and on/off state; the row text is visual only so the pair is read once.
 */
function PreferenceSwitch({
  title,
  detail,
  value,
  onValueChange,
  testID,
}: {
  title: string;
  detail: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space.md,
        minHeight: 56,
        paddingVertical: theme.space.sm,
      }}
    >
      <View
        style={{ flex: 1, minWidth: 0, gap: theme.space.xxs }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={{ ...theme.typography.callout, fontWeight: '600', color: theme.colors.text }}>
          {title}
        </Text>
        <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>{detail}</Text>
      </View>
      <Switch
        testID={testID}
        accessibilityLabel={title}
        accessibilityHint={detail}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: theme.colors.surfaceInteractiveStrong, true: theme.colors.accent }}
        ios_backgroundColor={theme.colors.surfaceInteractiveStrong}
      />
    </View>
  );
}

export function AccessibilitySettingsScreen({ navigation }: Props) {
  const theme = useTheme();
  const bottomPadding = useTabBarContentBottomPadding() + theme.space.xl;
  const accessibility = useOptionalAccessibility();
  const preferences = useOptionalPreferences();
  // `useReducedMotion` also honours an older stored preference; the switch must show what
  // actually applies, and turning it off clears both.
  const legacyReduceMotion = preferences?.preferences.reduceMotion === true;
  const [reader, setReader] = useState<SystemStatus>('loading');
  const motion = useSystemReduceMotionStatus();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let readerChanged = false;
    const readerSubscription = AccessibilityInfo.addEventListener(
      'screenReaderChanged',
      (enabled) => {
        readerChanged = true;
        if (active) setReader(enabled ? 'enabled' : 'disabled');
      },
    );
    void AccessibilityInfo.isScreenReaderEnabled().then(
      (enabled) => {
        if (active && !readerChanged) setReader(enabled ? 'enabled' : 'disabled');
      },
      () => {
        if (active && !readerChanged) setReader('unavailable');
      },
    );
    return () => {
      active = false;
      readerSubscription.remove();
    };
  }, []);
  const openSettings = async () => {
    setError('');
    try {
      await Linking.openSettings();
    } catch {
      setError('無法直接開啟設定，請從裝置的「設定」進入「輔助使用」或「無障礙」。');
    }
  };
  return (
    <AIDetailScreen
      title="無障礙設定"
      bottomPadding={bottomPadding}
      onBack={() => navigation?.goBack?.()}
    >
      <AICard title="閱讀與操作">
        <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
          文字大小、螢幕閱讀器與其他輔助功能，可在裝置的「輔助使用」或「無障礙」設定中調整。
        </Text>
      </AICard>
      {accessibility ? (
        <AICard title="動態與觸感">
          <PreferenceSwitch
            testID="accessibility-reduce-motion"
            title="減少 App 內動態效果"
            detail={
              motion === 'enabled'
                ? '裝置已開啟減少動態效果，App 會一併遵循。'
                : '改用淡入淡出，不再位移或縮放。'
            }
            value={accessibility.settings.reduceMotion || legacyReduceMotion}
            onValueChange={(value) => {
              accessibility.updateSetting('reduceMotion', value);
              if (!value && legacyReduceMotion) void preferences?.setReduceMotion(false);
            }}
          />
          <PreferenceSwitch
            testID="accessibility-haptic-feedback"
            title="觸覺回饋"
            detail="切換、送出與完成時輕微震動。"
            value={accessibility.settings.hapticFeedback}
            onValueChange={(value) => accessibility.updateSetting('hapticFeedback', value)}
          />
        </AICard>
      ) : null}
      <AISection title="裝置目前的狀態">
        <AIRow
          title={
            Platform.OS === 'ios'
              ? 'VoiceOver 螢幕閱讀器'
              : Platform.OS === 'android'
                ? 'TalkBack 螢幕閱讀器'
                : '螢幕閱讀器'
          }
          subtitle={statusLabel(reader)}
          static
        />
        <AIRow title="減少動態效果" subtitle={statusLabel(motion)} static />
      </AISection>
      <AISection title="在 App 內調整">
        <AIRow
          title="外觀"
          onPress={() => navigation?.navigate?.('Settings')}
        />
        <AIRow
          title="回報閱讀或操作問題"
          onPress={() => navigation?.navigate?.('Feedback')}
        />
      </AISection>
      <AICard title="前往裝置設定">
        <View style={{ gap: theme.space.md }}>
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
            下方按鈕會開啟 nuni 的系統設定。輔助使用選項請從裝置設定的主畫面進入。
          </Text>
          <AIButton label="開啟 App 系統設定" onPress={() => void openSettings()} />
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ ...theme.typography.bodySmall, color: theme.colors.danger }}
            >
              {error}
            </Text>
          ) : null}
        </View>
      </AICard>
    </AIDetailScreen>
  );
}
