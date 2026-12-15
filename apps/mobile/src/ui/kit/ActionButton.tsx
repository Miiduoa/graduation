import React from 'react';
import { ActivityIndicator, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type ActionButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'
  /** White (surface) button on a brand-filled card. */
  | 'inverse'
  /** Outline button on a brand-filled card. */
  | 'onBrand';

export type ActionButtonProps = {
  label: string;
  onPress?: () => void | Promise<void>;
  variant?: ActionButtonVariant;
  disabled?: boolean;
  /** Keeps the label and size; announces busy. Never implies success. */
  loading?: boolean;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** Defaults to true: Figma buttons fill their column. */
  fullWidth?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

function palette(variant: ActionButtonVariant) {
  const c = theme.colors;
  switch (variant) {
    case 'primary':
      return { bg: c.accent, pressed: c.accentHover, fg: c.onAccent, border: 'transparent' };
    case 'secondary':
      return { bg: c.accentSoft, pressed: c.surface3, fg: c.accent, border: 'transparent' };
    case 'ghost':
      return { bg: c.surface, pressed: c.surface2, fg: c.text, border: c.border };
    case 'danger':
      return { bg: c.dangerSoft, pressed: c.surface3, fg: c.danger, border: 'transparent' };
    case 'inverse':
      return { bg: c.onAccent, pressed: c.accentSoft, fg: c.accent, border: 'transparent' };
    case 'onBrand':
      return { bg: 'transparent', pressed: c.accentHover, fg: c.onAccent, border: c.onAccent };
  }
}

/**
 * 52px action button (Figma Btn-P / Btn-S / Btn-G / Btn-D).
 * Primary = brand fill, Secondary = soft green, Ghost = white with border, Danger = soft red.
 */
export function ActionButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  icon,
  fullWidth = true,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ActionButtonProps) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const colors = palette(variant);
  const inactive = disabled && !loading;
  const fg = inactive ? theme.colors.disabledText : colors.fg;

  return (
    <ActionPressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      haptic={variant === 'primary' ? 'commit' : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      accessibilityValue={loading ? { text: '處理中' } : undefined}
      style={({ pressed }) => [
        {
          minHeight: kitSize.button,
          minWidth: kitSize.touch,
          paddingHorizontal: 20,
          paddingVertical: 12,
          borderRadius: kitSize.controlRadius,
          borderWidth: colors.border === 'transparent' || inactive ? 0 : 1,
          borderColor: colors.border,
          backgroundColor: inactive
            ? theme.colors.disabledBg
            : pressed
              ? colors.pressed
              : colors.bg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          maxWidth: '100%',
        },
        style,
      ]}
    >
      {loading ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}
        >
          {reducedMotion ? (
            <Ionicons name="time-outline" size={20} color={fg} />
          ) : (
            <ActivityIndicator size="small" color={fg} accessible={false} />
          )}
        </View>
      ) : icon ? (
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <Ionicons name={icon} size={20} color={fg} />
        </View>
      ) : null}
      <Text
        numberOfLines={2}
        style={{
          ...kitType.label,
          fontWeight: '600',
          color: fg,
          textAlign: 'center',
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </ActionPressable>
  );
}

/** Two buttons side by side (e.g. 我的收藏 / 朋友); stacks when the text is large. */
export function ButtonPair({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {React.Children.map(children, (child) =>
        child ? <View style={{ flexGrow: 1, flexBasis: 140 }}>{child}</View> : null,
      )}
    </View>
  );
}
