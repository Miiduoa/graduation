/**
 * 執行結果（Figma M18）。顯示一項助理行程任務讀回的結果，並沿用原本的行程卡處理
 * 重新核對、確認或取消；同一筆 mutation 只會重新核對，不會再建立一次。
 * 只有讀回行事曆結果（verified）才顯示「已加入」。
 */
import React from 'react';
import { ScrollView, View } from 'react-native';
import {
  ASSISTANT_TASK_LOG_PILL,
  assistantEventTimeLabel,
  type AssistantTaskLogStatus,
} from '@campus/shared/src/assistantTaskLog';
import { rootNavigateNested } from '../../app/rootNavigation';
import {
  assistantBatchStatus,
  assistantTaskStatus,
} from '../../features/assistantTaskLog';
import type { AssistantCalendarTask } from '../../services/assistantCalendarExecution';
import type { AssistantCalendarBatchView } from '../../services/assistantCalendarBatchExecution';
import { useAssistantCalendarRecovery } from '../../state/useAssistantCalendarRecovery';
import {
  ActionButton,
  PageTitle,
  StatePanel,
  StatusPill,
  SummaryCard,
  type SummaryRowProps,
} from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { safeNavigate } from '../../utils/safeNavigate';
import { AssistantCalendarAction } from '../AssistantCalendarAction';
import { AssistantCalendarBatchAction } from '../AssistantCalendarBatchAction';
import { useAssistantCalendarScope } from './useAssistantCalendarScope';
import type { ServiceScreenProps } from '../UnavailableFeatureScreen';

type Props = {
  navigation?: ServiceScreenProps['navigation'];
  route?: { params?: { kind?: 'event' | 'batch'; id?: string } };
};

function formatCheckedAt(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const taipei = new Date(at + 8 * 60 * 60 * 1000).toISOString();
  return `${Number(taipei.slice(5, 7))}/${Number(taipei.slice(8, 10))} ${taipei.slice(11, 16)}`;
}

function eventHeading(status: AssistantTaskLogStatus): string {
  switch (status) {
    case 'done':
      return '行程已建立';
    case 'needsCheck':
      return '行程結果尚未確認';
    case 'pending':
      return '行程尚未確認';
    case 'checking':
      return '正在核對行程';
    case 'blocked':
      return '行程未建立';
    case 'cancelled':
    default:
      return '已取消這項提議';
  }
}

function eventSummary(task: AssistantCalendarTask): { title: string; rows: SummaryRowProps[] } {
  const status = assistantTaskStatus(task);
  const rows: SummaryRowProps[] = [
    { label: '行程', value: task.proposal.event.title },
    { label: '時間', value: assistantEventTimeLabel(task.proposal.event) },
  ];
  if (task.proposal.event.location) rows.push({ label: '地點', value: task.proposal.event.location });
  if (task.state === 'verified') {
    const checked = formatCheckedAt(task.receipt.verifiedAt);
    if (checked) rows.push({ label: '核對時間', value: checked });
  } else if (task.state === 'unknown') {
    rows.push({ label: '狀態', value: '尚未讀回這次操作結果', tone: 'warning' });
  } else if (task.state === 'blocked') {
    rows.push({ label: '狀態', value: task.message, tone: 'danger' });
  }
  return { title: eventHeading(status), rows };
}

function batchSummary(batch: AssistantCalendarBatchView): { title: string; rows: SummaryRowProps[] } {
  const status = assistantBatchStatus(batch);
  const { verified, total } = batch.progress;
  const title =
    status === 'done'
      ? `${verified} 段行程已加入`
      : status === 'partial'
        ? '部分行程已建立'
        : status === 'cancelled'
          ? '已取消這批提議'
          : status === 'checking'
            ? '正在核對這批行程'
            : status === 'needsCheck'
              ? '這批行程尚未確認'
              : `新增 ${total} 段行程`;
  const rows: SummaryRowProps[] = batch.steps.map((step) => ({
    label: step.event.title,
    value: assistantEventTimeLabel(step.event),
  }));
  if (status === 'partial' || status === 'needsCheck') {
    rows.push({ label: '已核對', value: `${verified} 段` });
    rows.push({ label: '待核對', value: `${total - verified} 段`, tone: 'warning' });
  }
  if (batch.stop?.message && status !== 'done') {
    rows.push({ label: '狀態', value: batch.stop.message, tone: 'warning' });
  }
  return { title, rows };
}

