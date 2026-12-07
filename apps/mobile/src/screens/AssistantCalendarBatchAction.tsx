import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  cancelRemainingAssistantCalendarBatch,
  confirmAssistantCalendarBatch,
  recheckAssistantCalendarBatch,
  type AssistantCalendarBatchView,
  type AssistantCalendarBatchSourceChecks,
} from '../services/assistantCalendarBatchExecution';
import {
  assistantCalendarOwner,
  type AssistantCalendarContext,
} from '../services/assistantCalendarExecution';
import { mobileAssistantServiceDestination } from '../services/assistantServiceNavigation';
import { Ionicons } from '@expo/vector-icons';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { TextAction } from '../ui/interactive/TextAction';
import { safeNavigate } from '../utils/safeNavigate';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import type { NuniPlanAssignmentNavigation } from './NuniPlanAssignmentOpenButton';
import { useAssistantContinuation } from '../services/assistantContinuation';
import {
  AssistantScopeNote,
  AssistantStateFade,
  AssistantStatusBadge,
  type AssistantActionTone,
} from './AssistantActionStatus';
import { AssistantPendingDots } from './AssistantReplyPending';

const timeLabel = (value: string) =>
  new Date(value).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour12: false,
  });

const UNREAD_STOPS = new Set(['unknown', 'unavailable', 'timeout', 'aborted']);

/** The whole plan's state: words and an icon, never colour alone. */
export function assistantCalendarBatchStatus(
  batch: AssistantCalendarBatchView,
  action: 'confirm' | 'check' | 'cancel' | null,
): { tone: AssistantActionTone; label: string } {
  if (action === 'cancel') return { tone: 'progress', label: '處理中' };
  if (batch.checking || action === 'check') return { tone: 'progress', label: '核對中' };
  if (batch.state === 'running' || action === 'confirm')
    return { tone: 'progress', label: '保存中' };
  if (batch.state === 'completed') return { tone: 'success', label: '已核對' };
  if (batch.state === 'cancelled') return { tone: 'neutral', label: '已取消' };
  if (batch.state === 'paused')
    return batch.stop && UNREAD_STOPS.has(batch.stop.reason)
      ? { tone: 'warning', label: '無法確認' }
      : { tone: 'warning', label: '已暫停' };
  return { tone: 'review', label: '待確認' };
}

type StepMark = { icon: React.ComponentProps<typeof Ionicons>['name']; color: string };

