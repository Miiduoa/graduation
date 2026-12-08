import React, { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { aiTokens } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { motionDuration, motionEasing, useAnimateNextLayout } from '../ui/motion';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

/**
 * Shared parts of the assistant's confirmation cards (calendar, batch calendar
 * and campus write drafts): a leading status badge, a cross-fade between states
 * and the collapsible scope note. docs/design/interface-v2-2026-12.md §4.
 */
export type AssistantActionTone = 'review' | 'progress' | 'success' | 'neutral' | 'warning';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TONE_ICON: Record<AssistantActionTone, IconName> = {
  review: 'hand-left-outline',
  progress: 'sync-outline',
  success: 'checkmark-circle',
  neutral: 'remove-circle-outline',
  warning: 'alert-circle-outline',
};

function toneColors(tone: AssistantActionTone): { fg: string; bg: string } {
  switch (tone) {
    case 'review':
      return { fg: aiTokens.ai, bg: aiTokens.aiSoft };
    case 'success':
      return { fg: aiTokens.success, bg: aiTokens.successSoft };
    case 'warning':
      return { fg: aiTokens.warning, bg: aiTokens.warningSoft };
    case 'progress':
      return { fg: aiTokens.textSecondary, bg: aiTokens.panel };
    case 'neutral':
      return { fg: aiTokens.muted, bg: aiTokens.panel };
  }
}

/**
 * Icon plus words, never colour alone. Not a live region: each card already
 * announces its own state text, and a second announcement would repeat it.
 */
export function AssistantStatusBadge({
  tone,
  label,
}: {
  tone: AssistantActionTone;
  label: string;
}) {
  useThemeVersion();
  const { fg, bg } = toneColors(tone);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`狀態：${label}`}
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: aiTokens.radius.pill,
        backgroundColor: bg,
      }}
    >
      <Ionicons name={TONE_ICON[tone]} size={13} color={fg} />
      <Text style={{ color: fg, fontSize: 12, lineHeight: 16, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

/**
 * Fades the content in again whenever `stateKey` changes, so a state swap reads
 * as one change instead of a jump. Never on first mount (restored cards appear at
 * once) and not with reduced motion, where the new state is shown directly.
 */
export function AssistantStateFade({
  stateKey,
  style,
  children,
}: {
  stateKey: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const opacity = useAnimatedValue(1);
  const shown = useRef(stateKey);
  // A layout effect hides the new content before the first frame paints it.
  useLayoutEffect(() => {
    if (shown.current === stateKey) return;
    shown.current = stateKey;
    if (reducedMotion) return;
    opacity.setValue(0);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: motionDuration.normal,
      easing: motionEasing.enter,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => {
      animation.stop();
      opacity.setValue(1);
    };
  }, [opacity, reducedMotion, stateKey]);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

/** The fixed scope disclaimer, folded behind 「這項操作的範圍」. */
export function AssistantScopeNote({ children }: { children: string }) {
  useThemeVersion();
  const [open, setOpen] = useState(false);
  const animateNext = useAnimateNextLayout();
  return (
    <View>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel="這項操作的範圍"
        accessibilityState={{ expanded: open }}
        pressScale={1}
        hitSlop={{ left: 8, right: 8 }}
        onPress={() => {
          animateNext();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Ionicons name="information-circle-outline" size={15} color={aiTokens.textSecondary} />
        <Text style={{ color: aiTokens.textSecondary, fontSize: 13, fontWeight: '600' }}>
          這項操作的範圍
        </Text>
        <DisclosureChevron expanded={open} color={aiTokens.textSecondary} size={13} />
      </ActionPressable>
      {open ? (
        <Text style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 20 }}>{children}</Text>
      ) : null}
    </View>
  );
}
