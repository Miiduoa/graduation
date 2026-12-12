import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  assistantCalendarOwner,
  confirmAssistantCalendarTask,
  hasAssistantCalendarAvailabilityCheck,
  recheckAssistantCalendarTask,
  type AssistantCalendarContext,
  type AssistantCalendarTask,
} from '../services/assistantCalendarExecution';
import { mobileAssistantServiceDestination } from '../services/assistantServiceNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { TextAction } from '../ui/interactive/TextAction';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { useAssistantContinuation } from '../services/assistantContinuation';
import {
  AssistantStateFade,
  AssistantStatusBadge,
  type AssistantActionTone,
} from './AssistantActionStatus';
import { AssistantPendingDots } from './AssistantReplyPending';

/** Receipt fact: adding a calendar entry never schedules a phone reminder. */
const NO_PHONE_REMINDER = '沒有排程手機通知';

/** Badge for each state: words and an icon, so the state never depends on colour. */
export function assistantCalendarTaskStatus(task: AssistantCalendarTask): {
  tone: AssistantActionTone;
  label: string;
} {
  switch (task.state) {
    case 'review':
      return { tone: 'review', label: '待確認' };
    case 'saving':
      return { tone: 'progress', label: '保存中' };
    case 'checking':
      return { tone: 'progress', label: '核對中' };
    case 'verified':
      return task.checking
        ? { tone: 'progress', label: '核對中' }
        : { tone: 'success', label: '已核對' };
    case 'cancelled':
      return { tone: 'neutral', label: '已取消' };
    case 'blocked':
      return { tone: 'warning', label: '未建立' };
    case 'unknown':
      return { tone: 'warning', label: '無法確認' };
  }
}

