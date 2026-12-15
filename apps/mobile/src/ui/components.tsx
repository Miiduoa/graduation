/* eslint-disable */
import React, {
  Component,
  ErrorInfo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Animated,
  Pressable,
  Text,
  TextInput,
  View,
  Easing,
  ScrollView,
  ActivityIndicator,
  Platform,
  StyleSheet,
  Image,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { pageTitleFont } from './styles';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { ActionPressable } from './interactive/ActionPressable';
import { SkeletonPulse, useEntrance } from './motion';
import { motionPressScale } from './motion/tokens';

function useSafeInsetsOrDefault() {
  const value = React.useContext(SafeAreaInsetsContext);
  return value ?? { top: 0, right: 0, bottom: 0, left: 0 };
}
import { theme, shadowStyle, softShadowStyle, getThemeVersion, subscribeToTheme } from './theme';

function useVisualTheme() {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
}

/** Pressed fill that stays visible in dark mode, where surfaceMuted is darker than surface. */
function pressedSurface() {
  return theme.mode === 'dark' ? theme.colors.surface2 : theme.colors.surfaceMuted;
}

/** 本地 ComfyUI／Flux 極簡留白 master，供 EmptyState 等復用（單檔、不重複匯入多圖） */
const CALM_WHITESPACE_HERO = require('../../assets/empty_whitespace_hero.png');
import { formatCountdown } from '../utils/format';
export { LoadingOverlay } from './feedback/LoadingOverlay';
export { PuWebView, type PuWebViewProps } from './PuWebView';
export { ToggleSwitch } from './interactive/ToggleSwitch';
export { SegmentedControl } from './interactive/SegmentedControl';

type SpinnerSize = number | 'small' | 'large';

/** Native ActivityIndicator pixel boxes, so the reduced-motion glyph keeps the same footprint. */
const SPINNER_PIXELS = { small: 20, large: 36 } as const;

/** Props that remove purely decorative visuals from every screen-reader traversal. */
const DECORATIVE_A11Y = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Native spinner, or a same-size static clock glyph while reduced motion is requested. */
function ActivityGlyph({ size, color }: { size: SpinnerSize; color: string }) {
  const reducedMotion = useReducedMotion();
  const pixels = typeof size === 'number' ? size : SPINNER_PIXELS[size];
  return (
    <View
      {...DECORATIVE_A11Y}
      pointerEvents="none"
      style={{ width: pixels, height: pixels, alignItems: 'center', justifyContent: 'center' }}
    >
      {reducedMotion ? (
        <Ionicons name="time-outline" size={pixels} color={color} />
      ) : (
        <ActivityIndicator size={size} color={color} />
      )}
    </View>
  );
}

/** One named, busy progress element; callers place only their own loading content inside. */
function BusyStatus(props: {
  title: string;
  detail?: string;
  hint?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.title}
      accessibilityValue={props.detail ? { text: props.detail } : undefined}
      accessibilityHint={props.hint}
      accessibilityState={{ busy: true }}
      style={props.style}
    >
      {props.children}
    </View>
  );
}

/** Standalone waiting indicator with its own progress semantics. */
export function Spinner({
  size = 24,
  color = theme.colors.accent,
  accessibilityLabel = '載入中',
}: {
  size?: SpinnerSize;
  color?: string;
  accessibilityLabel?: string;
}) {
  useVisualTheme();
  return (
    <BusyStatus
      title={accessibilityLabel}
      style={{ alignItems: 'center', justifyContent: 'center' }}
    >
      <ActivityGlyph size={size} color={color} />
    </BusyStatus>
  );
}

/** 全螢幕載入（App 根層、導覽 fallback 等共用，維持品牌色與字型階梯一致） */
export function FullScreenLoader(props: { message?: string }) {
  useVisualTheme();
  const message = props.message ?? '載入中';
  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: theme.colors.bg,
        paddingHorizontal: theme.layout.screenHorizontalPadding,
      }}
    >
      <BusyStatus
        title={message}
        style={{ maxWidth: '100%', alignItems: 'center', gap: theme.space.md }}
      >
        <ActivityGlyph size="large" color={theme.colors.accent} />
        <Text
          style={{
            ...theme.typography.bodySmall,
            flexShrink: 1,
            color: theme.colors.muted,
            textAlign: 'center',
          }}
        >
          {message}
        </Text>
      </BusyStatus>
    </View>
  );
}

