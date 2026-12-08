import React, { useEffect, useRef } from 'react';
import { Animated, Pressable } from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useHaptics } from '../haptics';
import { motionSpring } from '../motion/tokens';
import { softShadowStyle, theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';

/**
 * Custom switch. The accessible name describes the setting (`accessibilityLabel`);
 * its on/off state is announced through `accessibilityState.checked`, not the name.
 * Prefer the platform `Switch` for new settings rows.
 */
export function ToggleSwitch(props: {
  value: boolean;
  onChange?: (value: boolean) => void;
  onToggle?: (value: boolean) => void;
  disabled?: boolean;
  size?: 'default' | 'small';
  /** What the switch controls, e.g. 「課前提醒」. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const handlePress = () => {
    if (props.disabled || (!props.onChange && !props.onToggle)) return;
    const newValue = !props.value;
    haptics.selection();
    props.onChange?.(newValue);
    props.onToggle?.(newValue);
  };

  const isSmall = props.size === 'small';
  const width = isSmall ? 44 : 52;
  const height = isSmall ? 26 : 31;
  const thumbSize = isSmall ? 20 : 25;
  const target = props.value ? width - thumbSize - 4 : 3;
  const translateX = useAnimatedValue(target);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const previousTarget = useRef(target);

  useEffect(() => {
    const changed = previousTarget.current !== target;
    previousTarget.current = target;
    animation.current?.stop();
    if (reducedMotion || !changed) {
      translateX.setValue(target);
      return;
    }
    animation.current = Animated.spring(translateX, {
      toValue: target,
      ...motionSpring.snappy,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.current.start();
    return () => animation.current?.stop();
  }, [reducedMotion, target, translateX]);

  return (
    <Pressable
      onPress={handlePress}
      testID={props.testID}
      accessibilityRole="switch"
      accessibilityState={{ checked: props.value, disabled: props.disabled }}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      hitSlop={{ top: (44 - height) / 2, bottom: (44 - height) / 2, left: 4, right: 4 }}
      style={({ pressed }) => ({
        width,
        height,
        borderRadius: height / 2,
        backgroundColor: props.value ? theme.colors.accent : theme.colors.surface2,
        justifyContent: 'center',
        opacity: props.disabled ? 0.4 : pressed ? 0.85 : 1,
      })}
    >
      <Animated.View
        style={{
          width: thumbSize,
          height: thumbSize,
          borderRadius: thumbSize / 2,
          backgroundColor: props.value ? theme.colors.onAccent : theme.colors.textSecondary,
          transform: [{ translateX }],
          ...softShadowStyle(theme.shadows.soft),
        }}
      />
    </Pressable>
  );
}