/** The conversation owns the state, including the receipt after the next turn. */
export function AssistantCalendarAction({
  task,
  context,
  navigation,
  disabled,
  onChange,
}: {
  task: AssistantCalendarTask;
  context: AssistantCalendarContext;
  navigation: ServiceScreenProps['navigation'];
  disabled: boolean;
  onChange: (next: AssistantCalendarTask) => void;
}) {
  const active = useRef(true);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const haptics = useHaptics();
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const current = () =>
    active.current &&
    context.isCurrent() &&
    assistantCalendarOwner(context) === task.proposal.owner &&
    context.schoolId === task.proposal.schoolId;
  const openWithContinuation = useAssistantContinuation(navigation, current);
  const execute = async (action: 'confirm' | 'check') => {
    if (
      disabled ||
      lock.current ||
      !current() ||
      (action === 'confirm'
        ? task.state !== 'review'
        : task.state !== 'unknown' && task.state !== 'verified')
    )
      return;
    lock.current = true;
    setError('');
    onChange(
      task.state === 'verified'
        ? { ...task, checking: true }
        : { proposal: task.proposal, state: action === 'confirm' ? 'saving' : 'checking' },
    );
    try {
      const access = { ...context, isCurrent: current };
      const result = await (action === 'confirm'
        ? confirmAssistantCalendarTask(task.proposal, access)
        : recheckAssistantCalendarTask(task.proposal, access, task));
      if (current()) {
        onChange(result);
        // Success only for a read-back receipt; anything unproven warns.
        if (result.state === 'verified' && !result.warning) haptics.success();
        else if (
          result.state === 'verified' ||
          result.state === 'unknown' ||
          result.state === 'blocked'
        )
          haptics.warning();
      }
    } catch {
      if (!current()) return;
      onChange(
        task.state === 'verified'
          ? { ...task, checking: false, warning: '這次無法重新核對，已保留先前回執與核對時間。' }
          : {
              proposal: task.proposal,
              state: 'unknown',
              reason: 'unavailable',
              message: '目前無法確認保存結果。請重新核對同一筆行程，不會再次建立。',
              ...(task.state === 'unknown' && task.lastVerified
                ? { lastVerified: task.lastVerified }
                : {}),
            },
      );
      haptics.warning();
    } finally {
      lock.current = false;
    }
  };
  const open = () => {
    if (disabled || !current() || task.state !== 'verified') return;
    // This receipt describes device storage. Opening a website cannot prove
    // that the same event exists there; only the registered local screen is used.
    const target = mobileAssistantServiceDestination(
      'calendar',
      context.platformTimetable ? 'platform' : 'campus',
      navigation,
    );
    if (
      target?.kind !== 'native' ||
      target.route !== 'PersonalCalendar' ||
      !openWithContinuation(() =>
        safeNavigate(
          navigation,
          'PersonalCalendar',
          { eventId: task.receipt.record.id },
          { fallbackMessage: null },
        ),
      )
    ) {
      setError('目前無法從此頁開啟行事曆。行程已保存，可從個人行事曆查看。');
    }
  };
  const { event } = task.proposal;
  const pending = task.state === 'saving' || task.state === 'checking';
  const status = assistantCalendarTaskStatus(task);
  const verifiedAt = (value: string) =>
    new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
  return (
    <View style={{ gap: 10, marginTop: 10 }}>
      <AssistantStateFade stateKey={status.label}>
        <AssistantStatusBadge tone={status.tone} label={status.label} />
      </AssistantStateFade>
      <View style={{ gap: 4 }}>
        <Text style={{ color: aiTokens.text, fontSize: 17, fontWeight: '600' }}>{event.title}</Text>
        <Text
          style={{ color: aiTokens.textSecondary, lineHeight: 23, fontVariant: ['tabular-nums'] }}
        >
          {event.date}
          {event.endDate ? ` 至 ${event.endDate}` : ''} ·{' '}
          {event.allDay ? '全天' : `${event.startTime}–${event.endTime}`}（台灣時間）
        </Text>
        {event.location ? (
          <Text style={{ color: aiTokens.textSecondary }}>地點：{event.location}</Text>
        ) : null}
      </View>
      <AssistantStateFade stateKey={task.state} style={{ gap: 10 }}>
        {task.state === 'review' ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <AIButton
                label="確認加入個人行事曆"
                accessibilityHint={
                  hasAssistantCalendarAvailabilityCheck(task.proposal)
                    ? `確認時會重新核對權限、課表與個人行程，時段仍可用才會加入；${NO_PHONE_REMINDER}`
                    : `加入目前帳號的個人行事曆，並檢查個人行程是否重疊；${NO_PHONE_REMINDER}`
                }
                disabled={disabled}
                onPress={() => void execute('confirm')}
              />
              <AIButton
                label="先不要"
                variant="ghost"
                disabled={disabled}
                onPress={() => {
                  if (!disabled && !lock.current && current())
                    onChange({ proposal: task.proposal, state: 'cancelled' });
                }}
              />
            </View>
          </>
        ) : pending ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AssistantPendingDots color={aiTokens.textSecondary} />
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: aiTokens.text, lineHeight: 23, flexShrink: 1 }}
            >
              {task.state === 'saving' ? '正在保存並讀回核對行程…' : '正在核對同一筆已送出的行程…'}
            </Text>
          </View>
        ) : task.state === 'verified' ? (
          <>
            <View style={{ gap: 2 }}>
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: aiTokens.text, lineHeight: 23 }}
              >
                已在這台手機保存並核對行程。
              </Text>
              <Text
                style={{
                  color: aiTokens.muted,
                  fontSize: 13,
                  lineHeight: 21,
                  fontVariant: ['tabular-nums'],
                }}
              >
                核對時間：{verifiedAt(task.receipt.verifiedAt)}
              </Text>
              <Text style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 21 }}>
                {NO_PHONE_REMINDER}
              </Text>
            </View>
            {task.warning ? (
              <Text
                accessibilityRole="alert"
                style={{ color: aiTokens.textSecondary, lineHeight: 23 }}
              >
                {task.warning}
              </Text>
            ) : null}
            {/* One action leads; checking the same record again is the quieter second. */}
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 16,
                rowGap: 4,
              }}
            >
              <AIButton
                label="查看已建立的行程"
                variant="ghost"
                disabled={disabled}
                onPress={open}
              />
              <TextAction
                label={task.checking ? '正在重新核對…' : '重新核對行程'}
                tone="neutral"
                disabled={disabled || !!task.checking}
                onPress={() => void execute('check')}
              />
            </View>
          </>
        ) : task.state === 'cancelled' ? (
          <Text style={{ color: aiTokens.muted, lineHeight: 23 }}>
            已取消這份草稿，尚未建立行程。
          </Text>
        ) : (
          <>
            <Text
              accessibilityRole="alert"
              style={{ color: aiTokens.textSecondary, lineHeight: 23 }}
            >
              {task.message}
            </Text>
            {task.state === 'unknown' && task.lastVerified ? (
              <Text style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 21 }}>
                先前核對時間：{verifiedAt(task.lastVerified.verifiedAt)}
                。這份歷史回執不代表目前仍有相同內容。
              </Text>
            ) : null}
            {task.state === 'unknown' ? (
              <AIButton
                label="重新核對行程"
                variant="ghost"
                disabled={disabled}
                onPress={() => void execute('check')}
              />
            ) : null}
          </>
        )}
      </AssistantStateFade>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: aiTokens.danger, lineHeight: 22 }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