export function Screen(props: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  noPadding?: boolean;
  headerRight?: React.ReactNode;
}) {
  useVisualTheme();
  const insets = useSafeInsetsOrDefault();
  // The tab bar sits in normal layout flow, so inside tabs only breathing room is added.
  // Outside tabs the home indicator inset is added instead.
  const tabBarHeight = React.useContext(BottomTabBarHeightContext);
  const bottomPad = tabBarHeight === undefined ? insets.bottom + theme.space.lg : theme.space.lg;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      {(props.title || props.headerRight) && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: theme.layout.screenHorizontalPadding,
            paddingTop: Math.max(insets.top, 8) + theme.space.sm,
            paddingBottom: theme.space.md,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.separator,
            backgroundColor: theme.colors.bg,
          }}
        >
          <View style={{ flex: 1 }}>
            {props.title && (
              <Text
                accessibilityRole="header"
                style={{
                  fontFamily: pageTitleFont,
                  fontSize: theme.typography.display.fontSize,
                  lineHeight: theme.typography.display.lineHeight,
                  fontWeight: theme.typography.display.fontWeight ?? '700',
                  letterSpacing: theme.typography.display.letterSpacing,
                  color: theme.colors.text,
                }}
              >
                {props.title}
              </Text>
            )}
            {props.subtitle && (
              <Text
                style={{
                  fontSize: theme.typography.bodySmall.fontSize,
                  lineHeight: theme.typography.bodySmall.lineHeight,
                  color: theme.colors.textSecondary,
                  marginTop: theme.space.xxs,
                }}
              >
                {props.subtitle}
              </Text>
            )}
          </View>
          {props.headerRight}
        </View>
      )}
      <View
        style={{
          flex: 1,
          paddingHorizontal: props.noPadding ? 0 : theme.layout.screenHorizontalPadding,
          paddingTop: props.noPadding ? 0 : theme.layout.contentPaddingTop,
          paddingBottom: props.noPadding ? 0 : bottomPad,
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

export function Card(props: {
  title?: string;
  subtitle?: string;
  children?: React.ReactNode;
  accessibilityLabel?: string;
  variant?: 'default' | 'elevated' | 'outlined' | 'filled' | 'accent';
  onPress?: () => void;
  icon?: string;
  iconColor?: string;
}) {
  useVisualTheme();
  const variant = props.variant ?? 'default';

  const variantStyles = {
    default: {
      shell: {},
      surface: {
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      },
    },
    elevated: {
      shell: {},
      surface: {
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
    },
    outlined: {
      shell: {},
      surface: {
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
    },
    filled: {
      shell: {},
      surface: {
        backgroundColor: theme.colors.surfaceMuted,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      },
    },
    accent: {
      shell: {},
      surface: {
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        borderLeftWidth: 3,
        borderLeftColor: theme.colors.accent,
      },
    },
  };

  const style = variantStyles[variant];
  const accessibilityLabel =
    props.accessibilityLabel ||
    (props.title && props.subtitle ? `${props.title}, ${props.subtitle}` : props.title);

  const content = (
    <View style={{ borderRadius: theme.radius.lg, ...style.shell }}>
      <View
        accessible={!!props.title && !props.children}
        accessibilityRole={props.title && !props.children ? 'header' : undefined}
        accessibilityLabel={props.children ? undefined : accessibilityLabel}
        style={{
          padding: theme.layout.cardPadding,
          borderRadius: theme.radius.lg,
          gap: theme.space.sm,
          overflow: 'hidden',
          ...style.surface,
        }}
      >
        {props.title || props.icon ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
            {props.icon && (
              <Ionicons
                name={props.icon as any}
                size={17}
                color={props.iconColor ?? theme.colors.accent}
              />
            )}
            {props.title ? (
              <Text
                style={{
                  flex: 1,
                  fontSize: theme.typography.h3.fontSize,
                  fontWeight: theme.typography.h3.fontWeight ?? '600',
                  lineHeight: theme.typography.h3.lineHeight,
                  letterSpacing: theme.typography.h3.letterSpacing,
                  color: theme.colors.text,
                }}
                accessibilityRole="header"
              >
                {props.title}
              </Text>
            ) : null}
          </View>
        ) : null}
        {props.subtitle ? (
          <Text
            style={{
              color: theme.colors.textSecondary,
              lineHeight: theme.typography.bodySmall.lineHeight,
              fontSize: theme.typography.bodySmall.fontSize,
            }}
          >
            {props.subtitle}
          </Text>
        ) : null}
        {props.children}
      </View>
    </View>
  );

  if (props.onPress) {
    return (
      <ActionPressable
        onPress={props.onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        pressScale={motionPressScale.card}
        style={{ minHeight: 44 }}
      >
        {content}
      </ActionPressable>
    );
  }

  return content;
}

export function Pill(props: {
  text?: string;
  label?: string;
  kind?: 'default' | 'accent' | 'success' | 'muted' | 'danger' | 'warning';
  size?: 'sm' | 'md';
  icon?: string;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  useVisualTheme();
  const kind = props.selected ? 'accent' : (props.kind ?? 'default');
  const size = props.size ?? 'md';
  const contentText = props.text ?? props.label ?? '';

  const kindStyles = {
    default: {
      bg: theme.colors.surfaceMuted,
      color: theme.colors.textSecondary,
      borderColor: theme.colors.border,
    },
    accent: {
      bg: theme.colors.accentSoft,
      color: theme.colors.accent,
      borderColor: 'transparent',
    },
    success: {
      bg: theme.colors.successSoft,
      color: theme.colors.success,
      borderColor: 'transparent',
    },
    muted: {
      bg: 'transparent',
      color: theme.colors.muted,
      borderColor: theme.colors.border,
    },
    danger: {
      bg: theme.colors.dangerSoft,
      color: theme.colors.danger,
      borderColor: 'transparent',
    },
    warning: {
      bg: theme.colors.warningSoft,
      color: theme.colors.warning,
      borderColor: 'transparent',
    },
  };

  const sizeStyles = {
    sm: { px: 7, py: 2, fontSize: 11 },
    md: { px: 10, py: 4, fontSize: 12 },
  };

  const kStyle = kindStyles[kind] || kindStyles.default;
  const sStyle = sizeStyles[size];

  return (
    <View
      style={[
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space.xs,
          paddingHorizontal: sStyle.px,
          paddingVertical: sStyle.py,
          borderRadius: theme.radius.sm,
          backgroundColor: kStyle.bg,
          borderWidth: kStyle.borderColor === 'transparent' ? 0 : StyleSheet.hairlineWidth,
          borderColor: kStyle.borderColor,
        },
        props.style,
      ]}
      accessibilityRole="text"
    >
      {props.icon && (
        <Ionicons name={props.icon as any} size={sStyle.fontSize} color={kStyle.color} />
      )}
      <Text
        style={{
          color: kStyle.color,
          fontSize: sStyle.fontSize,
          fontWeight: '600',
          letterSpacing: 0.1,
        }}
      >
        {contentText}
      </Text>
    </View>
  );
}

export function Button(props: {
  text: string;
  onPress?: () => void | Promise<void>;
  /** Distinguishes otherwise identical action buttons for screen readers. */
  accessibilityLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'accent-ghost' | 'outline';
  size?: 'default' | 'small' | 'large';
  icon?: string;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  useVisualTheme();
  const reducedMotion = useReducedMotion();
  const kind = props.kind ?? 'secondary';
  const disabled = !!props.disabled || !!props.loading;
  const inactive = !!props.disabled && !props.loading;
  const size = props.size ?? 'default';

  const bgColors: Record<string, string> = {
    primary: theme.colors.accent,
    secondary: theme.colors.surface,
    danger: theme.colors.danger,
    ghost: 'transparent',
    'accent-ghost': theme.colors.accentSoft,
    outline: 'transparent',
  };
  const textColors: Record<string, string> = {
    primary: theme.colors.onAccent,
    secondary: theme.colors.text,
    danger: theme.colors.onDanger,
    ghost: theme.colors.text,
    'accent-ghost': theme.colors.accent,
    outline: theme.colors.text,
  };
  const pressedBg: Record<string, string> = {
    primary: theme.colors.accentHover,
    secondary: theme.colors.surface2,
    danger: theme.colors.danger,
    ghost: theme.colors.surface2,
    'accent-ghost': theme.colors.accentSoft,
    outline: theme.colors.surface2,
  };
  const borderColors: Record<string, string> = {
    primary: 'transparent',
    secondary: theme.colors.border,
    danger: 'transparent',
    ghost: 'transparent',
    'accent-ghost': 'transparent',
    outline: theme.colors.border,
  };

  const sizeStyles = {
    small: {
      paddingVertical: theme.space.xs,
      paddingHorizontal: theme.space.md,
      fontSize: theme.typography.bodySmall.fontSize,
      radius: theme.radius.sm,
    },
    default: {
      paddingVertical: theme.space.sm,
      paddingHorizontal: theme.space.lg,
      fontSize: theme.typography.body.fontSize,
      radius: theme.radius.md,
    },
    large: {
      paddingVertical: theme.space.md,
      paddingHorizontal: theme.space.xl,
      fontSize: theme.typography.h3.fontSize,
      radius: theme.radius.lg,
    },
  };

  const s = sizeStyles[size];

  return (
    <ActionPressable
      disabled={disabled}
      onPress={props.onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled, busy: !!props.loading }}
      accessibilityLabel={props.accessibilityLabel ?? props.text}
      accessibilityValue={props.loading ? { text: '處理中' } : undefined}
      style={({ pressed }) => [
        {
          paddingVertical: s.paddingVertical,
          paddingHorizontal: s.paddingHorizontal,
          borderRadius: s.radius,
          backgroundColor: inactive
            ? theme.colors.disabledBg
            : pressed
              ? pressedBg[kind]
              : bgColors[kind],
          borderWidth: kind === 'ghost' ? 0 : 1,
          borderColor: borderColors[kind],
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: theme.space.xs,
          alignSelf: props.fullWidth ? 'stretch' : 'flex-start',
          minHeight: 44,
          minWidth: 44,
          maxWidth: '100%',
          flexShrink: 1,
          opacity: pressed && !disabled && kind === 'danger' ? 0.85 : 1,
        },
        props.style,
      ]}
    >
      {props.icon ? (
        <Ionicons
          name={props.icon as any}
          size={s.fontSize + 1}
          color={inactive ? theme.colors.disabledText : textColors[kind]}
          accessible={false}
        />
      ) : null}
      <Text
        style={{
          color: inactive ? theme.colors.disabledText : textColors[kind],
          fontWeight: '600',
          fontSize: s.fontSize,
          letterSpacing: 0,
          flexShrink: 1,
          textAlign: 'center',
        }}
      >
        {props.text}
      </Text>
      {props.loading && <ButtonActivity color={textColors[kind]} reducedMotion={reducedMotion} />}
    </ActionPressable>
  );
}

/** Decorative progress stays outside layout so the action never changes size. */
function ButtonActivity({ color, reducedMotion }: { color: string; reducedMotion: boolean }) {
  const opacity = useRef(new Animated.Value(0.65)).current;
  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(0.85);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(opacity, {
          toValue: 0.4,
          duration: 650,
          useNativeDriver: true,
          isInteraction: false,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [opacity, reducedMotion]);
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 4,
        height: 2,
        borderRadius: 1,
        backgroundColor: color,
        opacity,
      }}
    />
  );
}

/** List-shaped hint: avatar block plus two text lines. The group pulses gently (static with reduced motion); no shimmer sweep. */
const LOADING_ROW_LINES = [
  { title: '68%', detail: '44%' },
  { title: '54%', detail: '72%' },
  { title: '76%', detail: '38%' },
] as const;

function LoadingRowPlaceholder({ index }: { index: number }) {
  const lines = LOADING_ROW_LINES[index % LOADING_ROW_LINES.length];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space.md,
        paddingVertical: 13,
        borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
      }}
    >
      <Skeleton width={32} height={32} borderRadius={theme.radius.sm} />
      <View style={{ flex: 1, minWidth: 0, gap: theme.space.sm }}>
        <Skeleton width={lines.title} height={13} borderRadius={theme.radius.xs} />
        <Skeleton width={lines.detail} height={10} borderRadius={theme.radius.xs} />
      </View>
    </View>
  );
}

