/**
 * 專注計時 (Figma NX031–NX038, NX206–NX208).
 *
 * Local timer only. The phase/control logic lives in `@campus/shared/src/focusTimer`
 * so web and mobile show the same states. There is no cloud focus record, so the
 * ended state only reports that the timer stopped.
 */
import React, { useEffect, useReducer } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FOCUS_CONTROL_LABEL,
  focusControlAction,
  focusTimerReducer,
  focusTimerView,
  initialFocusTimerState,
  type FocusTimerControl,
} from '@campus/shared/src/focusTimer';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  ActionFooter,
  PageTitle,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitSize,
  kitType,
} from '../ui/kit';

export default function PomodoroSessionScreen() {
  useThemeVersion();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const rawCourse = route?.params?.courseName;
  const courseName = typeof rawCourse === 'string' ? rawCourse.trim().slice(0, 80) : '';
  const [state, dispatch] = useReducer(focusTimerReducer, initialFocusTimerState);

  useEffect(() => {
    if (!state.running) return;
    const id = setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => clearInterval(id);
  }, [state.running]);

  const leave = () => navigation?.goBack?.();

  const page = (children: React.ReactNode, footer?: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="focus-timer-screen">
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: footer ? 24 : insets.bottom + 24,
          gap: 16,
        }}
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  );

  if (state.confirmingEnd) {
    return page(
      <>
        <PageTitle title="結束本次計時？" />
        <StatePanel
          kind="pending"
          title="結束本次計時？"
          message="目前計時會停止。"
          testID="focus-timer-confirm-end"
        />
      </>,
      <ActionFooter row>
        <ActionButton
          label="繼續專注"
          variant="secondary"
          fullWidth={false}
          style={{ flex: 1 }}
          onPress={() => dispatch({ type: 'cancelEnd' })}
          testID="focus-timer-cancel-end"
        />
        <ActionButton
          label="結束"
          variant="danger"
          fullWidth={false}
          style={{ flex: 1 }}
          accessibilityHint="這次計時沒有雲端紀錄，離開後不保留目前狀態"
          onPress={() => dispatch({ type: 'confirmEnd' })}
          testID="focus-timer-confirm-end-action"
        />
      </ActionFooter>,
    );
  }

  if (state.phase === 'ended') {
    return page(
      <>
        <PageTitle title="本次計時已結束" />
        <StatePanel
          kind="done"
          title="本次計時已結束"
          message="計時已停止"
          rows={[{ label: '完成回合', value: `${state.completedRounds} 回合` }]}
          primaryAction={{ label: '再次開始', onPress: () => dispatch({ type: 'restart' }) }}
          secondaryAction={{ label: '回到學習', onPress: leave }}
          testID="focus-timer-ended"
        />
      </>,
    );
  }

  const view = focusTimerView(state);
  const run = (control: FocusTimerControl) => {
    const action = focusControlAction(control);
    if (action) dispatch(action);
    else leave();
  };
  const detailRows = [
    ...(courseName ? [{ label: '課程', value: courseName }] : []),
    {
      label: state.phase === 'idle' ? '完成回合' : '已完成',
      value: `${state.completedRounds} 回合`,
    },
  ];

  return page(
    <>
      <PageTitle title={view.title} />
      <View
        testID="focus-timer-card"
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: kitSize.cardRadius,
          padding: kitSize.cardPadding,
          alignItems: 'center',
          gap: 16,
        }}
      >
        <StatusPill
          label={view.phaseLabel}
          tone={state.running ? ('brand' as const) : ('neutral' as const)}
          icon={state.running ? 'time-outline' : 'pause-outline'}
        />
        <View
          accessible
          accessibilityRole="timer"
          accessibilityLabel={`${view.phaseLabel}，剩餘 ${view.clock}`}
          style={{
            width: 240,
            height: 240,
            borderRadius: 120,
            borderWidth: 8,
            borderColor: state.running ? theme.colors.accent : theme.colors.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            testID="focus-timer-clock"
            style={{
              fontSize: 56,
              lineHeight: 72,
              fontWeight: '700',
              color: theme.colors.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {view.clock}
          </Text>
        </View>
        {courseName ? (
          <Text style={{ ...kitType.label, color: theme.colors.text }}>{courseName}</Text>
        ) : null}
      </View>
      {view.showDetails ? <SummaryCard rows={detailRows} testID="focus-timer-details" /> : null}
      {view.secondary.map((control) => (
        <ActionButton
          key={control}
          label={FOCUS_CONTROL_LABEL[control]}
          variant={control === 'requestEnd' ? 'danger' : 'ghost'}
          onPress={() => run(control)}
          testID={`focus-timer-${control}`}
        />
      ))}
    </>,
    <ActionFooter>
      <ActionButton
        label={FOCUS_CONTROL_LABEL[view.primary]}
        onPress={() => run(view.primary)}
        testID={`focus-timer-${view.primary}`}
      />
    </ActionFooter>,
  );
}
