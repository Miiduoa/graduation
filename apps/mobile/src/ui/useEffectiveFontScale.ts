import { useWindowDimensions } from 'react-native';
import { useOptionalAccessibility } from '../state/accessibility';

/**
 * How much larger text renders than the base scale: the system font scale
 * times the in-app 字體大小 setting (外觀／無障礙). Layout breakpoints that
 * stack or widen controls for large text must read this, not the system
 * fontScale alone, or choosing 特大 in the app leaves rows crowded.
 */
export function useEffectiveFontScale(): number {
  const { fontScale } = useWindowDimensions();
  const appScale = useOptionalAccessibility()?.textScale;
  const system = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const app = typeof appScale === 'number' && Number.isFinite(appScale) && appScale > 0 ? appScale : 1;
  return system * app;
}