export function LoadingState(props: {
  title?: string;
  subtitle?: string;
  hint?: string;
  rows?: number;
}) {
  useVisualTheme();
  const requestedRows = props.rows ?? 3;
  const rows = Number.isFinite(requestedRows) ? Math.max(0, Math.floor(requestedRows)) : 3;
  const title = props.title ?? '載入中';
  const subtitle = props.subtitle ?? '正在取得資料…';
  return (
    <BusyStatus
      title={title}
      detail={subtitle}
      hint={props.hint}
      style={{ gap: theme.space.lg, paddingVertical: theme.space.xl }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.md }}>
        <ActivityGlyph size={28} color={theme.colors.accent} />
        <View style={{ flex: 1, minWidth: 0, gap: theme.space.xs }}>
          <Text style={{ ...theme.typography.h3, color: theme.colors.text }}>{title}</Text>
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
            {subtitle}
          </Text>
        </View>
      </View>
      {rows > 0 ? (
        <SkeletonPulse style={{ gap: theme.space.sm }}>
          {Array.from({ length: rows }, (_, i) => (
            <LoadingRowPlaceholder key={i} index={i} />
          ))}
        </SkeletonPulse>
      ) : null}
    </BusyStatus>
  );
}

/**
 * Default explanations per variant. An empty result is a fact, not a failure: only
 * the explicit `error` variant mentions trying again.
 */
const EMPTY_STATE_SUBTITLES = {
  default: '有新的內容時會顯示在這裡。',
  search: '換個關鍵字再找找看。',
  filter: '調整篩選條件後再看看。',
  error: '目前無法讀取，請稍後重試。',
} as const;

export function EmptyState(props: {
  title?: string;
  subtitle?: string;
  hint?: string;
  actionText?: string;
  onAction?: () => void;
  icon?: string;
  variant?: 'default' | 'search' | 'filter' | 'error';
  /** 於「一般」空狀態顯示極簡留白插畫（不適用 error／搜尋／篩選 variant） */
  showCalmHero?: boolean;
}) {
  useVisualTheme();
  const { width: windowWidth } = useWindowDimensions();
  const getIconAndColor = () => {
    switch (props.variant) {
      case 'search':
        return { icon: props.icon ?? 'search-outline', color: theme.colors.muted };
      case 'filter':
        return { icon: props.icon ?? 'filter-outline', color: theme.colors.accent };
      case 'error':
        return { icon: props.icon ?? 'alert-circle-outline', color: theme.colors.danger };
      default:
        return { icon: props.icon ?? 'cube-outline', color: theme.colors.muted };
    }
  };

  const { icon, color } = getIconAndColor();
  const useHero =
    props.showCalmHero === true &&
    props.variant !== 'search' &&
    props.variant !== 'filter' &&
    props.variant !== 'error';
  const heroMaxW = Math.max(
    0,
    Math.min(300, windowWidth - theme.layout.screenHorizontalPadding * 2),
  );
  const heroH = Math.round((heroMaxW * 576) / 1024);

  return (
    <View
      style={{
        gap: theme.space.md,
        alignItems: 'center',
        paddingVertical: theme.space.xxxl + theme.space.sm,
        paddingHorizontal: theme.layout.screenHorizontalPadding,
      }}
    >
      {useHero ? (
        <Image
          {...DECORATIVE_A11Y}
          source={CALM_WHITESPACE_HERO}
          accessibilityIgnoresInvertColors
          resizeMode="cover"
          style={{
            width: heroMaxW,
            height: heroH,
            borderRadius: theme.radius.lg,
            marginBottom: theme.space.sm,
            opacity: theme.mode === 'dark' ? 0.88 : 1,
          }}
        />
      ) : (
        <View {...DECORATIVE_A11Y} style={{ marginBottom: theme.space.xs }}>
          <Ionicons name={icon as any} size={30} color={color} />
        </View>
      )}
      <Text
        style={{
          color: theme.colors.text,
          fontSize: theme.typography.h2.fontSize,
          lineHeight: theme.typography.h2.lineHeight,
          fontWeight: '600',
          textAlign: 'center',
          letterSpacing: theme.typography.h2.letterSpacing,
        }}
      >
        {props.title ?? '目前沒有資料'}
      </Text>
      <Text
        style={{
          color: theme.colors.muted,
          fontSize: 14,
          textAlign: 'center',
          lineHeight: 22,
          maxWidth: 300,
        }}
      >
        {props.subtitle ?? EMPTY_STATE_SUBTITLES[props.variant ?? 'default']}
      </Text>
      {props.hint && (
        <Text
          style={{
            color: theme.colors.muted,
            fontSize: 12,
            textAlign: 'center',
            marginTop: theme.space.xs,
          }}
        >
          {props.hint}
        </Text>
      )}
      {props.actionText && (
        <View style={{ marginTop: theme.space.lg }}>
          <Button text={props.actionText} onPress={props.onAction} kind="primary" />
        </View>
      )}
    </View>
  );
}

