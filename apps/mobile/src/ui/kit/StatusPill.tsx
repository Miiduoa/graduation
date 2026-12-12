import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  statusPillSpec,
  type StatusPillStatus,
  type StatusPillTone,
} from '@campus/shared/src/statusPill';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type { StatusPillStatus, StatusPillTone };

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const STATUS_ICON: Record<StatusPillStatus, IconName> = {
  pending: 'time-outline',
  processing: 'sync-outline',
  verifying: 'search-outline',
  done: 'checkmark-circle-outline',
  unknown: 'help-circle-outline',
  cancelled: 'close-circle-outline',
  error: 'alert-circle-outline',
};

const TONE_ICON: Record<StatusPillTone, IconName> = {
  brand: 'ellipse',
  neutral: 'ellipse-outline',
  success: 'checkmark-circle-outline',
  warning: 'time-outline',
  danger: 'alert-circle-outline',
};

function toneColors(tone: StatusPillTone) {
  const c = theme.colors;
  switch (tone) {
    case 'brand':
      return { bg: c.accentSoft, fg: c.accent };
    case 'neutral':
      return { bg: c.surface2, fg: c.textSecondary };
    case 'success':
      return { bg: c.successSoft, fg: c.success };
    case 'warning':
      return { bg: c.warningSoft, fg: c.warning };
    case 'danger':
      return { bg: c.dangerSoft, fg: c.danger };
  }
}

export type StatusPillProps =
  | {
      /** Lifecycle state; label and tone come from the shared map. */
      status: StatusPillStatus;
      /** Overrides the default words (e.g. 待繳交, 待取餐) while keeping the tone. */
      label?: string;
      tone?: never;
      icon?: IconName | null;
      testID?: string;
    }
  | {
      status?: never;
      label: string;
      tone?: StatusPillTone;
      /** Pass null for a text-only pill (e.g. a course name or 「420 m」). */
      icon?: IconName | null;
      testID?: string;
    };

/** 30px status pill: icon + text, soft tone. Colour is never the only signal. */
export function StatusPill(props: StatusPillProps) {
  useThemeVersion();
  const spec = props.status
    ? statusPillSpec(props.status, props.label)
    : { label: props.label, tone: props.tone ?? 'brand' };
  const colors = toneColors(spec.tone);
  const icon =
    props.icon === null
      ? null
      : (props.icon ?? (props.status ? STATUS_ICON[props.status] : TONE_ICON[spec.tone]));

  return (
    <View
      testID={props.testID}
      accessible
      accessibilityRole="text"
      accessibilityLabel={spec.label}
      style={{
        alignSelf: 'flex-start',
        minHeight: kitSize.pill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: theme.radius.full,
        backgroundColor: colors.bg,
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={colors.fg} accessible={false} /> : null}
      <Text style={{ ...kitType.tiny, fontWeight: '600', color: colors.fg }}>{spec.label}</Text>
    </View>
  );
}
