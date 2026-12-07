/**
 * Pomodoro Session Screen — 學生專注計時器（demo）
 *
 * 設計：
 *  - 25 分鐘專注 + 5 分鐘休息（可配置）
 *  - 大型倒數圓圈、現代簡約風（呼應 cockpitShell）
 *  - 階段結束時在畫面內提示（不跳出對話框）；計時與番茄數只存在本畫面，不寫入任何紀錄
 *  - 暫停 / 繼續 / 放棄
 *  - 連續完成 4 個番茄 → 觸發 long break (15 min) 提示
 *  - 純前端，無 push notification（demo 簡化）
 */
import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { View, Text, Alert, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';

import { theme, softShadowStyle } from '../ui/theme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn } from '../ui/motion';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { StatusLine } from './detailParts';

type Phase = 'focus' | 'short_break' | 'long_break' | 'idle' | 'done';

const FOCUS_SECONDS = 25 * 60;
const SHORT_BREAK_SECONDS = 5 * 60;
const LONG_BREAK_SECONDS = 15 * 60;
const POMODOROS_BEFORE_LONG_BREAK = 4;
/** The countdown is the page's one large figure; no type token is this size. */
const TIMER_FONT_SIZE = 64;
const DIAL_SIZE = 260;
const DIAL_STROKE = 8;

function pad(n: number) {
  return n < 10 ? `0${n}` : String(n);
}
function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${pad(m)}:${pad(s)}`;
}
function spokenTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `剩 ${m} 分鐘` : `剩 ${m} 分 ${s} 秒`;
}

export default function PomodoroSessionScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const courseName = (route?.params?.courseName as string | undefined) ?? null;
  const insets = useSafeAreaInsets();
  const haptics = useHaptics();
  useThemeVersion();
  // The stack title is set here so the header reads plainly, without an emoji.
  useLayoutEffect(() => {
    navigation?.setOptions?.({ title: '番茄專注' });
  }, [navigation]);

  const [phase, setPhase] = useState<Phase>('idle');
  const [secondsLeft, setSecondsLeft] = useState<number>(FOCUS_SECONDS);
  const [running, setRunning] = useState<boolean>(false);
  const [completedFocus, setCompletedFocus] = useState<number>(0);
  // What just changed, said once in place instead of a blocking dialog.
  const [notice, setNotice] = useState<string | null>(null);

  // ── 計時器邏輯 ──
  // The interval only counts down; the phase change runs in an effect below, so it
  // reads the current phase and count and never runs inside a state updater (which
  // React may call twice).
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);

  const onPhaseEnd = () => {
    setRunning(false);
    if (phase === 'focus') {
      const next = completedFocus + 1;
      setCompletedFocus(next);
      // 連續 4 顆番茄 → long break
      if (next % POMODOROS_BEFORE_LONG_BREAK === 0) {
        setPhase('long_break');
        setSecondsLeft(LONG_BREAK_SECONDS);
        setNotice('完成 4 顆番茄，接下來是 15 分鐘長休息。');
      } else {
        setPhase('short_break');
        setSecondsLeft(SHORT_BREAK_SECONDS);
        setNotice('完成一顆番茄，接下來休息 5 分鐘。');
      }
    } else {
      // 休息結束 → 回到 focus
      setPhase('focus');
      setSecondsLeft(FOCUS_SECONDS);
      setNotice('休息結束，按「繼續」開始下一顆番茄。');
    }
    haptics.commit();
  };

  useEffect(() => {
    // 階段結束
    if (running && secondsLeft === 0) onPhaseEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, secondsLeft]);

  const start = () => {
    if (phase === 'idle') setPhase('focus');
    setNotice(null);
    haptics.commit();
    setRunning(true);
  };
  const pause = () => {
    haptics.selection();
    setRunning(false);
  };
  const reset = () => {
    setRunning(false);
    setPhase('idle');
    setSecondsLeft(FOCUS_SECONDS);
  };
  const skip = () => {
    onPhaseEnd();
  };
  const leave = () => {
    if (running || completedFocus > 0) {
      // Destructive: the count lives only on this screen.
      Alert.alert('結束這次專注？', '計時和番茄數只存在這個畫面，離開後不會保留。', [
        { text: '繼續專注', style: 'cancel' },
        {
          text: '結束',
          style: 'destructive',
          onPress: () => {
            reset();
            navigation.goBack();
          },
        },
      ]);
    } else {
      navigation.goBack();
    }
  };

  const total =
    phase === 'long_break'
      ? LONG_BREAK_SECONDS
      : phase === 'short_break'
        ? SHORT_BREAK_SECONDS
        : FOCUS_SECONDS;
  const progress = phase === 'idle' ? 0 : 1 - secondsLeft / total;

  const phaseColor =
    phase === 'focus'
      ? theme.colors.accent
      : phase === 'short_break'
        ? theme.colors.success
        : phase === 'long_break'
          ? theme.colors.warning
          : theme.colors.muted;

  const phaseLabel =
    phase === 'focus'
      ? '專注中'
      : phase === 'short_break'
        ? '短休息'
        : phase === 'long_break'
          ? '長休息'
          : '準備';

  // ── 番茄記錄 ──
  const dots = useMemo(() => {
    const list: ('done' | 'pending')[] = [];
    for (let i = 0; i < POMODOROS_BEFORE_LONG_BREAK; i++) {
      list.push(i < completedFocus % POMODOROS_BEFORE_LONG_BREAK ? 'done' : 'pending');
    }
    return list;
  }, [completedFocus]);

  const tip =
    phase === 'focus'
      ? '把通知關掉，這 25 分鐘只做一件事。'
      : phase === 'short_break'
        ? '起來伸展、喝口水，先不要滑手機。'
        : phase === 'long_break'
          ? '站起來走走、看看遠方。'
          : '從一顆 25 分鐘的番茄開始；每完成 4 顆會有 15 分鐘長休息。';
  const skipDisabled = phase === 'idle';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: theme.space.lg,
        paddingBottom: (insets?.bottom ?? 0) + theme.space.xl,
        alignItems: 'center',
      }}
      showsVerticalScrollIndicator={false}
    >
      <FadeIn style={{ width: '100%', alignItems: 'center' }}>
        {/* 課程名 / eyebrow */}
        <Text
          style={{
            ...theme.typography.caption,
            color: theme.colors.muted,
            marginBottom: theme.space.xs,
          }}
        >
          {courseName ? `${courseName} · 專注時段` : '番茄專注時段'}
        </Text>
        <Text
          accessibilityRole="header"
          style={{
            ...theme.typography.title1,
            color: theme.colors.text,
            marginBottom: theme.space.xl,
          }}
        >
          {phaseLabel}
        </Text>

        {/* 大型圓圈計時器：數字是唯一的資訊，外圈只是裝飾。 */}
        <View
          accessible
          accessibilityRole="timer"
          accessibilityLabel={`${phaseLabel}，${spokenTime(secondsLeft)}`}
          style={{
            width: DIAL_SIZE,
            height: DIAL_SIZE,
            borderRadius: theme.radius.full,
            borderWidth: DIAL_STROKE,
            borderColor: theme.colors.border,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: theme.space.xl,
            backgroundColor: theme.colors.surface,
            ...softShadowStyle(theme.shadows.soft),
          }}
        >
          {phase === 'idle' ? null : (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: -DIAL_STROKE,
                left: -DIAL_STROKE,
                right: -DIAL_STROKE,
                bottom: -DIAL_STROKE,
                borderRadius: theme.radius.full,
                borderWidth: DIAL_STROKE,
                borderColor: 'transparent',
                borderTopColor: phaseColor,
                transform: [{ rotate: `${progress * 360 - 90}deg` }],
              }}
            />
          )}
          <Text
            style={{
              fontSize: TIMER_FONT_SIZE,
              fontWeight: '300',
              color: theme.colors.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {formatTime(secondsLeft)}
          </Text>
          <Text
            style={{
              ...theme.typography.caption,
              color: theme.colors.muted,
              marginTop: theme.space.xs,
            }}
          >
            {phase === 'idle'
              ? '25 分鐘專注 · 5 分鐘休息'
              : running
                ? phase === 'focus'
                  ? `第 ${completedFocus + 1} 顆`
                  : '休息中'
                : secondsLeft === total
                  ? '等待開始'
                  : '已暫停'}
          </Text>
        </View>

        {/* 連續番茄 indicator：數字寫在下一行，圓點只是輔助。 */}
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={{ flexDirection: 'row', gap: theme.space.sm, marginBottom: theme.space.sm }}
        >
          {dots.map((d, i) => (
            <View
              key={i}
              style={{
                width: theme.space.md - theme.space.xs,
                height: theme.space.md - theme.space.xs,
                borderRadius: theme.radius.full,
                backgroundColor: d === 'done' ? theme.colors.accent : theme.colors.border,
              }}
            />
          ))}
        </View>
        <Text
          style={{
            ...theme.typography.bodySmall,
            color: theme.colors.muted,
            marginBottom: theme.space.lg,
          }}
        >
          這次已完成 {completedFocus} 顆番茄
        </Text>

        {notice ? (
          <FadeIn style={{ alignSelf: 'stretch', marginBottom: theme.space.lg }}>
            <StatusLine tone="muted" testID="pomodoro-notice">
              {notice}
            </StatusLine>
          </FadeIn>
        ) : null}

        {/* 控制按鈕 */}
        <View style={{ flexDirection: 'row', gap: theme.space.md, marginBottom: theme.space.lg }}>
          {!running ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={phase === 'idle' ? '開始 25 分鐘' : '繼續'}
              onPress={start}
              style={({ pressed }) => ({
                minHeight: 48,
                paddingHorizontal: theme.space.xl,
                borderRadius: theme.radius.full,
                backgroundColor: pressed ? theme.colors.textSecondary : theme.colors.text,
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.xs,
              })}
            >
              <Ionicons name="play" size={18} color={theme.colors.bg} accessible={false} />
              <Text style={{ ...theme.typography.headline, color: theme.colors.bg }}>
                {phase === 'idle' ? '開始 25 分鐘' : '繼續'}
              </Text>
            </ActionPressable>
          ) : (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel="暫停"
              onPress={pause}
              style={({ pressed }) => ({
                minHeight: 48,
                paddingHorizontal: theme.space.xl,
                borderRadius: theme.radius.full,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
                borderWidth: 1,
                borderColor: theme.colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.xs,
              })}
            >
              <Ionicons name="pause" size={18} color={theme.colors.text} accessible={false} />
              <Text style={{ ...theme.typography.headline, color: theme.colors.text }}>暫停</Text>
            </ActionPressable>
          )}
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel={phase === 'focus' ? '跳過這顆番茄' : '跳過休息'}
            accessibilityState={{ disabled: skipDisabled }}
            onPress={() => {
              haptics.selection();
              skip();
            }}
            disabled={skipDisabled}
            style={({ pressed }) => ({
              minHeight: 48,
              justifyContent: 'center',
              paddingHorizontal: theme.space.lg,
              borderRadius: theme.radius.full,
              backgroundColor: skipDisabled
                ? theme.colors.disabledBg
                : pressed
                  ? theme.colors.surfaceInteractive
                  : theme.colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            })}
          >
            <Text
              style={{
                ...theme.typography.callout,
                fontWeight: '600',
                color: skipDisabled ? theme.colors.disabledText : theme.colors.textSecondary,
              }}
            >
              跳過
            </Text>
          </ActionPressable>
        </View>

        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="離開番茄專注"
          pressScale={1}
          onPress={leave}
          style={({ pressed }) => ({
            minHeight: 44,
            justifyContent: 'center',
            paddingHorizontal: theme.space.md,
            borderRadius: theme.radius.sm,
            backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
          })}
        >
          <Text
            style={{
              ...theme.typography.bodySmall,
              color: theme.colors.textSecondary,
              textDecorationLine: 'underline',
            }}
          >
            離開
          </Text>
        </ActionPressable>

        {/* 小提醒：固定的建議，不是即時分析。 */}
        <View
          style={{
            marginTop: theme.space.xl,
            padding: theme.space.md,
            borderRadius: theme.radius.lg,
            backgroundColor: theme.colors.surface,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            width: '100%',
            gap: theme.space.xs,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.label, color: theme.colors.muted }}
          >
            小提醒
          </Text>
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.text }}>{tip}</Text>
        </View>
      </FadeIn>
    </ScrollView>
  );
}