export type ErrorType = 'network' | 'server' | 'auth' | 'notFound' | 'permission' | 'unknown';

/**
 * Shared error copy in plain language: what happened, then what the person can do.
 * Each default action describes exactly what the button does; callers that send
 * the person somewhere else pass their own `actionText`.
 */
const ERROR_CONFIGS: Record<
  ErrorType,
  { icon: string; title: string; subtitle: string; hint: string; actionText: string }
> = {
  network: {
    icon: 'cloud-offline-outline',
    title: '無法連線',
    subtitle: '目前沒有網路，或服務暫時沒有回應。',
    hint: '連上網路後再重試一次。',
    actionText: '重試',
  },
  server: {
    icon: 'server-outline',
    title: '服務暫時無法使用',
    subtitle: '這次沒有取得資料。',
    hint: '通常稍後就會恢復，可以再重試一次。',
    actionText: '重試',
  },
  auth: {
    icon: 'lock-closed-outline',
    title: '需要登入',
    subtitle: '登入後才能使用這項功能。',
    hint: '',
    actionText: '前往登入',
  },
  notFound: {
    icon: 'search-outline',
    title: '找不到內容',
    subtitle: '這項內容不存在，或已經移除。',
    hint: '',
    actionText: '返回',
  },
  permission: {
    icon: 'shield-outline',
    title: '沒有查看權限',
    subtitle: '你的帳號目前無法查看這項內容。',
    hint: '需要存取時，請聯絡負責的學校單位。',
    actionText: '返回',
  },
  unknown: {
    icon: 'alert-circle-outline',
    title: '發生錯誤',
    subtitle: '讀取資料失敗',
    hint: '請稍後重試。',
    actionText: '重試',
  },
};

