/**
 * nuni 2026.12 interface kit — sizes and text roles from the Figma library.
 *
 * Colours always come from `theme.colors` (light and dark); this file only holds
 * the fixed sizes and the six text roles the redesigned screens use.
 */
import type { TextStyle } from 'react-native';

/** Text roles: title 30/40, heading 22/30, subheading 18/28, label 16/24, small 14/22, tiny 12/18. */
export const kitType = {
  title: { fontSize: 30, lineHeight: 40, fontWeight: '700', letterSpacing: 0 },
  heading: { fontSize: 22, lineHeight: 30, fontWeight: '700', letterSpacing: 0 },
  subheading: { fontSize: 18, lineHeight: 28, fontWeight: '500', letterSpacing: 0 },
  label: { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0 },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400', letterSpacing: 0 },
  small: { fontSize: 14, lineHeight: 22, fontWeight: '400', letterSpacing: 0 },
  tiny: { fontSize: 12, lineHeight: 18, fontWeight: '500', letterSpacing: 0 },
} as const satisfies Record<string, TextStyle>;

export type KitTextRole = keyof typeof kitType;

/** Fixed control sizes (4px grid). */
export const kitSize = {
  button: 52,
  entryRow: 60,
  field: 56,
  footer: 84,
  pill: 30,
  segmentTrack: 52,
  segment: 44,
  touch: 44,
  icon: 24,
  /** Card corner radius. */
  cardRadius: 20,
  /** Buttons, fields and inner rows. */
  controlRadius: 16,
  cardPadding: 20,
} as const;
