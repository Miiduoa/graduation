import React, { useEffect } from 'react';
import { Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { motionDuration, motionEasing } from '../ui/motion';

/**
 * Expand / collapse chevron: turns over in 200ms on the native driver and settles at
 * once with reduced motion. Decorative; the control carries `accessibilityState.expanded`.
 */
export function DisclosureChevron({
  expanded,
  color,
  size = 14,
}: {
  expanded: boolean;
  color: string;
  size?: number;
}) {
  const reducedMotion = useReducedMotion();
  const turn = useAnimatedValue(expanded ? 1 : 0);
  useEffect(() => {
    if (reducedMotion) {
      turn.setValue(expanded ? 1 : 0);
      return;
    }
    const animation = Animated.timing(turn, {
      toValue: expanded ? 1 : 0,
      duration: motionDuration.normal,
      easing: motionEasing.standard,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [expanded, reducedMotion, turn]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        transform: [
          { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) },
        ],
      }}
    >
      <Ionicons name="chevron-down" size={size} color={color} />
    </Animated.View>
  );
}
