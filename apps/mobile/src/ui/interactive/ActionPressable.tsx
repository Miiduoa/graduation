import React, { forwardRef, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
} from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { theme } from '../theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** A short press response without dimming labels, changing layout or delaying the action. */
export const ActionPressable = forwardRef<View, PressableProps>(function ActionPressable(
  { children, disabled, onPress, onPressIn, onPressOut, style, accessible, accessibilityRole, ...props },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const scale = useAnimatedValue(1);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const [pressed, setPressed] = useState(false);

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
    if (disabled || reducedMotion) {
      scale.setValue(1);
      return;
    }
    animation.current = Animated.timing(scale, {
      toValue,
      duration: theme.animation.fast,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.current.start();
  };

  const currentStyle = StyleSheet.flatten(typeof style === 'function' ? style({ pressed }) : style);
  const existingTransform = currentStyle?.transform;

  return (
    <AnimatedPressable
      {...props}
      ref={ref}
      disabled={disabled}
      accessible={accessible !== false}
      accessibilityRole={accessibilityRole ?? (onPress ? 'button' : undefined)}
      onPress={onPress}
      onPressIn={(event) => {
        if (disabled) return;
        setPressed(true);
        move(0.985);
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
      {typeof children === 'function' ? children({ pressed }) : children}
    </AnimatedPressable>
  );
});
