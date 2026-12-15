import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import { theme } from '../ui/theme';

/** Radius shared by every card-like surface on the assistant screen. */
export const ASSISTANT_CARD_RADIUS = 20;

/** iOS continuous ("squircle") corners; a no-op elsewhere. */
export const continuousCorners = (
  Platform.OS === 'ios' ? { borderCurve: 'continuous' } : {}
) as unknown as ViewStyle;

/** Soft shadow on iOS, low elevation on Android. Dark mode relies on the hairline border. */
export function assistantShadow(level: 'card' | 'raised' = 'card'): ViewStyle {
  const raised = level === 'raised';
  return Platform.select<ViewStyle>({
    ios: {
      shadowColor: '#000000',
      shadowOpacity: raised ? 0.14 : 0.06,
      shadowRadius: raised ? 14 : 10,
      shadowOffset: { width: 0, height: raised ? 6 : 3 },
    },
    default: { elevation: raised ? 4 : 2 },
  });
}

/** The one card style: surface, hairline border, continuous corners and a soft shadow. */
export function assistantCardStyle(radius: number = ASSISTANT_CARD_RADIUS): ViewStyle {
  return {
    backgroundColor: theme.colors.surface,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    ...continuousCorners,
    ...assistantShadow(),
  };
}
