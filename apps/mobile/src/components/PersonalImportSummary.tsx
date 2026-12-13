import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { PersonalImportKind } from '@campus/shared';
import { usePersonalImportScope } from '../state/personalImportScope';
import { loadPersonalImports } from '../services/personalImports';
import { safeNavigate, type SafeNavigateOptions } from '../utils/safeNavigate';
import { EntryGroup, EntryRow, kitType } from '../ui/kit';
import { theme } from '../ui/theme';

/**
 * Entry to the user's own imported records (行事曆 / 課表 / 成績).
 * Name-only rows (AGENTS.md); only a read failure is shown as text.
 */
export function PersonalImportSummary({
  kind,
  navigationOptions,
}: {
  kind: PersonalImportKind;
  navigationOptions?: SafeNavigateOptions;
}) {
  const navigation = useNavigation();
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
              name="行事曆"
              accessibilityLabel="開啟個人行事曆"
              onPress={() =>
                safeNavigate(navigation, 'PersonalCalendar', undefined, navigationOptions)
              }
            />
            <EntryRow
              icon="document-attach-outline"
              name="從截圖或檔案匯入行程"
              accessibilityLabel="從截圖或檔案匯入行程"
              onPress={() =>
                safeNavigate(navigation, 'PersonalImport', { kind: 'events' }, navigationOptions)
              }
            />
          </>
        ) : (
          <EntryRow
            icon="document-attach-outline"
            name="匯入紀錄"
            accessibilityLabel={`匯入${names[kind]}／查看個人紀錄`}
            onPress={() => safeNavigate(navigation, 'PersonalImport', { kind }, navigationOptions)}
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
