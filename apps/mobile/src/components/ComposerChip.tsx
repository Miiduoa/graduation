import React from 'react';
import { Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';

export type ComposerChipProps = {
  /** Visible text. Keep it a short question or action (one line on a phone). */
  label: string;
  /** Optional trailing glyph, e.g. `arrow-forward` for a chip that opens another screen. */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** Spoken name; usually says what pressing does ("填入需求：…"). */
  accessibilityLabel: string;
  accessibilityHint?: string;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * Starter / follow-up pill shown under an assistant composer (Today's home composer,
 * the guest landing's WorkspaceStart). One shared look: hairline pill, subhead text,
 * the button press scale from ActionPressable plus a fill while pressed. Chips wrap
 * in a row (`flexDirection: 'row', flexWrap: 'wrap', gap: 8`); filling a draft from a
 * chip never sends it.
 */
export function ComposerChip({
  label,
  icon,
  accessibilityLabel,
  accessibilityHint,
  disabled,
  onPress,
}: ComposerChipProps) {
  useThemeVersion();
  const { colors, typography, radius } = theme;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => ({
        minHeight: 36,
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: colors.separator,
        backgroundColor: pressed ? colors.surfaceInteractive : colors.surface,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Text style={{ ...typography.subhead, color: colors.text, flexShrink: 1 }}>{label}</Text>
      {icon ? <Ionicons name={icon} size={14} color={colors.textSecondary} /> : null}
    </ActionPressable>
  );
}
