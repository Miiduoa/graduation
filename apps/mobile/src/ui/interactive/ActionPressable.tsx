import React, { forwardRef, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type PressableStateCallbackType,
} from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useHaptics } from '../haptics';
import { motionDuration, motionEasing, motionPressScale } from '../motion/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type ActionPressableProps = PressableProps & {
  /**
   * Scale while pressed. Button-like controls use the shared 0.97
   * (`motionPressScale.button`); large cards use 0.985 (`motionPressScale.card`).
   * 1 turns movement off, for full-width rows and tabs that only change colour.
   */
  pressScale?: number;
  /**
   * Haptic played with the press, in the same frame as the action. `selection` for
   * changing a choice, `commit` for sending or submitting. Never a success haptic:
   * success belongs to a verified server receipt.
   */
  haptic?: 'selection' | 'commit';
};

/** A short press response without dimming labels, changing layout or delaying the action. */
export const ActionPressable = forwardRef<View, ActionPressableProps>(function ActionPressable(
  {
    children,
    disabled,
    onPress,
    onPressIn,
    onPressOut,
    style,
    accessible,
    accessibilityRole,
    pressScale = motionPressScale.button,
    haptic,
    ...props
  },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const scale = useAnimatedValue(1);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const [pressed, setPressed] = useState(false);
  const moves = pressScale !== 1;

  useEffect(() => {
    if (disabled || reducedMotion) {
      animation.current?.stop();
      scale.setValue(1);
    }
    if (disabled) setPressed(false);
    return () => animation.current?.stop();
  }, [disabled, reducedMotion, scale]);

  const move = (toValue: number) => {
    animation.current?.stop();
    if (disabled || reducedMotion || !moves) {
      scale.setValue(1);
      return;
    }
    animation.current = Animated.timing(scale, {
      toValue,
      duration: motionDuration.instant,
      easing: motionEasing.standard,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.current.start();
  };

  // Web adds `hovered` to the callback state; the shared layer reports press only.
  const callbackState = { pressed, hovered: false } as PressableStateCallbackType;
  const currentStyle = StyleSheet.flatten(
    typeof style === 'function' ? style(callbackState) : style,
  );
  const existingTransform = currentStyle?.transform;

  return (
    <AnimatedPressable
      {...props}
      ref={ref}
      disabled={disabled}
      accessible={accessible !== false}
      accessibilityRole={accessibilityRole ?? (onPress ? 'button' : undefined)}
      onPress={
        onPress && haptic
          ? (event) => {
              haptics[haptic]();
              onPress(event);
            }
          : onPress
      }
      onPressIn={(event) => {
        if (disabled) return;
        setPressed(true);
        move(pressScale);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        move(1);
        onPressOut?.(event);
      }}
      style={[
        currentStyle,
        typeof existingTransform === 'string'
          ? undefined
          : { transform: [...(existingTransform ?? []), { scale }] },
      ]}
    >
      {typeof children === 'function' ? children(callbackState) : children}
    </AnimatedPressable>
  );
});
