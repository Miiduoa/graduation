/**
 * 選擇對話對象 (Figma SV505) — pick a same-school member, then open the prepared
 * private conversation (ChatScreen confirms permission before any message is sent).
 */
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { isFirebaseMockMode } from '../firebase';
import {
  searchSchoolDirectoryByDisplayNamePrefix,
  type SchoolDirectoryProfile,
} from '../services/memberDirectory';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { ActionButton, EntryGroup, EntryRow, FieldInput, StatePanel } from '../ui/kit';

export function DmNewScreen(props: any) {
  const s = useThemeStyleSheet(createStyles);
  const nav = props?.navigation;
  const auth = useAuth();
  const { school } = useSchool();
  const myUid = auth.user?.uid;
  const [prefix, setPrefix] = useState('');
  const [debounced, setDebounced] = useState('');
  const [rows, setRows] = useState<SchoolDirectoryProfile[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(prefix.trim()), 300);
    return () => clearTimeout(id);
  }, [prefix]);

  useEffect(() => {
    if (!debounced || !school.id || isFirebaseMockMode()) {
      setRows([]);
      setState('idle');
      return;
    }
    let live = true;
    setState('loading');
    searchSchoolDirectoryByDisplayNamePrefix(school.id, debounced, 24)
      .then((found) => {
        if (!live) return;
        setRows(found.filter((row) => row.uid !== myUid));
        setState('ready');
      })
      .catch(() => {
        if (live) setState('error');
      });
    return () => {
      live = false;
    };
  }, [debounced, school.id, myUid, attempt]);

  const back = () => nav?.goBack?.();

  if (!myUid || !school.id) {
    return (
      <ScrollView style={s.page} contentContainerStyle={s.content}>
        <StatePanel
          kind="unavailable"
          title="登入學校以使用校園訊息"
          primaryAction={{ label: '返回訊息', onPress: back }}
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <FieldInput
        label="姓名開頭"
        value={prefix}
        onChangeText={setPrefix}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        testID="dm-new-search"
      />
      {state === 'loading' ? <StatePanel kind="loading" title="正在搜尋同校成員" /> : null}
      {state === 'error' ? (
        <StatePanel
          kind="error"
          title="暫時無法搜尋成員"
          secondaryAction={{ label: '重新搜尋', onPress: () => setAttempt((n) => n + 1) }}
        />
      ) : null}
      {state === 'ready' && rows.length === 0 ? (
        <StatePanel kind="empty" title="找不到符合的同校成員" />
      ) : null}
      {state === 'ready' && rows.length > 0 ? (
        <EntryGroup>
          {rows.map((row) => {
            const name = (row.displayName ?? '').trim() || '同校成員';
            return (
              <EntryRow
                key={row.uid}
                name={name}
                icon="person-circle-outline"
                accessibilityLabel={`${name}，同校成員`}
                accessibilityHint="開啟私人對話"
                onPress={() => nav?.navigate?.('Chat', { peerId: row.uid, conversationTitle: name })}
              />
            );
          })}
        </EntryGroup>
      ) : null}
      <ActionButton label="返回訊息" variant="ghost" onPress={back} />
    </ScrollView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      padding: theme.layout.screenHorizontalPadding,
      gap: 16,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
    },
  });
