import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Pill } from '../../ui/components';
import { theme } from '../../ui/theme';
import type { TronClassCourseworkView } from '../../hooks/useTronClassCoursework';
import {
  formatTronClassDeadline,
  formatTronClassDueDay,
  tronClassDeadlineStatus,
  type TronClassCalendarDeadline,
} from './tronClassDeadlines';

export const TRONCLASS_SOURCE_LABEL = '玩課雲';

/** A deadline opens that homework in the workspace, not only its front page. */
const DEADLINE_HINT = '在玩課雲課務開啟這份作業';

function accessibilityName(item: TronClassCalendarDeadline): string {
  return `查看玩課雲作業：${item.title}${item.courseName ? `，${item.courseName}` : ''}`;
}

/** Selected-day row, laid out like a campus assignment deadline. */
export function TronClassDeadlineRow(props: {
  item: TronClassCalendarDeadline;
  now: number;
  onPress: () => void;
}) {
  const { item } = props;
  const status = tronClassDeadlineStatus(item, props.now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityName(item)}
      accessibilityHint={DEADLINE_HINT}
      onPress={props.onPress}
      style={({ pressed }) => ({
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.colors.warningSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="document-text" size={18} color={theme.colors.warning} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14 }}>
            {item.title}
          </Text>
          <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 3 }}>
            截止 {formatTronClassDeadline(item.dueAt)}
            {item.courseName ? ` · ${item.courseName}` : ''}
          </Text>
          {status ? (
            <Text style={{ color: theme.colors.warning, fontSize: 12, marginTop: 2 }}>
              {status}
            </Text>
          ) : null}
        </View>
        <Pill text={TRONCLASS_SOURCE_LABEL} kind="warning" size="sm" />
      </View>
    </Pressable>
  );
}

/** Compact row for the next-7-days list. */
export function TronClassUpcomingRow(props: {
  item: TronClassCalendarDeadline;
  onPress: () => void;
}) {
  const { item } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityName(item)}
      accessibilityHint={DEADLINE_HINT}
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: theme.radius.sm,
        backgroundColor: theme.colors.surface,
        opacity: pressed ? 0.9 : 1,
      })}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: theme.radius.full,
          backgroundColor: theme.colors.warning,
        }}
      />
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.colors.text, fontSize: 14 }}>{item.title}</Text>
        <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 }}>
          {TRONCLASS_SOURCE_LABEL}
          {item.courseName ? ` · ${item.courseName}` : ''}
        </Text>
      </View>
      <Pill text={formatTronClassDueDay(item.dueAt)} size="sm" kind="muted" />
    </Pressable>
  );
}

function Notice(props: {
  testID: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
  alert?: boolean;
  action?: { text: string; accessibilityLabel?: string; onPress: () => void };
}) {
  return (
    <View
      testID={props.testID}
      style={{
        padding: 14,
        gap: 10,
        borderRadius: theme.radius.md,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        borderLeftWidth: 3,
        borderLeftColor: theme.colors.warning,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <Ionicons name={props.icon} size={18} color={theme.colors.warning} />
        <Text
          accessibilityRole={props.alert ? 'alert' : 'text'}
          style={{ flex: 1, color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 }}
        >
          {props.text}
        </Text>
      </View>
      {props.action ? (
        <Button
          text={props.action.text}
          accessibilityLabel={props.action.accessibilityLabel}
          kind="outline"
          size="small"
          onPress={props.action.onPress}
        />
      ) : null}
    </View>
  );
}

/**
 * Connection and completeness notes for the TronClass deadlines on the calendar.
 * Nothing is shown when TronClass is unavailable or the student never connected.
 */
export function TronClassCalendarNotices(props: {
  view: TronClassCourseworkView;
  onOpenWorkspace: () => void;
}) {
  const { view } = props;
  if (view.phase === 'unavailable') return null;
  const snapshot = view.snapshot;
  const incomplete = !!snapshot && (snapshot.partial || snapshot.errors.length > 0);
  const notices: React.ReactNode[] = [];
  if (view.reconnect) {
    notices.push(
      <Notice
        key="reconnect"
        testID="tronclass-calendar-reconnect"
        icon="link-outline"
        text="玩課雲連接已到期，重新連接後作業截止會自動出現在行事曆。"
        action={{ text: '重新連接玩課雲', onPress: props.onOpenWorkspace }}
      />,
    );
  } else if (view.phase === 'error') {
    notices.push(
      <Notice
        key="error"
        testID="tronclass-calendar-error"
        icon="alert-circle-outline"
        alert
        text={
          view.error ? `目前無法讀取玩課雲作業截止：${view.error}` : '目前無法讀取玩課雲作業截止。'
        }
        action={{
          text: '重新讀取',
          accessibilityLabel: '重新讀取玩課雲作業',
          onPress: () => void view.refresh(),
        }}
      />,
    );
  } else if (view.phase === 'reading' && !snapshot) {
    notices.push(
      <Notice
        key="reading"
        testID="tronclass-calendar-reading"
        icon="time-outline"
        text="正在讀取玩課雲作業截止，其他事件可以先看。"
      />,
    );
  }
  if (incomplete) {
    notices.push(
      <Notice
        key="partial"
        testID="tronclass-calendar-partial"
        icon="warning-outline"
        alert
        text="玩課雲這次只讀到部分課程資料，行事曆上的作業截止可能不完整。"
      />,
    );
  }
  return notices.length ? <View style={{ gap: 10 }}>{notices}</View> : null;
}
