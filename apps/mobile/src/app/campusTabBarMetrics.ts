import { StyleSheet } from 'react-native';

/**
 * Layout numbers of CampusTabBar, shared by the bar itself and by overlays that float
 * above it (AssistantContinuationHost). Kept in a dependency-free module so an overlay
 * can size itself without importing the bar's permission and messaging hooks.
 */

/** Chrome text grows with the system size up to 1.3× so the bar never covers content. */
export const CHROME_MAX_FONT_SCALE = 1.3;
/** Minimum height of one tab (touch target), before the safe-area padding. */
export const TAB_ITEM_MIN_HEIGHT = 52;
export const TAB_ICON_SIZE = 22;
export const TAB_CONTENT_PADDING_TOP = 8;
export const TAB_CONTENT_PADDING_BOTTOM = 4;
export const TAB_CONTENT_GAP = 2;
export const TAB_LABEL_LINE_HEIGHT = 14;
/** The bar keeps a little room under the labels on devices without a home indicator. */
export const TAB_BAR_MIN_BOTTOM_PADDING = 4;

/** Bottom padding of the bar: the home indicator inset, or a small minimum. */
export function campusTabBarBottomPadding(bottomInset: number): number {
  return Math.max(bottomInset, TAB_BAR_MIN_BOTTOM_PADDING);
}

/**
 * Full height of CampusTabBar in dp for the given system font scale and safe-area
 * bottom inset: the tab row (icon + label, label capped at 1.3×), the home-indicator
 * padding and the top hairline. Use it to place floating UI just above the bar.
 */
export function campusTabBarHeight(fontScale: number, bottomInset: number): number {
  const scale = Math.min(fontScale > 0 ? fontScale : 1, CHROME_MAX_FONT_SCALE);
  const content =
    TAB_CONTENT_PADDING_TOP +
    TAB_ICON_SIZE +
    TAB_CONTENT_GAP +
    TAB_LABEL_LINE_HEIGHT * scale +
    TAB_CONTENT_PADDING_BOTTOM;
  return (
    Math.ceil(Math.max(TAB_ITEM_MIN_HEIGHT, content)) +
    campusTabBarBottomPadding(bottomInset) +
    StyleSheet.hairlineWidth
  );
}