export function ErrorState(props: {
  title?: string;
  subtitle?: string;
  hint?: string;
  actionText?: string;
  onAction?: () => void;
  errorType?: ErrorType;
  type?: ErrorType;
  errorCode?: string;
  showDetails?: boolean;
}) {
  useVisualTheme();
  const errorType = props.errorType ?? props.type ?? 'unknown';
  const config = ERROR_CONFIGS[errorType];

  const title = props.title ?? config.title;
  const subtitle = props.subtitle ?? config.subtitle;
  const hint = props.hint ?? config.hint;
  const actionText = props.actionText ?? config.actionText;

  return (
    <View
      style={{ gap: theme.space.md, paddingVertical: theme.space.xl }}
      accessibilityRole="alert"
    >
      <View
        style={{
          padding: theme.space.md,
          borderRadius: theme.radius.lg,
          backgroundColor: theme.colors.surface,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderLeftWidth: 3,
          borderLeftColor: theme.colors.danger,
          gap: theme.space.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <View style={{ width: 22, paddingTop: 2, alignItems: 'center' }}>
            <Ionicons name={config.icon as any} size={18} color={theme.colors.danger} />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: theme.typography.h3.fontSize,
                lineHeight: theme.typography.h3.lineHeight,
                fontWeight: '600',
                color: theme.colors.text,
              }}
            >
              {title}
            </Text>
            <Text
              style={{
                color: theme.colors.textSecondary,
                fontSize: theme.typography.bodySmall.fontSize,
                lineHeight: theme.typography.bodySmall.lineHeight,
                marginTop: 2,
              }}
            >
              {subtitle}
            </Text>
          </View>
        </View>

        {hint ? (
          <Text
            style={{
              color: theme.colors.muted,
              lineHeight: theme.typography.bodySmall.lineHeight,
              fontSize: theme.typography.bodySmall.fontSize,
              paddingLeft: 32,
            }}
          >
            {hint}
          </Text>
        ) : null}

        {props.showDetails && props.errorCode && (
          <View
            style={{
              marginLeft: 32,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.colors.surfaceMuted,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Text
              style={{
                color: theme.colors.muted,
                fontSize: 11,
                fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
              }}
            >
              錯誤代碼：{props.errorCode}
            </Text>
          </View>
        )}

        {props.onAction && (
          <View style={{ marginTop: theme.space.xs, paddingLeft: 32 }}>
            <Button text={actionText} onPress={props.onAction} kind="primary" size="small" />
          </View>
        )}
      </View>
    </View>
  );
}

export function SectionTitle(props: { text: string }) {
  useVisualTheme();
  return (
    <Text
      style={{
        color: theme.colors.muted,
        fontWeight: '600',
        fontSize: theme.typography.labelSmall.fontSize,
        lineHeight: theme.typography.labelSmall.lineHeight,
        letterSpacing: 0.4,
      }}
    >
      {props.text}
    </Text>
  );
}

export function SearchBar(props: {
  value: string;
  onChange?: (t: string) => void;
  onChangeText?: (t: string) => void;
  placeholder?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onFocus?: () => void;
  onSubmit?: () => void;
}) {
  useVisualTheme();
  const [isFocused, setIsFocused] = useState(false);
  const input = useRef<TextInput>(null);
  const handleChange = (value: string) => {
    if (!props.disabled) (props.onChangeText ?? props.onChange)?.(value);
  };

  return (
    <View
      style={{
        borderRadius: theme.radius.md,
        backgroundColor: props.disabled ? theme.colors.surfaceMuted : theme.colors.surface,
        paddingLeft: theme.space.md,
        paddingRight: theme.space.xs,
        paddingVertical: 2,
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space.sm,
        borderWidth: 1,
        borderColor: isFocused && !props.disabled ? theme.colors.accent : theme.colors.border,
      }}
    >
      <Ionicons
        name="search"
        accessible={false}
        size={17}
        color={isFocused && !props.disabled ? theme.colors.accent : theme.colors.muted}
      />
      <TextInput
        ref={input}
        value={props.value}
        onChangeText={handleChange}
        editable={!props.disabled}
        accessibilityRole="search"
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder ?? '搜尋'}
        accessibilityState={{ disabled: !!props.disabled }}
        placeholder={props.placeholder ?? '搜尋'}
        placeholderTextColor={theme.colors.muted}
        onFocus={() => {
          if (props.disabled) return;
          setIsFocused(true);
          props.onFocus?.();
        }}
        onBlur={() => setIsFocused(false)}
        onSubmitEditing={() => {
          if (!props.disabled) props.onSubmit?.();
        }}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        style={{
          flex: 1,
          color: theme.colors.text,
          fontSize: 15,
          padding: 0,
          minHeight: 44,
        }}
      />
      {props.value.length > 0 ? (
        <Pressable
          onPress={() => {
            if (props.disabled) return;
            handleChange('');
            input.current?.focus();
          }}
          disabled={props.disabled}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: theme.radius.sm,
            backgroundColor: pressed && !props.disabled ? theme.colors.surface2 : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          })}
          accessibilityRole="button"
          accessibilityLabel="清除搜尋"
          accessibilityState={{ disabled: !!props.disabled }}
        >
          <Ionicons name="close" accessible={false} size={15} color={theme.colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function CountdownTimer(props: { targetDate: Date; label?: string; onExpire?: () => void }) {
  useVisualTheme();
  const [countdown, setCountdown] = useState(formatCountdown(props.targetDate));

  useEffect(() => {
    const timer = setInterval(() => {
      const newCountdown = formatCountdown(props.targetDate);
      setCountdown(newCountdown);
      if (newCountdown.isExpired && props.onExpire) {
        props.onExpire();
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [props.targetDate, props.onExpire]);

  if (countdown.isExpired) {
    return (
      <View style={{ alignItems: 'center', padding: theme.space.md }}>
        <Pill text="已截止" kind="danger" />
      </View>
    );
  }

  const units = [
    { value: countdown.days, label: '天' },
    { value: countdown.hours, label: '時' },
    { value: countdown.minutes, label: '分' },
    { value: countdown.seconds, label: '秒' },
  ];

  return (
    <View style={{ alignItems: 'center' }}>
      {props.label ? (
        <Text
          style={{
            color: theme.colors.muted,
            marginBottom: theme.space.md,
            fontSize: 12,
            fontWeight: '500',
          }}
        >
          {props.label}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: theme.space.sm }}>
        {units.map((unit) => (
          <View
            key={unit.label}
            style={{
              alignItems: 'center',
              minWidth: 52,
              paddingVertical: theme.space.sm,
              paddingHorizontal: theme.space.xs,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Text
              style={{
                color: theme.colors.text,
                fontWeight: '700',
                fontSize: 20,
                letterSpacing: 0,
                fontVariant: ['tabular-nums'],
              }}
            >
              {String(unit.value).padStart(2, '0')}
            </Text>
            <Text
              style={{
                color: theme.colors.muted,
                fontSize: 11,
                marginTop: theme.space.xxs,
                fontWeight: '500',
              }}
            >
              {unit.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function ProgressRing(props: {
  progress: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  showLabel?: boolean;
}) {
  useVisualTheme();
  const size = props.size ?? 60;
  const strokeWidth = props.strokeWidth ?? 5;
  const color = props.color ?? theme.colors.accent;
  const progress = Math.min(1, Math.max(0, props.progress));
  const showLabel = props.showLabel !== false;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: strokeWidth,
          borderColor: theme.colors.surface2,
          position: 'absolute',
        }}
      />
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          borderTopColor: 'transparent',
          borderRightColor: progress > 0.25 ? color : 'transparent',
          borderBottomColor: progress > 0.5 ? color : 'transparent',
          borderLeftColor: progress > 0.75 ? color : 'transparent',
          position: 'absolute',
          transform: [{ rotate: '-90deg' }],
        }}
      />
      {showLabel && (
        <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: size * 0.22 }}>
          {Math.round(progress * 100)}%
        </Text>
      )}
    </View>
  );
}

export function StatusBadge(props: { status: string; text?: string; label?: string }) {
  useVisualTheme();
  const configs: Record<string, { color: string; icon: any; defaultText: string }> = {
    open: { color: theme.colors.success, icon: 'checkmark-circle' as const, defaultText: '營業中' },
    closed: { color: theme.colors.danger, icon: 'close-circle' as const, defaultText: '已打烊' },
    busy: { color: theme.colors.warning, icon: 'alert-circle' as const, defaultText: '人潮擁擠' },
    online: { color: theme.colors.success, icon: 'ellipse' as const, defaultText: '在線' },
    offline: { color: theme.colors.muted, icon: 'ellipse' as const, defaultText: '離線' },
  };
  const config = configs[props.status] ?? {
    color: theme.colors.muted,
    icon: 'ellipse' as const,
    defaultText: props.status,
  };

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space.xs,
        paddingHorizontal: theme.space.sm,
        paddingVertical: theme.space.xs,
        borderRadius: theme.radius.full,
        backgroundColor: `${config.color}12`,
      }}
    >
      <Ionicons name={config.icon} size={10} color={config.color} />
      <Text style={{ color: config.color, fontWeight: '600', fontSize: 12 }}>
        {props.text ?? props.label ?? config.defaultText}
      </Text>
    </View>
  );
}

export function RatingStars(props: {
  rating: number;
  maxRating?: number;
  size?: number;
  interactive?: boolean;
  onChange?: (rating: number) => void;
}) {
  useVisualTheme();
  const maxRating = props.maxRating ?? 5;
  const size = props.size ?? 18;
  const minTouchSize = Math.max(size, 44);

  return (
    <View
      style={{ flexDirection: 'row', gap: theme.space.xs, alignItems: 'center' }}
      accessible={!!props.interactive}
      accessibilityRole={props.interactive ? 'adjustable' : 'text'}
      accessibilityLabel={`評分 ${props.rating.toFixed(1)} 星，滿分 ${maxRating} 星`}
      accessibilityValue={{ min: 0, max: maxRating, now: Math.round(props.rating) }}
      accessibilityActions={
        props.interactive ? [{ name: 'increment' }, { name: 'decrement' }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (!props.interactive) return;
        const current = Math.round(props.rating);
        if (event.nativeEvent.actionName === 'increment') {
          props.onChange?.(Math.min(maxRating, current + 1));
        } else if (event.nativeEvent.actionName === 'decrement') {
          props.onChange?.(Math.max(1, current - 1));
        }
      }}
    >
      {Array.from({ length: maxRating }).map((_, i) => {
        const filled = i < Math.floor(props.rating);
        const half = !filled && i < props.rating;
        return (
          <Pressable
            key={i}
            onPress={() => props.interactive && props.onChange?.(i + 1)}
            disabled={!props.interactive}
            accessibilityRole={props.interactive ? 'button' : 'image'}
            accessibilityLabel={props.interactive ? `給 ${i + 1} 星` : undefined}
            hitSlop={{
              top: (minTouchSize - size) / 2,
              bottom: (minTouchSize - size) / 2,
              left: 4,
              right: 4,
            }}
            style={{ padding: props.interactive ? 2 : 0 }}
          >
            <Ionicons
              name={filled ? 'star' : half ? 'star-half' : 'star-outline'}
              size={size}
              color={theme.colors.warning}
            />
          </Pressable>
        );
      })}
      <Text
        style={{
          color: theme.colors.muted,
          fontSize: size * 0.75,
          marginLeft: theme.space.xs,
          fontWeight: '600',
        }}
      >
        {props.rating.toFixed(1)}
      </Text>
    </View>
  );
}

export function AnimatedCard(props: {
  title?: string;
  subtitle?: string;
  children?: React.ReactNode;
  delay?: number;
  variant?: 'default' | 'elevated';
}) {
  useVisualTheme();
  // First appearance only: never replays on re-render or refocus; immediate with reduced motion.
  const entrance = useEntrance({ delay: props.delay });

  return (
    <Animated.View
      style={{
        opacity: entrance.opacity,
        transform: entrance.transform,
        padding: theme.layout.cardPadding,
        borderRadius: theme.radius.lg,
        backgroundColor: theme.colors.surface,
        gap: theme.space.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      {props.title ? (
        <Text
          style={{
            fontSize: theme.typography.h3.fontSize,
            lineHeight: theme.typography.h3.lineHeight,
            fontWeight: '600',
            color: theme.colors.text,
            letterSpacing: theme.typography.h3.letterSpacing,
          }}
        >
          {props.title}
        </Text>
      ) : null}
      {props.subtitle ? (
        <Text
          style={{
            color: theme.colors.textSecondary,
            lineHeight: theme.typography.bodySmall.lineHeight,
            fontSize: theme.typography.bodySmall.fontSize,
          }}
        >
          {props.subtitle}
        </Text>
      ) : null}
      {props.children}
    </Animated.View>
  );
}

export function QuickAction(props: {
  icon: string;
  label: string;
  onPress?: () => void;
  badge?: number;
  disabled?: boolean;
  color?: string;
}) {
  useVisualTheme();
  const badgeText =
    props.badge && props.badge > 0 ? (props.badge > 99 ? '99+' : String(props.badge)) : null;
  const color = props.color ?? theme.colors.accent;

  return (
    <ActionPressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={props.label + (badgeText ? `，${badgeText}則通知` : '')}
      accessibilityState={{ disabled: props.disabled }}
      style={({ pressed }) => ({
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        paddingHorizontal: 12,
        borderRadius: theme.radius.lg,
        backgroundColor: pressed ? pressedSurface() : theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        minWidth: 80,
        minHeight: 80,
        gap: 8,
        position: 'relative',
        opacity: props.disabled ? 0.45 : 1,
      })}
    >
      <Ionicons name={props.icon as any} size={22} color={color} />
      <Text
        style={{
          fontSize: 12,
          fontWeight: '600',
          color: theme.colors.text,
          textAlign: 'center',
          letterSpacing: 0,
        }}
      >
        {props.label}
      </Text>
      {badgeText ? (
        <View
          style={{
            position: 'absolute',
            top: -4,
            right: -4,
            minWidth: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: theme.colors.danger,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 4,
          }}
        >
          <Text
            maxFontSizeMultiplier={1.3}
            style={{ fontSize: 11, fontWeight: '700', color: theme.colors.onDanger }}
          >
            {badgeText}
          </Text>
        </View>
      ) : null}
    </ActionPressable>
  );
}

export function InfoRow(props: {
  label: string;
  value: string;
  direction?: 'horizontal' | 'vertical';
  icon?: string;
}) {
  useVisualTheme();
  const isVertical = props.direction === 'vertical';

  return (
    <View
      style={{
        flexDirection: isVertical ? 'column' : 'row',
        justifyContent: isVertical ? 'flex-start' : 'space-between',
        alignItems: isVertical ? 'flex-start' : 'center',
        gap: isVertical ? theme.space.xs : 0,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
        {props.icon && <Ionicons name={props.icon as any} size={16} color={theme.colors.muted} />}
        <Text style={{ fontSize: 13, color: theme.colors.muted, fontWeight: '500' }}>
          {props.label}
        </Text>
      </View>
      <Text style={{ fontSize: 14, color: theme.colors.text, fontWeight: '600' }}>
        {props.value}
      </Text>
    </View>
  );
}

export function Skeleton(props: {
  width?: number | string;
  height?: number;
  borderRadius?: number;
}) {
  useVisualTheme();
  const styleObj: any = {
    height: props.height ?? 20,
    borderRadius: props.borderRadius ?? theme.radius.md,
    backgroundColor: theme.colors.surface2,
    overflow: 'hidden',
  };
  if (props.width !== undefined) {
    styleObj.width = props.width;
  } else {
    styleObj.width = '100%';
  }
  return <View style={styleObj} />;
}

export function Divider(props: { text?: string; spacing?: number }) {
  useVisualTheme();
  const spacing = props.spacing ?? theme.layout.listSeparatorGap;

  if (props.text) {
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space.md,
          marginVertical: spacing,
        }}
      >
        <View
          style={{
            flex: 1,
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.colors.separator,
          }}
        />
        <Text style={{ color: theme.colors.muted, fontSize: 12, fontWeight: '500' }}>
          {props.text}
        </Text>
        <View
          style={{
            flex: 1,
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.colors.separator,
          }}
        />
      </View>
    );
  }

  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.separator,
        marginVertical: spacing,
      }}
    />
  );
}

export function FeatureHighlight(props: {
  icon: string;
  title: string;
  description: string;
  color?: string;
}) {
  useVisualTheme();
  const color = props.color ?? theme.colors.accent;

  return (
    <View style={{ gap: 4, alignItems: 'flex-start' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name={props.icon as any} size={17} color={color} />
        <Text
          style={{
            fontSize: theme.typography.h3.fontSize,
            lineHeight: theme.typography.h3.lineHeight,
            fontWeight: '600',
            color: theme.colors.text,
          }}
        >
          {props.title}
        </Text>
      </View>
      <Text
        style={{
          fontSize: theme.typography.bodySmall.fontSize,
          color: theme.colors.textSecondary,
          lineHeight: theme.typography.bodySmall.lineHeight,
          paddingLeft: 25,
        }}
      >
        {props.description}
      </Text>
    </View>
  );
}

export function FilterChips(props: {
  options: any[];
  selected?: any[];
  onSelect?: (ids: any[]) => void;
  onChange?: (ids: any[]) => void;
  multi?: boolean;
  multiple?: boolean;
}) {
  useVisualTheme();
  const selected = props.selected ?? [];
  const isMulti = props.multi || props.multiple;
  const handleChange = props.onSelect || props.onChange || (() => {});

  const handleSelect = (id: any) => {
    if (isMulti) {
      const newSelected = selected.includes(id)
        ? selected.filter((s) => s !== id)
        : [...selected, id];
      handleChange(newSelected);
    } else {
      handleChange([id]);
    }
  };

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
      {props.options.map((option: any) => {
        const optionId = typeof option === 'object' ? (option.id ?? option.key) : option;
        const optionLabel = typeof option === 'object' ? option.label : option;
        return (
          <FilterChip
            key={optionId}
            label={String(optionLabel)}
            selected={selected.includes(optionId)}
            toggles={!!isMulti}
            onPress={() => handleSelect(optionId)}
          />
        );
      })}
    </View>
  );
}

export function FilterChip(props: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Pressing a selected chip clears it (multi-select). Otherwise re-pressing it changes nothing. */
  toggles?: boolean;
}) {
  useVisualTheme();
  // One selection tick only when the press changes the choice.
  const changesChoice = !props.selected || props.toggles === true;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: !!props.selected, disabled: !props.onPress }}
      disabled={!props.onPress}
      onPress={props.onPress}
      haptic={changesChoice ? 'selection' : undefined}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: theme.space.md,
        paddingVertical: theme.space.sm,
        borderRadius: theme.radius.full,
        backgroundColor: props.selected
          ? theme.colors.accent
          : pressed
            ? theme.colors.surface2
            : theme.colors.surface,
        borderWidth: 1,
        borderColor: props.selected ? theme.colors.accent : theme.colors.border,
      })}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: '600',
          color: props.selected ? theme.colors.onAccent : theme.colors.text,
        }}
      >
        {props.label}
      </Text>
    </ActionPressable>
  );
}

