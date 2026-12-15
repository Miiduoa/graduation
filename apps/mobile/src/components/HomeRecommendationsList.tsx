import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  LayoutAnimation,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  HOME_RECOMMENDATION_LABELS,
  type HomeRecommendation,
} from '@campus/shared/src/homeRecommendations';
import { theme } from '../ui/theme';
import { kitSize, kitType } from '../ui/kit';
import { SkeletonPulse } from '../ui/motion';
import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

const STAGGER_MS = 60;

/** The system "reduce motion" setting; motion stays on until it is known to be off. */
function useSystemReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.resolve(AccessibilityInfo.isReduceMotionEnabled?.())
      .then((value) => {
        if (active && value) setReduced(true);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (value) => {
      if (active) setReduced(Boolean(value));
    });
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  return reduced;
}

export function HomeRecommendationsList({
  recommendations,
  loading = false,
  onOpen,
  onAsk,
}: {
  recommendations: readonly HomeRecommendation[];
  loading?: boolean;
  onOpen: (href: string) => void;
  /** Hands a card's prompt to the assistant; the ask pill shows only when set. */
  onAsk?: (prompt: string) => void;
}) {
  const s = useThemeStyleSheet(createStyles);
  const reduceMotion = useSystemReduceMotion();
  // A new ranking settles into place with a spring layout transition.
  const order = recommendations.map((item) => item.id).join('\n');
  const previousOrder = useRef(order);
  if (previousOrder.current !== order) {
    if (previousOrder.current && order && !reduceMotion) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.spring);
    }
    previousOrder.current = order;
  }

  if (!recommendations.length) {
    if (!loading) return null;
    return (
      <View
        style={s.section}
        accessible
        accessibilityLabel="正在整理推薦…"
        accessibilityState={{ busy: true }}
        testID="home-recommendations-skeleton"
      >
        <SkeletonPulse style={s.list}>
          {[0, 1].map((index) => (
            <View key={index} style={[s.row, s.main]}>
              <View style={s.kindColumn}>
                <View style={[s.skeletonBar, { width: 28 }]} />
              </View>
              <View style={s.body}>
                <View style={s.skeletonTitleLine}>
                  <View style={[s.skeletonBar, { width: '55%', height: 14 }]} />
                </View>
                <View style={s.skeletonSmallLine}>
                  <View style={[s.skeletonBar, { width: '75%' }]} />
                </View>
                <View style={s.skeletonSmallLine}>
                  <View style={[s.skeletonBar, { width: '40%' }]} />
                </View>
              </View>
            </View>
          ))}
        </SkeletonPulse>
      </View>
    );
  }

  return (
    <View style={s.section} testID="home-recommendations">
      <Text accessibilityRole="header" style={s.heading}>
        為你推薦
      </Text>
      <View style={s.list}>
        {recommendations.map((item, index) => (
          <RecommendationCard
            key={item.id}
            item={item}
            index={index}
            reduceMotion={reduceMotion}
            onOpen={onOpen}
            onAsk={onAsk}
            styles={s}
          />
        ))}
      </View>
    </View>
  );
}

function RecommendationCard({
  item,
  index,
  reduceMotion,
  onOpen,
  onAsk,
  styles: s,
}: {
  item: HomeRecommendation;
  index: number;
  reduceMotion: boolean;
  onOpen: (href: string) => void;
  onAsk?: (prompt: string) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const opacity = useAnimatedValue(0);
  const translateY = useAnimatedValue(8);
  const scale = useAnimatedValue(1);
  // The stagger belongs to the card's first appearance, not to later reorders.
  const delay = useRef(index * STAGGER_MS).current;

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      scale.setValue(1);
      return;
    }
    const entrance = Animated.parallel([
      Animated.spring(opacity, {
        toValue: 1,
        delay,
        speed: 14,
        bounciness: 0,
        overshootClamping: true,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        delay,
        stiffness: 180,
        damping: 18,
        mass: 1,
        useNativeDriver: true,
      }),
    ]);
    entrance.start();
    return () => entrance.stop();
  }, [reduceMotion, opacity, translateY, scale, delay]);

  const pressTo = (toValue: number) => {
    if (reduceMotion) return;
    Animated.spring(scale, { toValue, speed: 40, bounciness: 6, useNativeDriver: true }).start();
  };

  const prompt = item.assistantPrompt;
  return (
    <Animated.View style={[s.row, { opacity, transform: [{ translateY }, { scale }] }]}>
      {item.tone === 'urgent' ? <View style={s.urgentBar} pointerEvents="none" /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.title}，${item.reason}`}
        accessibilityHint={item.actionLabel}
        onPress={() => onOpen(item.href)}
        onPressIn={() => pressTo(0.98)}
        onPressOut={() => pressTo(1)}
        style={({ pressed }) => [s.main, pressed && s.pressed]}
      >
        <View style={s.kindColumn}>
          <Text style={s.kind}>{HOME_RECOMMENDATION_LABELS[item.kind]}</Text>
        </View>
        <View style={s.body}>
          <Text style={s.title}>{item.title}</Text>
          {item.detail ? <Text style={s.cardDetail}>{item.detail}</Text> : null}
          <Text style={s.why}>{`為什麼推薦：${item.reason}`}</Text>
          <Text style={s.action}>{item.actionLabel}</Text>
        </View>
      </Pressable>
      {prompt && onAsk ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="請 nuni 處理"
          accessibilityHint={item.title}
          onPress={() => onAsk(prompt)}
          style={({ pressed }) => [s.ask, pressed && s.pressed]}
        >
          <Text style={s.askText}>請 nuni 處理</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    section: { gap: 12 },
    heading: { ...kitType.label, fontWeight: '600', color: theme.colors.text },
    // Editorial list: hairline rules between rows, no boxed cards.
    list: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    row: {
      position: 'relative',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    urgentBar: {
      position: 'absolute',
      left: 0,
      top: 14,
      bottom: 14,
      width: 2,
      borderRadius: 1,
      backgroundColor: theme.colors.warning,
    },
    main: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      paddingHorizontal: 10,
      paddingVertical: 16,
      borderRadius: kitSize.controlRadius,
    },
    pressed: { backgroundColor: theme.colors.surfaceInteractive },
    kindColumn: { width: 56, minHeight: 20, justifyContent: 'center' },
    kind: {
      ...kitType.small,
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 1.5,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    body: { flex: 1, minWidth: 0, gap: 2 },
    title: { ...kitType.label, fontWeight: '600', color: theme.colors.text },
    cardDetail: { ...kitType.small, color: theme.colors.text, fontVariant: ['tabular-nums'] },
    why: { ...kitType.small, color: theme.colors.textSecondary },
    action: { ...kitType.small, fontWeight: '600', color: theme.colors.accent, marginTop: 4 },
    ask: {
      alignSelf: 'flex-start',
      minHeight: 44,
      justifyContent: 'center',
      marginLeft: 78,
      marginBottom: 12,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    askText: { ...kitType.small, fontWeight: '600', color: theme.colors.text },
    skeletonTitleLine: { height: 20, justifyContent: 'center' },
    skeletonSmallLine: { height: 18, justifyContent: 'center' },
    skeletonBar: { height: 10, borderRadius: 4, backgroundColor: theme.colors.surface2 },
  });
