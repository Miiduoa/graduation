/**
 * 任務紀錄（Figma M19）。列出這台手機找回的助理行程操作：處理中｜已完成。
 * 資料只來自本機行程紀錄（useAssistantCalendarRecovery），不跨裝置合併、不補樣本資料。
 */
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ASSISTANT_TASK_LOG_PILL,
  assistantTaskLogSections,
  splitAssistantTaskLog,
  type AssistantTaskLogItem,
} from '@campus/shared/src/assistantTaskLog';
import { useAssistantCalendarRecovery } from '../../state/useAssistantCalendarRecovery';
import { assistantTaskLogItems } from '../../features/assistantTaskLog';
import { PageTitle, SegmentedTabs, StatePanel, StatusPill, TaskCard, kitType } from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { safeNavigate } from '../../utils/safeNavigate';
import { useAssistantCalendarScope } from './useAssistantCalendarScope';
import type { ServiceScreenProps } from '../UnavailableFeatureScreen';

type Tab = 'active' | 'finished';

type Props = {
  navigation?: ServiceScreenProps['navigation'];
  route?: { params?: { tab?: Tab } };
};

export function AssistantTaskLogScreen({ navigation, route }: Props) {
  useThemeVersion();
  const scope = useAssistantCalendarScope();
  const recovery = useAssistantCalendarRecovery(scope.context);
  const [tab, setTab] = useState<Tab>(route?.params?.tab === 'finished' ? 'finished' : 'active');
  const items = assistantTaskLogItems(recovery.tasks, recovery.batches);
  const { active, finished } = splitAssistantTaskLog(items);
  const shown = tab === 'active' ? active : finished;
  const failed = !!(recovery.error || recovery.batchError);

  const openTask = (item: AssistantTaskLogItem) =>
    safeNavigate(navigation, 'AssistantExecutionResult', { kind: item.kind, id: item.id });

  const card = (item: AssistantTaskLogItem) => {
    const pill = ASSISTANT_TASK_LOG_PILL[item.status];
    return (
      <TaskCard
        key={`${item.kind}:${item.id}`}
        testID={`assistant-task-${item.id}`}
        title={item.title}
        meta={item.statusLine}
        status={pill ? <StatusPill status={pill.status} label={pill.label} /> : undefined}
        accessibilityLabel={[item.title, pill?.label, item.statusLine].filter(Boolean).join('，')}
        onPress={() => openTask(item)}
      />
    );
  };

  let body: React.ReactNode;
  if (scope.resolving || (recovery.loading && !items.length)) {
    body = <StatePanel kind="loading" title="正在讀取任務紀錄…" variant="plain" />;
  } else if (!scope.owner) {
    body = (
      <StatePanel
        kind="unavailable"
        title="登入學校帳號後才有任務紀錄"
        primaryAction={{
          label: '返回對話',
          onPress: () => safeNavigate(navigation, 'AIChat'),
        }}
      />
    );
  } else if (failed && !items.length) {
    body = (
      <StatePanel
        kind="error"
        title="無法讀取任務紀錄"
        primaryAction={{ label: '重新讀取', onPress: () => void recovery.reload() }}
      />
    );
  } else if (!shown.length) {
    body = (
      <StatePanel
        kind="empty"
        title={tab === 'active' ? '目前沒有處理中的任務' : '還沒有完成的任務'}
        variant="plain"
      />
    );
  } else if (tab === 'active') {
    body = <View style={{ gap: 12 }}>{shown.map(card)}</View>;
  } else {
    body = (
      <View style={{ gap: 20 }}>
        {assistantTaskLogSections(shown).map((section) => (
          <View key={section.title} style={{ gap: 12 }}>
            <Text accessibilityRole="header" style={{ ...kitType.subheading, color: theme.colors.text }}>
              {section.title}
            </Text>
            {section.items.map(card)}
          </View>
        ))}
      </View>
    );
  }

  return (
    <ScrollView
      testID="assistant-task-log"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 8,
        paddingBottom: 32,
        gap: 20,
      }}
    >
      <PageTitle title="任務紀錄" />
      <SegmentedTabs<Tab>
        testID="assistant-task-tabs"
        accessibilityLabel="任務狀態"
        tabs={[
          { id: 'active', label: '處理中' },
          { id: 'finished', label: '已完成' },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      {failed && items.length ? (
        <StatePanel
          kind="error"
          title="部分任務紀錄未能讀取"
          primaryAction={{ label: '重新讀取', onPress: () => void recovery.reload() }}
        />
      ) : null}
      {body}
    </ScrollView>
  );
}