export function SortButton(props: {
  options: any[];
  selected?: any;
  onSelect?: (id: any) => void;
  onChange?: (id: any) => void;
  label?: string;
}) {
  useVisualTheme();
  const [visible, setVisible] = useState(false);
  const getOptionId = (opt: any) => (typeof opt === 'object' ? (opt.id ?? opt.key) : opt);
  const getOptionLabel = (opt: any) => (typeof opt === 'object' ? opt.label : opt);
  const selected = props.selected ?? getOptionId(props.options[0]);
  const handleChange = props.onSelect || props.onChange || (() => {});

  return (
    <View>
      <Pressable
        onPress={() => setVisible(!visible)}
        hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space.sm,
          paddingHorizontal: theme.space.md,
          paddingVertical: theme.space.sm,
          borderRadius: theme.radius.lg,
          backgroundColor: visible ? theme.colors.surface2 : 'transparent',
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Ionicons name="funnel-outline" size={16} color={theme.colors.accent} />
        <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text }}>
          {props.label ?? '排序'}
        </Text>
      </Pressable>

      {visible && (
        <View
          style={{
            marginTop: theme.space.sm,
            borderRadius: theme.radius.lg,
            backgroundColor: theme.colors.surface,
            borderWidth: 1,
            borderColor: theme.colors.border,
            overflow: 'hidden',
          }}
        >
          {props.options.map((option: any, idx: number) => {
            const optionId = getOptionId(option);
            const optionLabel = getOptionLabel(option);
            const isLast = idx === props.options.length - 1;
            return (
              <Pressable
                key={optionId}
                onPress={() => {
                  handleChange(optionId);
                  setVisible(false);
                }}
                style={({ pressed }) => ({
                  paddingHorizontal: theme.space.md,
                  paddingVertical: theme.space.md,
                  backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
                  borderBottomWidth: isLast ? 0 : 1,
                  borderBottomColor: theme.colors.border,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                })}
              >
                <Text
                  style={{
                    fontSize: 14,
                    color: optionId === selected ? theme.colors.accent : theme.colors.text,
                    fontWeight: optionId === selected ? '700' : '500',
                  }}
                >
                  {optionLabel}
                </Text>
                {optionId === selected && (
                  <Ionicons name="checkmark" size={18} color={theme.colors.accent} />
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

export function StatCard(props: {
  icon?: string;
  label: string;
  value: string | number;
  trend?: 'up' | 'down' | 'neutral';
  trendValue?: string;
  color?: string;
  onPress?: () => void;
}) {
  useVisualTheme();
  const color = props.color ?? theme.colors.accent;
  const valueStr = String(props.value);

  const trendIcon =
    props.trend === 'up'
      ? 'trending-up'
      : props.trend === 'down'
        ? 'trending-down'
        : 'subtract-outline';

  const trendColor =
    props.trend === 'up'
      ? theme.colors.success
      : props.trend === 'down'
        ? theme.colors.danger
        : theme.colors.muted;

  const content = (
    <View
      style={{
        padding: theme.space.md,
        borderRadius: theme.radius.lg,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        gap: theme.space.sm,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          {props.icon && <Ionicons name={props.icon as any} size={15} color={color} />}
          <Text
            style={{
              fontSize: theme.typography.labelSmall.fontSize,
              color: theme.colors.muted,
              fontWeight: '600',
            }}
            numberOfLines={1}
          >
            {props.label}
          </Text>
        </View>
        {props.trend && props.trendValue && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Ionicons name={trendIcon as any} size={12} color={trendColor} />
            <Text style={{ fontSize: 11, fontWeight: '600', color: trendColor }}>
              {props.trendValue}
            </Text>
          </View>
        )}
      </View>
      <Text
        style={{
          fontSize: 22,
          fontWeight: '700',
          color: theme.colors.text,
          letterSpacing: -0.3,
          fontVariant: ['tabular-nums'],
        }}
      >
        {valueStr}
      </Text>
    </View>
  );

  if (props.onPress) {
    return (
      <Pressable
        onPress={props.onPress}
        style={({ pressed }) => ({
          opacity: pressed ? 0.78 : 1,
        })}
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

export function PriceRangeSlider(props: {
  min: number;
  max: number;
  minValue: number;
  maxValue: number;
  onMinChange?: (value: number) => void;
  onMaxChange?: (value: number) => void;
  step?: number;
}) {
  useVisualTheme();
  const step = props.step ?? 1;
  const range = props.max - props.min;

  return (
    <View style={{ gap: theme.space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 13, color: theme.colors.text, fontWeight: '600' }}>
          ${props.minValue}
        </Text>
        <Text style={{ fontSize: 13, color: theme.colors.text, fontWeight: '600' }}>
          ${props.maxValue}
        </Text>
      </View>
      <View
        style={{
          height: 4,
          borderRadius: 2,
          backgroundColor: theme.colors.surface2,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            height: '100%',
            backgroundColor: theme.colors.accent,
            marginLeft: `${((props.minValue - props.min) / range) * 100}%`,
            width: `${((props.maxValue - props.minValue) / range) * 100}%`,
          }}
        />
      </View>
    </View>
  );
}

export function Avatar(props: { name?: string; size?: number; imageUrl?: string; color?: string }) {
  useVisualTheme();
  const size = props.size ?? 40;
  const color = props.color ?? theme.colors.accent;
  const initials =
    props.name
      ?.split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase() ?? '?';

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: props.imageUrl ? 'transparent' : `${color}30`,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {props.imageUrl ? (
        <Text style={{ color }}>{initials}</Text>
      ) : (
        <Text style={{ color, fontSize: size * 0.4, fontWeight: '700' }}>{initials}</Text>
      )}
    </View>
  );
}

export function Badge(props: { count?: number; max?: number; dot?: boolean; text?: string }) {
  useVisualTheme();
  if (props.dot) {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: theme.colors.danger,
        }}
      />
    );
  }

  if (!props.text && (props.count ?? 0) <= 0) return null;

  const text =
    props.text ??
    (props.count && props.count > (props.max ?? 99)
      ? `${props.max ?? 99}+`
      : String(props.count ?? 0));

  return (
    <View
      style={{
        minWidth: 20,
        height: 20,
        borderRadius: 10,
        backgroundColor: theme.colors.danger,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 6,
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: '700', color: theme.colors.onDanger }}>{text}</Text>
    </View>
  );
}

export function ListItem(props: {
  title: string;
  subtitle?: string;
  icon?: string;
  rightText?: string;
  rightIcon?: string;
  onPress?: () => void;
  danger?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  iconColor?: string;
  iconBg?: string;
}) {
  useVisualTheme();
  const textColor = props.danger
    ? theme.colors.danger
    : props.disabled
      ? theme.colors.muted
      : theme.colors.text;
  const iconColor =
    props.iconColor ?? (props.danger ? theme.colors.danger : theme.colors.textSecondary);

  const accessibilityLabel = props.subtitle
    ? `${props.title}, ${props.subtitle}${props.rightText ? `, ${props.rightText}` : ''}`
    : `${props.title}${props.rightText ? `, ${props.rightText}` : ''}`;

  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: theme.space.xs,
        gap: 12,
        opacity: props.disabled ? 0.45 : 1,
        minHeight: 50,
      }}
    >
      {props.icon && (
        <View
          style={{
            width: 24,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Ionicons name={props.icon as any} size={18} color={iconColor} />
        </View>
      )}
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: theme.layout.listItemVertical,
          gap: theme.space.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.separator,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              color: textColor,
              fontWeight: '500',
              fontSize: theme.typography.body.fontSize,
              lineHeight: theme.typography.body.lineHeight,
            }}
          >
            {props.title}
          </Text>
          {props.subtitle && (
            <Text
              style={{
                color: theme.colors.muted,
                fontSize: theme.typography.bodySmall.fontSize,
                lineHeight: theme.typography.bodySmall.lineHeight,
                marginTop: 2,
              }}
            >
              {props.subtitle}
            </Text>
          )}
        </View>
        {props.rightText && (
          <Text style={{ color: theme.colors.muted, fontSize: 13 }} accessibilityElementsHidden>
            {props.rightText}
          </Text>
        )}
        {props.rightIcon && (
          <Ionicons name={props.rightIcon as any} size={17} color={theme.colors.muted} />
        )}
        {props.onPress && !props.rightIcon && (
          <Ionicons
            name="chevron-forward"
            size={15}
            color={theme.colors.muted}
            accessibilityElementsHidden
          />
        )}
      </View>
    </View>
  );

  if (props.onPress && !props.disabled) {
    return (
      <Pressable
        onPress={props.onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        accessibilityState={{ disabled: props.disabled }}
        style={({ pressed }) => ({
          backgroundColor: pressed ? pressedSurface() : 'transparent',
          borderRadius: theme.radius.sm,
        })}
      >
        {content}
      </Pressable>
    );
  }
  return <View accessibilityLabel={accessibilityLabel}>{content}</View>;
}

export function SectionHeader(props: { title: string; action?: string; onAction?: () => void }) {
  useVisualTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: theme.space.sm,
      }}
    >
      <Text
        style={{
          fontSize: theme.typography.labelSmall.fontSize,
          lineHeight: theme.typography.labelSmall.lineHeight,
          fontWeight: '600',
          color: theme.colors.muted,
          letterSpacing: 0.4,
        }}
      >
        {props.title}
      </Text>
      {props.action && props.onAction && (
        <Pressable
          onPress={props.onAction}
          hitSlop={{ top: 14, bottom: 14, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={props.action}
        >
          <Text style={{ fontSize: 13, color: theme.colors.accent, fontWeight: '600' }}>
            {props.action}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export function EmptyListPlaceholder(props: {
  icon?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  useVisualTheme();
  const desc = props.description ?? props.subtitle ?? '暫無相關資料';
  return (
    <View
      style={{
        alignItems: 'center',
        paddingVertical: theme.space.xxxl,
        paddingHorizontal: theme.space.xl,
        gap: theme.space.sm,
      }}
    >
      {props.icon && (
        <View style={{ marginBottom: theme.space.xs }}>
          <Ionicons name={props.icon as any} size={28} color={theme.colors.muted} />
        </View>
      )}
      <Text
        style={{
          fontSize: theme.typography.h3.fontSize,
          lineHeight: theme.typography.h3.lineHeight,
          fontWeight: '600',
          color: theme.colors.text,
          textAlign: 'center',
        }}
      >
        {props.title ?? '沒有內容'}
      </Text>
      <Text
        style={{
          fontSize: theme.typography.bodySmall.fontSize,
          color: theme.colors.muted,
          textAlign: 'center',
          lineHeight: theme.typography.bodySmall.lineHeight,
        }}
      >
        {desc}
      </Text>
      {props.actionLabel && props.onAction && (
        <View style={{ marginTop: theme.space.sm }}>
          <Button text={props.actionLabel} onPress={props.onAction} kind="primary" />
        </View>
      )}
    </View>
  );
}

export class ScreenErrorBoundary extends Component<
  { children: React.ReactNode; screenName?: string },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; screenName?: string }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ScreenErrorBoundary]', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: theme.colors.bg,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: theme.space.lg,
          }}
        >
          <ErrorState errorType="unknown" />
        </View>
      );
    }

    return this.props.children;
  }
}

export const ErrorBoundary = ScreenErrorBoundary;

export function AuthGuard(props: {
  children: React.ReactNode;
  isAuthenticated?: boolean;
  user?: any;
  fallback?: React.ReactNode;
  onLogin?: () => void;
  title?: string;
  description?: string;
}) {
  useVisualTheme();
  const isAuth = props.isAuthenticated ?? !!props.user;
  if (!isAuth) {
    return (
      props.fallback ?? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ErrorState errorType="auth" />
        </View>
      )
    );
  }

  return <>{props.children}</>;
}

export function ConfirmDialog(props: {
  visible?: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
  isDangerous?: boolean;
}) {
  useVisualTheme();
  if (!props.visible) return null;

  return (
    <View
      style={{
        ...StyleSheet.absoluteFillObject,
        backgroundColor: theme.colors.overlay,
        alignItems: 'center',
        justifyContent: 'center',
        padding: theme.space.lg,
      }}
    >
      <View
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: theme.radius.xl,
          borderWidth: 1,
          borderColor: theme.colors.border,
          padding: theme.space.lg,
          gap: theme.space.md,
          width: '100%',
          maxWidth: 320,
        }}
      >
        <Text style={{ fontSize: 17, fontWeight: '700', color: theme.colors.text }}>
          {props.title}
        </Text>
        <Text style={{ fontSize: 14, color: theme.colors.muted, lineHeight: 21 }}>
          {props.message}
        </Text>
        <View style={{ flexDirection: 'row', gap: theme.space.sm }}>
          <Button
            text={props.cancelText ?? '取消'}
            onPress={props.onCancel}
            kind="ghost"
            style={{ flex: 1 }}
          />
          <Button
            text={props.confirmText ?? '確認'}
            onPress={props.onConfirm}
            kind={props.isDangerous ? 'danger' : 'primary'}
            style={{ flex: 1 }}
          />
        </View>
      </View>
    </View>
  );
}
