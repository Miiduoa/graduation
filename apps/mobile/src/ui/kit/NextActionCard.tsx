import React from 'react';
import { Text, View } from 'react-native';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { ActionButton } from './ActionButton';
import { kitSize, kitType } from './tokens';

export type NextActionCardProps = {
  /** The one real next task (2 lines max). Never sample data. */
  title: string;
  /** Deadline / time / place line, e.g. 「今晚 23:59 截止」. */
  meta?: string;
  /** A small leading label such as a StatusPill rendered on brand (optional). */
  accessory?: React.ReactNode;
  actionLabel: string;
  onAction: () => void;
  actionAccessibilityHint?: string;
  secondaryLabel?: string;
  onSecondary?: () => void;
  testID?: string;
};

/**
 * Next-action hero card: brand fill (radius 20), on-brand text,
 * white (inverse) primary button, optional outline secondary.
 */
export function NextActionCard({
  title,
  meta,
  accessory,
  actionLabel,
  onAction,
  actionAccessibilityHint,
  secondaryLabel,
  onSecondary,
  testID,
}: NextActionCardProps) {
  useThemeVersion();
  return (
    <View
      testID={testID}
      style={{
        gap: 16,
        padding: kitSize.cardPadding,
        borderRadius: kitSize.cardRadius,
        backgroundColor: theme.colors.accent,
      }}
    >
      <View style={{ gap: 4 }}>
        {accessory}
        {meta ? (
          <Text style={{ ...kitType.small, fontWeight: '500', color: theme.colors.onAccent }}>
            {meta}
          </Text>
        ) : null}
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          style={{ ...kitType.heading, color: theme.colors.onAccent }}
        >
          {title}
        </Text>
      </View>
      <ActionButton
        variant="inverse"
        label={actionLabel}
        onPress={onAction}
        accessibilityLabel={`${actionLabel}：${title}`}
        accessibilityHint={actionAccessibilityHint}
      />
      {secondaryLabel && onSecondary ? (
        <ActionButton variant="onBrand" label={secondaryLabel} onPress={onSecondary} />
      ) : null}
    </View>
  );
}
