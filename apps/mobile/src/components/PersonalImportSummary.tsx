import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { PersonalImportKind } from '@campus/shared';
import { usePersonalImportScope } from '../state/personalImportScope';
import { loadPersonalImports } from '../services/personalImports';
import { safeNavigate } from '../utils/safeNavigate';
import { calendarScopeForRoute } from '../features/calendarScope';
import {
  switchCalendarScope,
  useOptionalRouteName,
  type ScopeNavigation,
} from './CalendarScopeSwitch';
import { EntryGroup, EntryRow, kitType } from '../ui/kit';
import { theme } from '../ui/theme';

/**
 * Entry to the user's own imported records (行事曆 / 課表 / 成績).
 * Name-only rows (AGENTS.md); only a read failure is shown as text.
 * Rows open inside the current tab when it hosts the page (Back returns here).
 */
export function PersonalImportSummary({ kind }: { kind: PersonalImportKind }) {
  const navigation = useNavigation();
  const calendarScope = calendarScopeForRoute(useOptionalRouteName());
  const scope = usePersonalImportScope();
  const key = scope ? JSON.stringify([scope, kind]) : '';
  const current = useRef(key);
  current.current = key;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (scope)
        void loadPersonalImports(scope)
          .then(() => {
            if (active && current.current === key) setFailedKey(null);
          })
          .catch(() => {
            if (active && current.current === key) setFailedKey(key);
          });
      return () => {
        active = false;
      };
    }, [key, scope]),
  );
  const names = { timetable: '課表', grades: '成績與學分', events: '行事曆' };
  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <EntryGroup>
        {kind === 'events' ? (
          <>
            <EntryRow
              icon="calendar-outline"
              name="個人行事曆"
              accessibilityLabel="開啟個人行事曆"
              onPress={() => {
                // On a calendar page this is the same move as the 個人 switch.
                const switched =
                  !!calendarScope &&
                  switchCalendarScope(navigation as ScopeNavigation, calendarScope, 'personal');
                if (!switched) safeNavigate(navigation, 'PersonalCalendar');
              }}
            />
            <EntryRow
              icon="document-attach-outline"
              name="從截圖或檔案匯入行程"
              accessibilityLabel="從截圖或檔案匯入行程"
              onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'events' })}
            />
          </>
        ) : (
          <EntryRow
            icon="document-attach-outline"
            name="匯入紀錄"
            accessibilityLabel={`匯入${names[kind]}／查看個人紀錄`}
            onPress={() => safeNavigate(navigation, 'PersonalImport', { kind })}
          />
        )}
      </EntryGroup>
      {failedKey && failedKey === key ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          個人匯入紀錄暫時讀不到，請開啟匯入頁重試。
        </Text>
      ) : null}
    </View>
  );
}
