import React, { forwardRef, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { theme } from '../theme';

type ViewStyleRecord = Exclude<ViewStyle, undefined>;

function withoutTransform(style: ViewStyleRecord | undefined): ViewStyleRecord | undefined {
  if (!style) return style;
  const { transform: _transform, ...rest } = style;
  return rest;
}

/** A short press response without dimming labels, changing layout or delaying the action. */
export const ActionPressable = forwardRef<View, PressableProps>(function ActionPressable(
  {
    children,
    disabled,
    onPress,
    onPressIn,
    onPressOut,
    style,
    accessible,
    accessibilityRole,
    accessibilityState,
    pointerEvents,
    ...props
  },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const scale = useAnimatedValue(1);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const [pressed, setPressed] = useState(false);
  const disabledRef = useRef(!!disabled);
  disabledRef.current = !!disabled;
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;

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

  const beginPress = (event?: GestureResponderEvent) => {
    if (disabledRef.current) return;
    setPressed(true);
    move(0.985);
    if (event) onPressIn?.(event);
  };

  const endPress = (event?: GestureResponderEvent) => {
    setPressed(false);
    move(1);
    if (event) onPressOut?.(event);
  };

  const currentStyle = StyleSheet.flatten(typeof style === 'function' ? style({ pressed }) : style) as
    | ViewStyleRecord
    | undefined;
  const existingTransform = currentStyle?.transform;
  const restStyle =
    typeof existingTransform === 'string' ? currentStyle : withoutTransform(currentStyle);
  const motionStyle: StyleProp<ViewStyle> =
    typeof existingTransform === 'string'
      ? undefined
      : {
          transform: [...(existingTransform ?? []), { scale }],
          alignSelf: restStyle?.alignSelf,
          flex: restStyle?.flex,
          flexGrow: restStyle?.flexGrow,
          flexShrink: restStyle?.flexShrink,
          width: restStyle?.width,
          maxWidth: restStyle?.maxWidth,
          minWidth: restStyle?.minWidth,
        };

  const pressHost = {
    onPressIn: (event: GestureResponderEvent) => beginPress(event),
    onPressOut: (event: GestureResponderEvent) => endPress(event),
    // RNTL fireEvent.press reads onPress; react-native-web maps onClick to DOM clicks.
    onPress: disabled ? undefined : onPress,
    onClick: disabled ? undefined : onPress,
  } as ComponentProps<typeof Animated.View>;

  return (
    <Animated.View
      {...props}
      ref={ref}
      accessible={accessible !== false}
      accessibilityRole={accessibilityRole ?? (onPress ? 'button' : undefined)}
      accessibilityState={disabled ? { ...accessibilityState, disabled: true } : accessibilityState}
      aria-disabled={disabled ? true : undefined}
      pointerEvents={disabled ? 'none' : pointerEvents}
      tabIndex={disabled ? -1 : props.tabIndex}
      onStartShouldSetResponder={() => !disabledRef.current}
      onResponderGrant={(event) => beginPress(event)}
      onResponderRelease={(event) => {
        endPress(event);
        if (Platform.OS === 'web' || disabledRef.current) return;
        onPressRef.current?.(event);
      }}
      onResponderTerminate={() => endPress()}
      {...pressHost}
      style={[restStyle, motionStyle]}
    >
      {typeof children === 'function' ? children({ pressed }) : children}
    </Animated.View>
  );
});
