import React, { useEffect, useReducer, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  useNavigation,
  usePreventRemove,
  useRoute,
  type NavigationAction,
  type RouteProp,
} from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  advanceFocusClock,
  focusClockDisplay,
  focusSessionView,
  initialFocusClock,
  type FocusAction,
  type ClockCommand,
} from '@campus/shared/src/studyFocusClock';
import { useAuth } from '../state/auth';
import { Button } from '../ui/components';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type FocusRoute = RouteProp<
  {
    PomodoroSession:
      | {
          owner?: string;
          schoolId?: string;
          courseName?: string;
        }
      | undefined;
  },
  'PomodoroSession'
>;

export default function PomodoroSessionScreen() {
  const { params } = useRoute<FocusRoute>();
  const auth = useAuth();
  const owner = auth.user?.uid;
  const schoolId = owner && auth.profile?.uid === owner ? auth.profile.schoolId : undefined;
  const matches = owner && schoolId && params?.owner === owner && params.schoolId === schoolId;
  const course = matches && typeof params.courseName === 'string' ? params.courseName : '';
  return (
    <FocusSession key={JSON.stringify([owner, schoolId, course])} course={course || '自主學習'} />
  );
}

function FocusSession({ course }: { course: string }) {
  const styles = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const [clock, dispatch] = useReducer(advanceFocusClock, initialFocusClock);
  const [confirm, setConfirm] = useState(false);
  const pendingLeave = useRef<NavigationAction | null>(null);
  const { active, display } = focusClockDisplay(clock);
  const view = focusSessionView(clock, confirm);
  const engaged = clock.started || clock.phase !== 'focus' || clock.rounds > 0;
  const run = (type: FocusAction['type']) => dispatch({ type, now: Date.now() });

  useEffect(() => {
    if (!active) return;
    const tick = () => dispatch({ type: 'tick', now: Date.now() });
    const timer = setInterval(tick, 1000);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [active]);

  usePreventRemove(engaged && !clock.ended, ({ data }) => {
    pendingLeave.current = data.action;
    setConfirm(true);
  });
  useEffect(() => {
    if (clock.ended && pendingLeave.current) {
      const action = pendingLeave.current;
      pendingLeave.current = null;
      navigation.dispatch(action);
    }
  }, [clock.ended, navigation]);

  function perform(action: ClockCommand) {
    if (action === 'back') return navigation.goBack();
    if (action === 'confirm') return setConfirm(true);
    if (action === 'cancel') {
      pendingLeave.current = null;
      return setConfirm(false);
    }
    setConfirm(false);
    run(action);
  }

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>
          {view.title}
        </Text>
        {confirm ? (
          <Text style={styles.message}>結束後會停止計時。離開頁面後，這次的回合紀錄會清除。</Text>
        ) : clock.ended ? (
          <Text style={styles.message}>本次完成 {clock.rounds} 回合。</Text>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.state}>{view.badge}</Text>
              <View style={styles.ring}>
                <Text
                  accessibilityRole="timer"
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  style={styles.time}
                >
                  {display}
                </Text>
              </View>
              <Text style={styles.course}>{course}</Text>
            </View>
            {view.details === 'course' && (
              <View style={styles.details}>
                <View style={styles.row}>
                  <Text style={styles.label}>課程</Text>
                  <Text style={styles.value}>{course}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={styles.label}>完成回合</Text>
                  <Text style={styles.value}>{clock.rounds}</Text>
                </View>
              </View>
            )}
            {view.details === 'rounds' && (
              <View style={[styles.details, styles.row]}>
                <Text style={styles.label}>已完成</Text>
                <Text style={styles.value}>{clock.rounds} 回合</Text>
              </View>
            )}
          </>
        )}
        {view.secondary.map(({ action, label }) => (
          <Button
            key={action}
            fullWidth
            kind="accent-ghost"
            text={label}
            onPress={() => perform(action)}
          />
        ))}
      </ScrollView>
      <View style={styles.footer}>
        <Button
          fullWidth
          kind="primary"
          size="large"
          text={view.primary.label}
          onPress={() => perform(view.primary.action)}
        />
      </View>
    </SafeAreaView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.bg },
    body: {
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingVertical: theme.space.lg,
      gap: theme.space.md,
    },
    title: { ...theme.typography.h1, color: theme.colors.text, fontWeight: '700' },
    card: {
      alignItems: 'center',
      gap: theme.space.xl,
      padding: theme.space.lg,
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.lg,
    },
    state: { ...theme.typography.body, fontWeight: '600', color: theme.colors.accent },
    ring: {
      width: '90%',
      maxWidth: 220,
      aspectRatio: 1,
      borderRadius: 110,
      borderWidth: 12,
      borderColor: theme.colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    time: {
      fontSize: 52,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
      color: theme.colors.text,
    },
    course: { ...theme.typography.body, color: theme.colors.muted },
    details: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.lg,
      padding: theme.space.lg,
      gap: theme.space.md,
    },
    row: { flexDirection: 'row', gap: theme.space.md },
    label: { flex: 1, ...theme.typography.body, color: theme.colors.muted },
    value: { flex: 1, ...theme.typography.body, color: theme.colors.text },
    message: { ...theme.typography.body, color: theme.colors.text },
    footer: {
      padding: theme.space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
  });
