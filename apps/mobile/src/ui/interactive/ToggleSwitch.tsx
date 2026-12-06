import React, { useEffect } from 'react';
import { Animated, Pressable } from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { softShadowStyle, theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';

export function ToggleSwitch(props: {
  value: boolean;
  onChange?: (value: boolean) => void;
  onToggle?: (value: boolean) => void;
  disabled?: boolean;
  size?: 'default' | 'small';
  /** Names the setting for screen readers; the role and state say on or off. */
  accessibilityLabel?: string;
}) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const handlePress = () => {
    if (props.disabled) return;
    const newValue = !props.value;
    props.onChange?.(newValue);
    props.onToggle?.(newValue);
  };

  const isSmall = props.size === 'small';
  const width = isSmall ? 44 : 52;
  const height = isSmall ? 26 : 31;
  const thumbSize = isSmall ? 20 : 25;
  // The thumb keeps the same 3pt inset from either end of the track.
  const target = props.value ? width - thumbSize - 3 : 3;
  const translateX = useAnimatedValue(target);

  useEffect(() => {
    if (reducedMotion) {
      translateX.setValue(target);
      return;
    }
    // Critically damped: the thumb arrives and stops, it does not bounce.
    const animation = Animated.spring(translateX, {
      toValue: target,
      useNativeDriver: true,
      isInteraction: false,
      ...theme.animation.spring,
    });
    animation.start();
    return () => animation.stop();
  }, [reducedMotion, target, translateX]);

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="switch"
      accessibilityState={{ checked: props.value, disabled: props.disabled }}
      accessibilityLabel={props.accessibilityLabel ?? (props.value ? '開啟' : '關閉')}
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
