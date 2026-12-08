import React, { useEffect, useMemo } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { softShadowStyle, theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';

/**
 * Blocking wait over the current screen. Exposed as one busy progress element (not
 * an alert: nothing went wrong). With reduced motion the spinning ring becomes a
 * static clock glyph of the same size.
 */
export function LoadingOverlay(props: { visible: boolean; message?: string }) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const spinAnim = useAnimatedValue(0);
  const spinning = props.visible && !reducedMotion;

  useEffect(() => {
    if (!spinning) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }

    const animation = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 800,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    animation.start();

    return () => {
      animation.stop();
      spinAnim.setValue(0);
    };
  }, [spinning, spinAnim]);

  const spin = useMemo(
    () =>
      spinAnim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', '360deg'],
      }),
    [spinAnim],
  );

  if (!props.visible) return null;
  const label = props.message ?? '載入中';

  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: theme.colors.overlay,
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 1000,
      }}
      accessible
      accessibilityViewIsModal
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
    >
      <View
        style={{
          padding: 28,
          borderRadius: theme.radius.xl,
          backgroundColor: theme.colors.surfaceElevated,
          alignItems: 'center',
          gap: 14,
          minWidth: 120,
          borderWidth: 1,
          borderColor: theme.colors.border,
          ...softShadowStyle(theme.shadows.soft),
        }}
      >
        {reducedMotion ? (
          <Ionicons name="time-outline" size={36} color={theme.colors.accent} />
        ) : (
          <Animated.View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              borderWidth: 3,
              borderColor: theme.colors.accent,
              borderTopColor: 'transparent',
              transform: [{ rotate: spin }],
            }}
          />
        )}
        {props.message ? (
          <Text style={{ color: theme.colors.text, fontSize: 14, fontWeight: '500' }}>
            {props.message}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
