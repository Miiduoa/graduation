import React, { useEffect, useState } from 'react';
import { Animated, Text, View } from 'react-native';
import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { subscribeAssistantReply } from '../services/groupAssistantReply';
import { motionEasing, motionPulse, useOptionalScreenFocus } from '../ui/motion';
import { theme } from '../ui/theme';
import {
  ASSISTANT_AUTHOR_NAME,
  ASSISTANT_PENDING_COPY,
  ASSISTANT_UNAVAILABLE_COPY,
} from './groupAssistant';

/** Static opacities with reduced motion: still reads as "…" without moving. */
const STILL_DOTS = [0.9, 0.6, 0.35] as const;
const DOT_STEP = 160;
const DOT_RISE = 360;
const DOT_LOW = 0.3;

/**
 * Three-dot pulse shown beside a waiting status. Each dot brightens in turn over
 * one 1.2s cycle on the native driver. Static with reduced motion and while the
 * screen is not focused. Decorative: the status text next to it is what screen
 * readers hear.
 */
export function AssistantPendingDots({ color, size = 7 }: { color: string; size?: number }) {
  const reducedMotion = useReducedMotion();
  const focused = useOptionalScreenFocus();
  const first = useAnimatedValue(STILL_DOTS[0]);
  const second = useAnimatedValue(STILL_DOTS[1]);
  const third = useAnimatedValue(STILL_DOTS[2]);
  const running = !reducedMotion && focused;

  useEffect(() => {
    const dots = [first, second, third];
    const settle = () => dots.forEach((dot, index) => dot.setValue(STILL_DOTS[index]));
    if (!running) {
      settle();
      return;
    }
    const config = {
      easing: motionEasing.move,
      useNativeDriver: true,
      isInteraction: false,
    } as const;
    const loops = dots.map((dot, index) => {
      const lead = index * DOT_STEP;
      dot.setValue(DOT_LOW);
      return Animated.loop(
        Animated.sequence([
          Animated.timing(dot, { ...config, toValue: 1, duration: DOT_RISE, delay: lead }),
          Animated.timing(dot, { ...config, toValue: DOT_LOW, duration: DOT_RISE }),
          // Hold so every dot keeps the same 1.2s period.
          Animated.timing(dot, {
            ...config,
            toValue: DOT_LOW,
            duration: 0,
            delay: motionPulse.cycle - DOT_RISE * 2 - lead,
          }),
        ]),
      );
    });
    loops.forEach((loop) => loop.start());
    return () => {
      loops.forEach((loop) => loop.stop());
      settle();
    };
  }, [first, running, second, third]);

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.6 }}
    >
      {[first, second, third].map((opacity, index) => (
        <Animated.View
          key={index}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity,
            // Each dot breathes in size with its brightness; still when motion is off.
            transform: running
              ? [
                  {
                    scale: opacity.interpolate({
                      inputRange: [DOT_LOW, 1],
                      outputRange: [0.75, 1],
                      extrapolate: 'clamp',
                    }),
                  },
                ]
              : undefined,
          }}
        />
      ))}
    </View>
  );
}

/** 等超過一分鐘就改成「助理暫時沒辦法回答」，不會一直轉。 */
export const ASSISTANT_WAIT_MS = 60 * 1000;

function createdAtMs(value: any): number {
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value?.seconds === 'number') return value.seconds * 1000;
  // 剛送出、伺服器時間還沒回來，就從現在開始算
  return Date.now();
}

/**
 * 提問底下的助理回覆：伺服器寫好之前顯示「助理回覆中」，寫好就即時換成回覆內容。
 * 一分鐘內沒回覆（或伺服器記成失敗）就改成「助理暫時沒辦法回答，可以等其他同學回覆」。
 */
export function AssistantReplyPending(props: {
  groupId: string;
  postId: string;
  createdAt?: any;
  status?: string;
  onArrived?: () => void;
}) {
  const { groupId, postId, createdAt, status, onArrived } = props;
  const [reply, setReply] = useState<string | null>(null);
  const [started] = useState(() => createdAtMs(createdAt));
  const [timedOut, setTimedOut] = useState(() => Date.now() - started >= ASSISTANT_WAIT_MS);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    try {
      unsub = subscribeAssistantReply(
        groupId,
        postId,
        (body) => {
          setReply(body);
          onArrived?.();
        },
        () => setTimedOut(true),
      );
    } catch {
      setTimedOut(true);
    }
    const left = ASSISTANT_WAIT_MS - (Date.now() - started);
    const timer = left > 0 ? setTimeout(() => setTimedOut(true), left) : undefined;
    return () => {
      unsub?.();
      if (timer) clearTimeout(timer);
    };
  }, [groupId, postId, started, onArrived]);

  // 伺服器標成失敗（沒有金鑰、模型出錯或逾時）時寫的是固定說法，照一般提示顯示
  const failed =
    status === 'failed' || status === 'unavailable' || reply === ASSISTANT_UNAVAILABLE_COPY;
  if (reply && !failed) {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: theme.radius.md,
          backgroundColor: theme.colors.accentSoft,
          borderWidth: 1,
          borderColor: theme.colors.accent,
        }}
      >
        <Text
          style={{ color: theme.colors.accent, fontSize: 11, fontWeight: '700', marginBottom: 4 }}
        >
          {ASSISTANT_AUTHOR_NAME}
        </Text>
        <Text style={{ color: theme.colors.text, fontSize: 13, lineHeight: 18 }} numberOfLines={2}>
          {reply}
        </Text>
      </View>
    );
  }
  const unavailable = failed || timedOut;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {unavailable ? null : <AssistantPendingDots color={theme.colors.muted} size={5} />}
      <Text
        style={{ color: theme.colors.muted, fontSize: 12, flexShrink: 1 }}
        accessibilityLiveRegion="polite"
      >
        {unavailable ? ASSISTANT_UNAVAILABLE_COPY : ASSISTANT_PENDING_COPY}
      </Text>
    </View>
  );
}
