import React, { useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppActionIcon } from '../ui/AppActionIcon';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';

/**
 * Last-resort boundary around the whole app. People see a plain explanation and a
 * retry; the raw error stays behind「技術細節」so it can be shared with support
 * without being the first thing anyone reads.
 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Caught error:', error, errorInfo);
  }

  private retry = () => this.setState({ hasError: false, error: null });

  render() {
    if (this.state.hasError) {
      return <AppErrorFallback error={this.state.error} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}

export function AppErrorFallback({ error, onRetry }: { error: Error | null; onRetry: () => void }) {
  const insets = useSafeAreaInsets();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const details =
    [error?.name, error?.message].filter(Boolean).join(': ') || '沒有可顯示的錯誤訊息';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: theme.layout.screenHorizontalPadding + theme.space.sm,
        paddingTop: insets.top + theme.space.xl,
        paddingBottom: insets.bottom + theme.space.xl,
        gap: theme.space.md,
      }}
    >
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{
          width: 56,
          height: 56,
          borderRadius: theme.radius.lg,
          backgroundColor: theme.colors.dangerSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <AppActionIcon
          name="ic_warning_triangle"
          size={28}
          fallback="ionicon"
          color={theme.colors.danger}
        />
      </View>
      <Text
        accessibilityRole="header"
        style={{ ...theme.typography.title3, color: theme.colors.text, textAlign: 'center' }}
      >
        畫面暫時無法顯示
      </Text>
      <Text
        style={{
          ...theme.typography.bodySmall,
          color: theme.colors.textSecondary,
          textAlign: 'center',
          maxWidth: 320,
        }}
      >
        {/* The button already says 重新嘗試; the body adds only the next step. */}
        若重試後仍出現，請完全關閉 App 再重新開啟。
      </Text>
      <ActionPressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="重新嘗試"
        style={({ pressed }) => ({
          marginTop: theme.space.sm,
          minHeight: 44,
          minWidth: 160,
          paddingHorizontal: theme.space.lg,
          paddingVertical: 12,
          borderRadius: theme.radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
        })}
      >
        <Text style={{ ...theme.typography.headline, fontSize: 16, color: theme.colors.onAccent }}>
          重新嘗試
        </Text>
      </ActionPressable>
      <ActionPressable
        onPress={() => setDetailsOpen((open) => !open)}
        accessibilityRole="button"
        accessibilityLabel="技術細節"
        accessibilityState={{ expanded: detailsOpen }}
        // A text link dims while pressed instead of scaling.
        pressScale={1}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: theme.space.md,
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>
          {detailsOpen ? '隱藏技術細節' : '技術細節'}
        </Text>
      </ActionPressable>
      {detailsOpen ? (
        <View
          style={{
            alignSelf: 'stretch',
            padding: theme.space.md,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.colors.surfaceMuted,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text
            selectable
            testID="app-error-details"
            style={{
              ...theme.typography.caption1,
              color: theme.colors.textSecondary,
              fontFamily: Platform.select({
                ios: 'Menlo',
                android: 'monospace',
                default: 'monospace',
              }),
            }}
          >
            {details}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}
