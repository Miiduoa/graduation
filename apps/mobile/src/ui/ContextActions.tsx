import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  CONTEXT_ACTIONS_LEAD,
  contextActionPrompt,
  contextActions,
  type ContextAction,
  type ContextActionContext,
  type ContextScreen,
} from '@campus/shared/src/contextActions';
import { aiOverlay } from '../app/useAIOverlay';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useHaptics } from './haptics';
import {
  motionDuration,
  motionEasing,
  motionEntranceDistance,
  motionPressScale,
  motionSpring,
  motionStagger,
} from './motion/tokens';

export type ContextActionsProps = {
  screen: ContextScreen;
  ctx?: ContextActionContext;
  style?: StyleProp<ViewStyle>;
};

/** 與 web 的 globals.css token 對應的顏色 */
const palette = {
  light: {
    text: '#1c1d1f',
    surface: '#ffffff',
    pressed: '#eaeae7',
    border: '#b9bab5',
  },
  dark: {
    text: '#f2f2f0',
    surface: '#1a1b1d',
    pressed: '#26272b',
    border: '#55565a',
  },
} as const;

type Palette = (typeof palette)[keyof typeof palette];

type PillProps = {
  action: ContextAction;
  index: number;
  reduced: boolean;
  colors: Palette;
  onPress: (action: ContextAction) => void;
};

function ContextPill({ action, index, reduced, colors, onPress }: PillProps) {
  const enter = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;

  // 進場：每項延遲 30ms，總延遲不超過 150ms。減少動態時直接顯示。
  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      return undefined;
    }
    enter.setValue(0);
    const animation = Animated.timing(enter, {
      toValue: 1,
      delay: Math.min(index * motionStagger.step, motionStagger.max),
      duration: motionDuration.enter,
      easing: motionEasing.enter,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enter, index, reduced]);

  const pressTo = useCallback(
    (toValue: number) => {
      if (reduced) return;
      Animated.spring(scale, {
        toValue,
        stiffness: motionSpring.press.stiffness,
        damping: motionSpring.press.damping,
        mass: motionSpring.press.mass,
        useNativeDriver: true,
      }).start();
    },
    [reduced, scale],
  );

  const translateY = enter.interpolate({
    inputRange: [0, 1],
    outputRange: [motionEntranceDistance, 0],
  });

  return (
    <Animated.View style={{ opacity: enter, transform: [{ translateY }, { scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityHint={
          action.kind === 'write'
            ? '開啟 nuni 並帶入問題，確認後才會執行'
            : '開啟 nuni 並帶入問題'
        }
        hitSlop={4}
        onPress={() => onPress(action)}
        onPressIn={() => pressTo(motionPressScale.button)}
        onPressOut={() => pressTo(1)}
        style={({ pressed }) => [
          styles.pill,
          {
            backgroundColor: pressed ? colors.pressed : colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        <Text maxFontSizeMultiplier={1.4} style={[styles.pillText, { color: colors.text }]}>
          {action.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/**
 * 情境式快速動作列。
 * 按下後只會開啟應用內助理並帶入 prompt；
 * 寫入類動作由助理出示確認卡片後才會執行。
 */
export function ContextActions({ screen, ctx, style }: ContextActionsProps) {
  const reduced = useReducedMotion();
  const haptics = useHaptics();
  const colors = palette[useColorScheme() === 'dark' ? 'dark' : 'light'];

  const { courseName, assignmentTitle, dueAt, remainingCredits, shopName, topic } = ctx ?? {};
  const actions = useMemo(
    () =>
      contextActions(screen, {
        courseName,
        assignmentTitle,
        dueAt,
        remainingCredits,
        shopName,
        topic,
      }),
    [screen, courseName, assignmentTitle, dueAt, remainingCredits, shopName, topic],
  );

  const handlePress = useCallback(
    (action: ContextAction) => {
      haptics.selection();
      aiOverlay.open({
        mode: 'chat',
        prompt: contextActionPrompt(action),
        source: `context-actions:${screen}`,
      });
    },
    [haptics, screen],
  );

  if (actions.length === 0) return null;

  return (
    <View style={style} accessibilityLabel={CONTEXT_ACTIONS_LEAD}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        decelerationRate="fast"
        contentContainerStyle={styles.row}
      >
        {actions.map((action, index) => (
          <ContextPill
            key={action.id}
            action={action}
            index={index}
            reduced={reduced}
            colors={colors}
            onPress={handlePress}
          />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    columnGap: 8,
    paddingVertical: 2,
  },
  pill: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
});

export default ContextActions;
