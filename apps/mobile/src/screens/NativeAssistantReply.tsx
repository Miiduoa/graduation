import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { getAssistantService } from '@campus/shared/src/assistantServices';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { nativeAssistantError, nativeAssistantReplyTasks, type NativeAssistantReply as Reply, type NativeAssistantTask, type NativeAssistantV2Client } from '../services/nativeAssistantV2';
import { nativeAssistantReminderCopy } from '../services/nativeAssistantReminder';
import { openPersonalReminderSettings } from '../services/personalEventReminders';
import { canNavigateToMobileService, mobileAssistantServiceDestination, navigateMobileAssistantService } from '../services/assistantServiceNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { useAssistantContinuation } from '../services/assistantContinuation';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

export function NativeAssistantReply({ reply, client, disabled, navigation, onBusy, recovered, onTaskChange }: {
  reply?: Reply; recovered?: NativeAssistantTask[]; client: NativeAssistantV2Client; disabled: boolean;
  navigation: ServiceScreenProps['navigation']; onBusy(value: boolean): void; onTaskChange?(task: NativeAssistantTask): void;
}) {
  useThemeVersion();
  const [tasks, setTasks] = useState<NativeAssistantTask[]>(() => recovered ?? (reply ? nativeAssistantReplyTasks(reply) : []));
  const [error, setError] = useState(''), mounted = useRef(true), lock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setTasks(recovered ?? (reply ? nativeAssistantReplyTasks(reply) : [])); }, [recovered, reply]);
  const current = () => mounted.current && client.isCurrent();
  const open = useAssistantContinuation(navigation, current);
  const change = (task: NativeAssistantTask) => {
    setTasks(items => items.map(item => item.card.mutationId === task.card.mutationId ? task : item));
    onTaskChange?.(task);
  };
  const execute = async (action: 'confirm' | 'cancel' | 'reconcile' | 'continue', task: NativeAssistantTask) => {
    if (disabled || lock.current || !current()) return;
    lock.current = true; onBusy(true); setError('');
    change({ card: task.card, reminder: task.reminder, state: action === 'confirm' ? 'executing' : 'checking' });
    try {
      const result = await client.perform(action, task.card);
      if (current()) change(result);
    } catch (failure) {
      if (current()) { change({ card: task.card, reminder: task.reminder, state: 'unknown', message: '尚未確認原操作結果，請重新核對。' }); setError(nativeAssistantError(failure)); }
    } finally { lock.current = false; if (current()) onBusy(false); }
  };
  const openReminderSettings = async () => {
    if (disabled || lock.current || !current()) return;
    lock.current = true; onBusy(true); setError('');
    try { await openPersonalReminderSettings(); }
    catch { if (current()) setError('無法開啟通知設定，請稍後再試。'); }
    finally { lock.current = false; if (current()) onBusy(false); }
  };
  return <View style={{ gap: 14 }}>
    {reply?.answer ? <Text style={{ color: aiTokens.text, fontSize: 16, lineHeight: 24 }}>{reply.answer}</Text> : null}
    {reply?.blockedReason ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>{reply.blockedReason}</Text> : null}
    {tasks.map(task => {
      const { card } = task;
      const assignment = card.tool === 'propose_assignment_submission', calendar = card.tool === 'propose_personal_event';
      const reviewing = task.state === 'review' && client.isIssued(card);
      const checking = task.state === 'executing' || task.state === 'checking';
      const service = card.tool === 'propose_food_order' ? 'food' : card.args.page;
      const handoff = !calendar && !assignment && mobileAssistantServiceDestination(service, 'platform', navigation, undefined, client.scope.schoolId);
      const serviceName = getAssistantService(service)?.label ?? '相關功能';
      const label = task.state === 'submitted' ? '已核對繳交紀錄' : task.state === 'verified' ? '已核對雲端行程'
        : task.state === 'review' ? reviewing ? '待確認' : '提議已更新' : task.state === 'executing' ? '正在送出…'
          : task.state === 'checking' ? '正在核對…' : task.state === 'revoked' ? '已取消' : '需要核對';
      return <View key={card.mutationId} style={{ gap: 8, borderWidth: 1, borderColor: aiTokens.border, borderRadius: 12, padding: 12 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text, fontWeight: '700' }}>{label}</Text>
        <Text style={{ color: aiTokens.text, fontSize: 17, fontWeight: '600' }}>{String(assignment ? card.args.assignmentTitle : calendar ? card.args.title : serviceName)}</Text>
        {assignment ? <>
          <Text style={{ color: aiTokens.text }}>{String(card.args.courseTitle)}</Text>
          <Text selectable style={{ color: aiTokens.text, lineHeight: 23 }}>{String(card.args.body)}</Text>
          {card.args.dueAt ? <Text style={{ color: aiTokens.textSecondary }}>截止：{new Date(String(card.args.dueAt)).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}</Text> : null}
        </> : calendar ? <>
          <Text style={{ color: aiTokens.textSecondary }}>{String(card.args.date)}{card.args.endDate ? ` 至 ${card.args.endDate}` : ''} · {card.args.allDay ? '全天' : `${card.args.startTime}–${card.args.endTime}`}（台灣時間）</Text>
          {card.args.location ? <Text style={{ color: aiTokens.textSecondary }}>{String(card.args.location)}</Text> : null}
        </> : null}
        {'message' in task && task.message ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>{task.message}</Text> : null}
        {task.reminder ? <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text }}>{nativeAssistantReminderCopy(task.reminder)}</Text> : null}
        {task.state === 'verified' ? <>
          <Text style={{ color: aiTokens.text }}>已在雲端保存並核對行程。</Text>
          {task.local === 'ready' && canNavigateToMobileService(navigation, 'PersonalCalendar') ? <AIButton label="查看雲端已建立的行程" variant="ghost" disabled={disabled}
            onPress={() => { if (current() && !lock.current && canNavigateToMobileService(navigation, 'PersonalCalendar'))
              open(() => safeNavigate(navigation, 'PersonalCalendar', { eventId: task.receipt.record.id }, { fallbackMessage: null })); }} /> : null}
        </> : task.state === 'submitted' ? <>
          <Text style={{ color: aiTokens.text }}>已讀回相同原文的繳交紀錄。</Text>
          <Text style={{ color: aiTokens.textSecondary }}>繳交時間：{new Date(task.receipt.submittedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}</Text>
          {canNavigateToMobileService(navigation, 'NuniWorkspace') ? <AIButton label="查看已繳交的作業" variant="ghost" disabled={disabled}
            onPress={() => { if (current() && !lock.current && canNavigateToMobileService(navigation, 'NuniWorkspace')) open(() => safeNavigate(navigation, 'NuniWorkspace', {
              tab: 'courses', workspaceId: task.receipt.workspaceId, assignmentId: task.receipt.assignmentId,
              assistantAccountId: client.scope.accountId,
            }, { fallbackMessage: null })); }} /> : null}
        </> : null}
        {reviewing && (calendar || assignment) ? <View style={{ gap: 8 }}>
          <AIButton label={assignment ? '確認繳交這段原文' : task.reminder ? '確認行程與提醒' : '確認加入雲端行事曆'} disabled={disabled}
            onPress={() => void execute('confirm', task)} />
          <AIButton label="取消這筆提議" variant="ghost" disabled={disabled} onPress={() => void execute('cancel', task)} />
        </View> : handoff && handoff.kind === 'native' ? <AIButton label={`開啟${serviceName}`} variant="ghost" disabled={disabled}
          onPress={() => { if (current() && !lock.current) open(() => navigateMobileAssistantService(service,
            'platform', navigation, undefined, client.scope.schoolId)); }} /> : null}
        {calendar || assignment ? <>
          {task.state === 'verified' && task.reminder?.status === 'permission_needed' ?
            <AIButton label="開啟通知設定" variant="ghost" disabled={disabled} onPress={() => void openReminderSettings()} /> : null}
          {task.state === 'verified' && task.local === 'unavailable' ?
            <AIButton label="更新此裝置的行程" disabled={disabled} onPress={() => void execute('continue', task)} /> : null}
          {task.state === 'verified' && task.local === 'ready' && task.reminder &&
            ['not_set', 'pending', 'error', 'permission_needed', 'limit_deferred', 'unknown'].includes(task.reminder.status) ?
            <AIButton label="繼續設定裝置提醒" disabled={disabled} onPress={() => void execute('continue', task)} /> : null}
          {!checking && !['review', 'revoked'].includes(task.state) ? <AIButton label="重新核對原操作" variant="ghost" disabled={disabled}
            onPress={() => void execute('reconcile', task)} /> : null}
          {!checking && ['absent', 'conflict', 'blocked'].includes(task.state) ? <AIButton label="取消原提議" variant="ghost" disabled={disabled}
            onPress={() => void execute('cancel', task)} /> : null}
          {!checking && ['unknown', 'absent', 'conflict'].includes(task.state) &&
            canNavigateToMobileService(navigation, assignment ? 'NuniWorkspace' : 'PersonalCalendar') ?
            <AIButton label={assignment ? '查看這份作業紀錄' : '查看個人行事曆'} variant="ghost" disabled={disabled}
              onPress={() => {
                const route = assignment ? 'NuniWorkspace' : 'PersonalCalendar';
                if (!current() || lock.current || !canNavigateToMobileService(navigation, route)) return;
                open(() => safeNavigate(navigation, route, assignment ? { tab: 'courses', workspaceId: card.args.workspaceId,
                  assignmentId: card.args.assignmentId, assistantAccountId: client.scope.accountId } : { eventId: card.mutationId }, { fallbackMessage: null }));
              }} /> : null}
        </> : null}
      </View>;
    })}
    {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
  </View>;
}