export function AssistantExecutionResultScreen({ navigation, route }: Props) {
  useThemeVersion();
  const kind = route?.params?.kind === 'batch' ? 'batch' : 'event';
  const id = typeof route?.params?.id === 'string' ? route.params.id : '';
  const scope = useAssistantCalendarScope();
  const recovery = useAssistantCalendarRecovery(scope.context);
  const task =
    kind === 'event' ? recovery.tasks.find((entry) => entry.proposal.mutationId === id) : undefined;
  const batch =
    kind === 'batch' ? recovery.batches.find((entry) => entry.plan.id === id) : undefined;
  const status = task ? assistantTaskStatus(task) : batch ? assistantBatchStatus(batch) : null;
  const pill = status ? ASSISTANT_TASK_LOG_PILL[status] : null;
  const summary = task ? eventSummary(task) : batch ? batchSummary(batch) : null;
  const openCalendar = () => {
    safeNavigate(navigation, 'PersonalCalendar');
  };
  const backToToday = () => {
    rootNavigateNested('Today', 'TodayHome');
  };

  let body: React.ReactNode;
  if (scope.resolving || recovery.loading) {
    body = <StatePanel kind="loading" title="正在核對結果…" variant="plain" />;
  } else if (!scope.owner) {
    body = (
      <StatePanel
        kind="unavailable"
        title="登入學校帳號後才能查看結果"
        primaryAction={{ label: '回到今天', onPress: backToToday }}
      />
    );
  } else if ((recovery.error || recovery.batchError) && !summary) {
    body = (
      <StatePanel
        kind="error"
        title="無法讀取這次操作的結果"
        primaryAction={{ label: '重新核對', onPress: () => void recovery.reload() }}
      />
    );
  } else if (!summary) {
    body = (
      <StatePanel
        kind="empty"
        title="找不到這項任務"
        primaryAction={{
          label: '查看任務紀錄',
          onPress: () => safeNavigate(navigation, 'AssistantTaskLog'),
        }}
      />
    );
  } else {
    body = (
      <>
        <SummaryCard
          testID="assistant-result-summary"
          title={summary.title}
          titleAccessory={
            status === 'done' ? (
              <StatusPill status="done" label="已核對" />
            ) : pill ? (
              <StatusPill status={pill.status} label={pill.label} />
            ) : undefined
          }
          rows={summary.rows}
        />
        {/* The original card keeps every re-check, confirm and cancel rule; it never re-creates. */}
        {status !== 'done' && status !== 'cancelled' ? (
          <View
            style={{
              backgroundColor: theme.colors.surface,
              borderRadius: 20,
              padding: 4,
            }}
          >
            {task ? (
              <AssistantCalendarAction
                task={task}
                context={scope.context}
                navigation={navigation}
                disabled={false}
                onChange={(next) => recovery.updateTask(next, task.proposal.mutationId)}
              />
            ) : batch ? (
              <AssistantCalendarBatchAction
                batch={batch}
                context={scope.context}
                navigation={navigation}
                disabled={false}
                onChange={(next) => recovery.updateBatch(next, batch.plan.id)}
              />
            ) : null}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <ScrollView
      testID="assistant-execution-result"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 8,
        paddingBottom: 32,
        gap: 20,
      }}
    >
      <PageTitle title="執行結果" />
      {body}
      {summary ? (
        <View style={{ gap: 12 }}>
          <ActionButton
            label="查看行事曆"
            variant={status === 'done' ? 'primary' : 'secondary'}
            onPress={openCalendar}
          />
          <ActionButton label="回到今天" variant="ghost" onPress={backToToday} />
        </View>
      ) : null}
    </ScrollView>
  );
}