/** A saved plan never carries approval. Every run starts with this explicit confirmation. */
export function AssistantCalendarBatchAction({
  batch,
  context,
  navigation,
  disabled,
  onChange,
  sourceChecks,
}: {
  batch: AssistantCalendarBatchView;
  context: AssistantCalendarContext;
  navigation: ServiceScreenProps['navigation'];
  disabled: boolean;
  onChange: (next: AssistantCalendarBatchView) => void;
  sourceChecks?: AssistantCalendarBatchSourceChecks;
}) {
  const mounted = useRef(true);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const latest = useRef(batch);
  latest.current = batch;
  const [action, setAction] = useState<'confirm' | 'check' | 'cancel' | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const haptics = useHaptics();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    const focused = navigation as NuniPlanAssignmentNavigation | undefined;
    return focused?.addListener?.('blur', () => controller.current?.abort());
  }, [navigation]);
  const current = () =>
    mounted.current &&
    context.isCurrent() &&
    assistantCalendarOwner(context) === batch.plan.owner &&
    context.schoolId === batch.plan.schoolId;
  const openWithContinuation = useAssistantContinuation(navigation, current);
  const coursework = batch.plan.kind === 'coursework-study';
  const sourceReady = !coursework || !!sourceChecks;
  const unread = batch.stop?.reason === 'unavailable' || batch.stop?.reason === 'timeout';
  const canContinue =
    sourceReady &&
    !batch.plan.cancelledAt &&
    batch.state !== 'cancelled' &&
    !unread &&
    batch.progress.notStarted > 0 &&
    batch.steps.every(
      (step) =>
        step.state === 'not-started' ||
        (step.state === 'recorded' && step.task.state === 'verified' && !step.task.warning),
    );
  // A plan nothing has been written for yet offers only 確認／取消: re-reading it could not
  // change anything, and confirming checks every step again before it writes. Once a
  // step was sent, stopped or could not be read, 重新核對 stays as the quiet third action.
  const offerRecheck = !(
    canContinue &&
    !batch.stop &&
    batch.steps.every((step) => step.state === 'not-started')
  );
  const execute = async (nextAction: 'confirm' | 'check' | 'cancel') => {
    if (
      disabled ||
      lock.current ||
      !current() ||
      (navigation as NuniPlanAssignmentNavigation | undefined)?.isFocused?.() === false ||
      (nextAction === 'confirm' && !canContinue)
    )
      return;
    lock.current = true;
    setAction(nextAction);
    setStopping(false);
    setError('');
    const run = new AbortController();
    controller.current = run;
    const update = (next: AssistantCalendarBatchView) => {
      if (current()) {
        latest.current = next;
        onChange(next);
      }
    };
    update({
      ...batch,
      ...(nextAction === 'confirm' ? { state: 'running' as const } : { checking: true }),
    });
    try {
      const access = { ...context, isCurrent: current };
      const result =
        nextAction === 'confirm'
          ? await confirmAssistantCalendarBatch(batch.plan, access, {
              signal: run.signal,
              onUpdate: update,
              sourceChecks,
            })
          : nextAction === 'cancel'
            ? await cancelRemainingAssistantCalendarBatch(batch.plan, access)
            : await recheckAssistantCalendarBatch(batch.plan, access);
      update(result);
      if (current()) {
        // Success only when every step was read back without a warning.
        const proven = result.steps.every(
          (step) =>
            step.state === 'recorded' && step.task.state === 'verified' && !step.task.warning,
        );
        if (result.state === 'completed' && proven) haptics.success();
        else if (result.state === 'paused' || result.state === 'completed') haptics.warning();
      }
    } catch {
      // A thrown call cannot prove that a write did not happen. Recheck must
      // resolve the original operations before another confirmation is offered.
      if (current()) {
        update({
          ...latest.current,
          state: 'paused',
          checking: false,
          stop: {
            reason: 'unavailable',
            message: '這次無法完整核對進度。請重新核對整份行程後，再決定是否接續。',
          },
        });
        haptics.warning();
      }
    } finally {
      lock.current = false;
      if (controller.current === run) controller.current = null;
      if (current()) {
        setAction(null);
        setStopping(false);
      }
    }
  };
  const open = (eventId: string) => {
    if (disabled || lock.current || !current()) return;
    const target = mobileAssistantServiceDestination(
      'calendar',
      context.platformTimetable ? 'platform' : 'campus',
      navigation,
    );
    if (
      target?.kind !== 'native' ||
      target.route !== 'PersonalCalendar' ||
      !openWithContinuation(() =>
        safeNavigate(navigation, 'PersonalCalendar', { eventId }, { fallbackMessage: null }),
      )
    ) {
      setError('目前無法從此頁開啟行事曆。已核對的行程可從個人行事曆查看。');
    }
  };
  const pending = batch.state === 'running' || !!batch.checking || !!action;
  const status = assistantCalendarBatchStatus(batch, action);
  const stepMark = (state: 'verified' | 'problem' | 'running' | 'waiting'): StepMark =>
    state === 'verified'
      ? { icon: 'checkmark-circle', color: aiTokens.success }
      : state === 'problem'
        ? { icon: 'alert-circle-outline', color: aiTokens.warning }
        : state === 'running'
          ? { icon: 'sync-outline', color: aiTokens.textSecondary }
          : { icon: 'ellipse-outline', color: aiTokens.muted };
  return (
    <View style={{ gap: 12, marginTop: 10 }}>
      <View style={{ gap: 6 }}>
        <AssistantStateFade stateKey={status.label}>
          <AssistantStatusBadge tone={status.tone} label={status.label} />
        </AssistantStateFade>
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: aiTokens.text,
            fontSize: 16,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          }}
        >
          {batch.state === 'completed'
            ? `已逐筆保存並核對 ${batch.progress.total} 筆${coursework ? '準備' : ''}行程。`
            : `已核對 ${batch.progress.verified}／${batch.progress.total} 筆行程`}
        </Text>
      </View>
      {batch.steps.map((step, index) => {
        const task = step.state === 'recorded' ? step.task : undefined;
        const mark = stepMark(
          task?.state === 'verified'
            ? 'verified'
            : task
              ? 'problem'
              : step.state === 'running'
                ? 'running'
                : 'waiting',
        );
        return (
          <View
            key={step.id}
            style={{
              flexDirection: 'row',
              gap: 10,
              paddingTop: 10,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: aiTokens.border,
            }}
          >
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ paddingTop: 3 }}
            >
              <Ionicons name={mark.icon} size={16} color={mark.color} />
            </View>
            <AssistantStateFade
              stateKey={task ? task.state : step.state}
              style={{ flex: 1, minWidth: 0, gap: 6 }}
            >
              <Text style={{ color: aiTokens.text, fontSize: 17, fontWeight: '600' }}>
                {index + 1}. {step.event.title}
              </Text>
              {batch.plan.steps[index].source ? (
                <Text style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
                  {batch.plan.steps[index].source!.expected.courseName} · 作業截止：
                  {timeLabel(batch.plan.steps[index].source!.expected.dueAt)}
                </Text>
              ) : null}
              <Text
                style={{
                  color: aiTokens.textSecondary,
                  lineHeight: 23,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {step.event.date}
                {step.event.endDate ? ` 至 ${step.event.endDate}` : ''} ·{' '}
                {step.event.allDay ? '全天' : `${step.event.startTime}–${step.event.endTime}`}
                （台灣時間）
              </Text>
              {step.event.location ? (
                <Text style={{ color: aiTokens.textSecondary }}>地點：{step.event.location}</Text>
              ) : null}
              {task?.state === 'verified' ? (
                <>
                  <Text style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
                    已保存並讀回核對
                  </Text>
                  <Text
                    style={{ color: aiTokens.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}
                  >
                    核對時間：{timeLabel(task.receipt.verifiedAt)}
                  </Text>
                  {task.warning ? (
                    <Text accessibilityRole="alert" style={{ color: aiTokens.textSecondary }}>
                      {task.warning}
                    </Text>
                  ) : null}
                  <TextAction
                    label={`查看行程：${step.event.title}`}
                    disabled={disabled || pending}
                    onPress={() => open(task.receipt.record.id)}
                  />
                </>
              ) : task ? (
                <>
                  <Text
                    accessibilityRole="alert"
                    style={{ color: aiTokens.textSecondary, lineHeight: 23 }}
                  >
                    {task.message}
                  </Text>
                  {task.state === 'unknown' && task.lastVerified ? (
                    <Text style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 21 }}>
                      先前核對時間：{timeLabel(task.lastVerified.verifiedAt)}
                      。目前內容可能已不同。
                    </Text>
                  ) : null}
                </>
              ) : (
                <Text style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
                  {step.state === 'running'
                    ? coursework
                      ? '正在核對來源、保存並讀回…'
                      : '正在保存並讀回核對…'
                    : unread
                      ? '操作進度待重新核對'
                      : batch.plan.cancelledAt
                        ? '已取消，尚未開始'
                        : '尚未開始'}
                </Text>
              )}
            </AssistantStateFade>
          </View>
        );
      })}
      {batch.stop ? (
        <Text accessibilityRole="alert" style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
          {batch.stop.message}
        </Text>
      ) : null}
      {!sourceReady && batch.progress.notStarted > 0 ? (
        <Text accessibilityRole="alert" style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
          目前無法連線核對這份準備安排的原作業。請回到原帳號的上課助理再接續；既有行程仍可重新核對。
        </Text>
      ) : null}
      {pending ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AssistantPendingDots color={aiTokens.textSecondary} />
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: aiTokens.textSecondary, lineHeight: 23, flexShrink: 1 }}
            >
              {stopping
                ? '正在停止後續安排；已送出的操作仍會保留並核對。'
                : action === 'cancel'
                  ? '正在保存取消決定並核對既有行程…'
                  : batch.checking
                    ? '正在重新核對整份行程…'
                    : '正在依序處理，完成一筆才會進入下一筆…'}
            </Text>
          </View>
          {action === 'confirm' ? (
            <AIButton
              label="停止後續行程"
              variant="ghost"
              disabled={stopping}
              onPress={() => {
                if (current() && controller.current) {
                  setStopping(true);
                  controller.current.abort();
                }
              }}
            />
          ) : null}
        </>
      ) : (
        <>
          {canContinue ? (
            <>
              <Text style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
                確認後會依序處理上方尚未開始的 {batch.progress.notStarted}{' '}
                筆行程。遇到結果不明或衝突會暫停；已完成的行程會保留。
                {/* What is not checked stays visible before consent; the rest of the scope is folded below. */}
                {coursework ? '' : '只檢查個人行程是否重疊，課表與校方排程請另外核對。'}
              </Text>
              {coursework ? (
                <Text style={{ color: aiTokens.textSecondary, lineHeight: 23 }}>
                  會先核對整組未開始的作業，每筆建立前再核對原作業與上方固定時段。作業已繳交、期限改變或時段衝突時，會停止後續安排。
                </Text>
              ) : null}
            </>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {canContinue ? (
              <AIButton
                label={
                  batch.progress.verified
                    ? `確認接續剩餘 ${batch.progress.notStarted} 筆行程`
                    : `確認加入 ${batch.progress.notStarted} 筆行程`
                }
                disabled={disabled}
                onPress={() => void execute('confirm')}
              />
            ) : null}
            {!batch.plan.cancelledAt && batch.progress.notStarted > 0 ? (
              <AIButton
                label="取消尚未開始的行程"
                variant="ghost"
                disabled={disabled || unread}
                onPress={() => void execute('cancel')}
              />
            ) : null}
          </View>
          {offerRecheck ? (
            <TextAction
              label="重新核對整份行程"
              disabled={disabled}
              onPress={() => void execute('check')}
            />
          ) : null}
        </>
      )}
      <AssistantScopeNote>
        {coursework
          ? '準備行程保存在這台手機目前帳號的個人行事曆；各段保留至少 10 分鐘間隔。重開 App 後需要再次確認與核對來源，才會接續原先預覽的時段。作業完成與繳交進度請看課程頁。'
          : '行程保存在這台手機目前帳號的個人行事曆；重開 App 後需要再次確認，才會接續尚未開始的安排。會檢查個人行程的重疊，課表與校方排程請另外核對。'}
      </AssistantScopeNote>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: aiTokens.danger, lineHeight: 22 }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
