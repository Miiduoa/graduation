import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { theme } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';

/**
 * nuni 存在感光點。
 * - rest：靜態 nuni 標記（分頁、首頁），不呼吸。
 * - thinking：AI 正在整理回覆，1.6 秒呼吸循環（縮放 0.86→1 ＋光暈）。
 * - listening：語音模式正在聆聽，較快、光暈較大。
 * - paused：語音模式已停止，保留標記但不動。
 * 減少動態時一律靜止，狀態改由光暈深淺與文字表達。
 */
export type NuniPresenceState = 'rest' | 'thinking' | 'listening' | 'paused';

const CYCLE_MS: Record<NuniPresenceState, number> = {
  rest: 0,
  thinking: 1600,
  listening: 1200,
  paused: 0,
};

const useNativeDriver = Platform.OS !== 'web';

export function NuniPresenceOrb({
  size = 12,
  state = 'rest',
  activity = 0,
  tone = 'presence',
  style,
  testID,
}: {
  size?: number;
  state?: NuniPresenceState;
  /** 每次聽到新內容就遞增，讓光點短暫放大回應；減少動態時忽略。 */
  activity?: number;
  /** 未選取的分頁標記用中性色，避免把綠色當一般裝飾。 */
  tone?: 'presence' | 'neutral';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const breath = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const cycle = CYCLE_MS[state];
  const animate = !reduced && cycle > 0;

  useEffect(() => {
    breath.stopAnimation();
    if (!animate) {
      breath.setValue(state === 'rest' || state === 'paused' ? 0 : 1);
      return;
    }
    breath.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, {
          toValue: 1,
          duration: cycle / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
        Animated.timing(breath, {
          toValue: 0,
          duration: cycle / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, breath, cycle, state]);

  useEffect(() => {
    if (reduced || activity === 0) return;
    pulse.setValue(1);
    const settle = Animated.timing(pulse, {
      toValue: 0,
      duration: 420,
      easing: Easing.out(Easing.ease),
      useNativeDriver,
    });
    settle.start();
    return () => settle.stop();
  }, [activity, pulse, reduced]);

  const color = tone === 'neutral' ? theme.colors.textSecondary : theme.colors.presence;
  const haloColor = tone === 'neutral' ? theme.colors.surface3 : theme.colors.presenceSoft;
  const working = state === 'thinking' || state === 'listening';
  const haloSpread = state === 'listening' ? 0.55 : 0.4;
  const coreScale = animate
    ? Animated.add(
        breath.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }),
        pulse.interpolate({ inputRange: [0, 1], outputRange: [0, 0.12] }),
      )
    : reduced
      ? 1
      : Animated.add(1, pulse.interpolate({ inputRange: [0, 1], outputRange: [0, 0.12] }));
  const haloScale = animate
    ? breath.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + haloSpread] })
    : 1 + (working ? haloSpread * 0.6 : 0);
  const haloOpacity = animate
    ? breath.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.85] })
    : working
      ? 0.8
      : 0;

  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFillObject,
          {
            borderRadius: size / 2,
            backgroundColor: haloColor,
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          },
        ]}
      />
      <Animated.View
        style={{
          width: size * 0.62,
          height: size * 0.62,
          borderRadius: size,
          backgroundColor: color,
          transform: [{ scale: coreScale }],
        }}
      />
    </View>
  );
}

/**
 * 思考狀態：呼吸光點＋文字；超過 2 秒顯示經過秒數。
 * 秒數只是視覺資訊，不放進即時朗讀區，避免讀屏每秒播報。
 */
export function NuniThinkingLabel({ label, startedAt }: { label: string; startedAt?: number }) {
  useThemeVersion();
  const [start] = useState(() => startedAt ?? Date.now());
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    // 有上限的計時：最多兩分鐘，避免無限排程。
    const tick = (count: number) => {
      if (!active || count > 120) return;
      timer = setTimeout(() => {
        if (!active) return;
        setElapsed(Math.floor((Date.now() - start) / 1000));
        tick(count + 1);
      }, 1000);
    };
    tick(0);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [start]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} testID="nuni-thinking">
      <NuniPresenceOrb size={14} state="thinking" />
      <Text style={{ flexShrink: 1, color: theme.colors.textSecondary, fontSize: 13, fontWeight: '600' }}>
        {label}
      </Text>
      {elapsed > 2 ? (
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ color: theme.colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}
        >
          {elapsed} 秒
        </Text>
      ) : null}
    </View>
  );
}
