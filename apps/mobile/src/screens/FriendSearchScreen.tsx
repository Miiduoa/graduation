/* eslint-disable */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '../ui/components';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { isFirebaseMockMode } from '../firebase';
import type { SchoolDirectoryProfile } from '../services/memberDirectory';
import { searchSchoolDirectoryByDisplayNamePrefix } from '../services/memberDirectory';
import { EntryGroup, EntryRow, StatePanel } from '../ui/kit';
import { RelationshipButtons } from '../components/RelationshipButtons';
import { PeerFollowButton } from '../components/PeerFollowButton';
import { getFriendshipBetween, type Friendship } from '../services/friends';

/** 搜尋框的字數上限。 */
const SEARCH_MAX_LENGTH = 128;

type RowProps = {
  profile: SchoolDirectoryProfile;
  friendship: Friendship | null | undefined;
  myUid: string;
  loadingRel: boolean;
  navigation: unknown;
  onFriendshipChange: (uid: string, f: Friendship | null) => void;
};

function FriendshipRow(props: RowProps) {
  const styles = useThemeStyleSheet(createStyles);
  const {
    profile,
    friendship,
    myUid,
    loadingRel,
    navigation: navigationProp,
    onFriendshipChange,
  } = props;

  // 帳號 ID 不顯示在列表上：學校帳號的 ID 帶有學號。
  const label = profile.displayName?.trim() || '未設定名稱的成員';
  const sub = [profile.roleLabel, profile.department].filter(Boolean).join(' · ');

  return (
    <View style={styles.card}>
      <View style={{ flex: 1 }}>
        <Text style={styles.cardTitle}>{label}</Text>
        {!!sub && <Text style={styles.cardSub}>{sub}</Text>}
      </View>
      <PeerFollowButton myUid={myUid} peerUid={profile.uid} compact />
      <RelationshipButtons
        profileUid={profile.uid}
        myUid={myUid}
        friendship={friendship}
        loadingRel={loadingRel}
        navigation={navigationProp}
        onFriendshipChange={onFriendshipChange}
        style={{ marginTop: 12, alignSelf: 'stretch' }}
      />
    </View>
  );
}

export function FriendSearchScreen(props: any) {
  const styles = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const myUid = auth.user?.uid ?? '';
  // 從學伴卡片帶過來的名字只給帶入當下的帳號與學校用；之後換了帳號或學校就不再帶入，
  // 免得拿這所學校名冊上的名字去查另一所學校的成員。每次重新帶入都重新記一次。
  const params = props?.route?.params;
  const scope = JSON.stringify([myUid, school?.id ?? '']);
  const prefill = useRef<{ params: unknown; scope: string; serial: number } | null>(null);
  if (myUid && school?.id && prefill.current?.params !== params) {
    prefill.current = { params, scope, serial: (prefill.current?.serial ?? 0) + 1 };
  }
  const initialQuery = prefill.current?.scope === scope ? params?.initialQuery : undefined;
  if (auth.loading) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.accent} />
          <Text style={styles.help}>正在確認登入狀態…</Text>
        </View>
      </Screen>
    );
  }
  if (!myUid) {
    return (
      <Screen>
        <View style={styles.center}>
          <Text style={styles.help}>登入後，就能尋找同校成員並傳送好友邀請。</Text>
        </View>
      </Screen>
    );
  }
  return (
    <FriendSearchContent
      key={JSON.stringify([myUid, school?.id])}
      myUid={myUid}
      schoolId={school?.id ?? ''}
      navigation={props?.navigation}
      presetUid={props?.route?.params?.presetUid}
      initialQuery={initialQuery}
      initialQuerySerial={prefill.current?.serial ?? 0}
    />
  );
}

function FriendSearchContent({
  myUid,
  schoolId,
  navigation: nav,
  presetUid,
  initialQuery,
  initialQuerySerial,
}: {
  myUid: string;
  schoolId: string;
  navigation: any;
  presetUid?: string;
  /** 開啟時先帶入的名字（例如學伴卡片上的名冊姓名）。 */
  initialQuery?: unknown;
  /** 每帶入一次就加一；同一個名字再帶入一次時，搜尋框也會重新填上。 */
  initialQuerySerial: number;
}) {
  const styles = useThemeStyleSheet(createStyles);

  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    query: string;
    rows: SchoolDirectoryProfile[];
    error: string;
    denied?: boolean;
  }>({
    query: '',
    rows: [],
    error: '',
  });
  const input = useRef<TextInput>(null);
  const [rels, setRels] = useState<Record<string, Friendship | null>>({});
  const mounted = useRef(true);
  const requestVersion = useRef(0);
  const searchQuery = text.trim();
  const currentQuery = useRef(searchQuery);
  currentQuery.current = searchQuery;
  const results = result.query === searchQuery ? result.rows : [];
  const error = result.query === searchQuery ? result.error : '';
  const denied = result.query === searchQuery && !!result.denied;
  const searching = searchQuery !== debounced || loading;
  const prefilledName =
    typeof initialQuery === 'string' ? initialQuery.trim().slice(0, SEARCH_MAX_LENGTH) : '';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestVersion.current += 1;
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 380);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (presetUid && typeof presetUid === 'string' && presetUid.trim().length >= 18) {
      setText(presetUid.trim());
    }
  }, [presetUid]);

  useEffect(() => {
    if (prefilledName) setText(prefilledName);
  }, [prefilledName, initialQuerySerial]);

  useEffect(() => {
    nav?.setOptions?.({ title: '新增朋友' });
  }, [nav]);

  const fetchResults = useCallback(async () => {
    const version = ++requestVersion.current;
    const current = () =>
      mounted.current && requestVersion.current === version && currentQuery.current === debounced;
    if (!schoolId || !debounced || isFirebaseMockMode()) {
      setResult({ query: debounced, rows: [], error: '' });
      setLoading(false);
      return;
    }
    setLoading(true);
    setResult({ query: debounced, rows: [], error: '' });
    setRels({});
    try {
      const rows = await searchSchoolDirectoryByDisplayNamePrefix(schoolId, debounced, 24);
      if (current())
        setResult({ query: debounced, rows: rows.filter((r) => r.uid !== myUid), error: '' });
    } catch (cause) {
      if (!current()) return;
      const code = (cause as { code?: string })?.code ?? '';
      const permission = code.endsWith('permission-denied') || code.endsWith('unauthenticated');
      const message = permission
        ? '目前無法查詢這所學校的成員。請確認登入狀態與學校資格後再試。'
        : '暫時無法搜尋。請確認網路後再試，輸入的內容仍保留。';
      setResult({ query: debounced, rows: [], error: message, denied: permission });
    } finally {
      if (current()) setLoading(false);
    }
  }, [schoolId, debounced, myUid]);

  useEffect(() => {
    void fetchResults();
  }, [fetchResults]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!schoolId || result.query !== searchQuery || result.rows.length === 0) return;
      const map: Record<string, Friendship | null> = {};
      await Promise.all(
        result.rows.map(async (r) => {
          try {
            const f = await getFriendshipBetween(schoolId, myUid, r.uid);
            if (!cancelled) map[r.uid] = f;
          } catch {
            if (!cancelled) map[r.uid] = null;
          }
        }),
      );
      if (!cancelled) setRels(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [schoolId, myUid, result, searchQuery]);

  const onRelChange = (uid: string, f: Friendship | null) => {
    if (!mounted.current || currentQuery.current !== result.query) return;
    setRels((prev) => ({ ...prev, [uid]: f }));
  };

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <View style={styles.searchWrap}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={theme.colors.muted} />
            <TextInput
              ref={input}
              value={text}
              onChangeText={setText}
              accessibilityLabel="搜尋同校成員"
              accessibilityHint="只會顯示同校且允許被搜尋的成員"
              placeholder="輸入名字開頭，或貼上對方帳號 ID"
              maxLength={SEARCH_MAX_LENGTH}
              placeholderTextColor={theme.colors.muted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {text.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除搜尋"
                hitSlop={8}
                onPress={() => setText('')}
              >
                <Ionicons name="close-circle" size={18} color={theme.colors.muted} />
              </Pressable>
            )}
          </View>
        </View>

        {isFirebaseMockMode() ? (
          <View style={styles.center}>
            <Text style={styles.help}>示範模式未連接學校通訊錄。</Text>
          </View>
        ) : !schoolId ? (
          <View style={styles.panel}>
            <StatePanel
              kind="unavailable"
              title="先選擇學校"
              message="請選擇學校後查詢同校成員。"
              primaryAction={{ label: '返回校園', onPress: () => nav?.goBack?.() }}
              testID="friend-search-school-required"
            />
          </View>
        ) : searching ? (
          <View style={styles.panel}>
            <StatePanel kind="loading" title="正在搜尋同校成員" testID="friend-search-loading" />
          </View>
        ) : error ? (
          <View style={styles.panel}>
            <StatePanel
              kind={denied ? 'unavailable' : 'error'}
              title={denied ? '確認同校查詢資格' : '暫時無法搜尋成員'}
              message={error}
              primaryAction={{ label: '重新搜尋', onPress: () => void fetchResults() }}
              secondaryAction={denied ? { label: '返回朋友', onPress: () => nav?.goBack?.() } : undefined}
              testID={denied ? 'friend-search-denied' : 'friend-search-error'}
            />
          </View>
        ) : (
          <FlatList
            data={results}
            keyExtractor={(item) => item.uid}
            contentContainerStyle={{ paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24, gap: 10 }}
            ListHeaderComponent={
              // 帶入的名字只是搜尋條件：名字開頭相同的人都會列出來，不代表就是那位同學。
              prefilledName && searchQuery === prefilledName && results.length > 0 ? (
                <Text style={styles.resultNote}>
                  以下是名字開頭相同的同校成員。名稱是成員自己設定的，不一定是你要找的那位同學，請確認後再聯絡。
                </Text>
              ) : null
            }
            ListEmptyComponent={
              !searchQuery ? (
                <View style={{ paddingVertical: 40 }}>
                  <Text style={styles.help}>輸入名字開頭或帳號 ID，尋找想加的朋友。</Text>
                </View>
              ) : (
                <View style={styles.panel}>
                  <StatePanel
                    kind="empty"
                    title="找不到符合的同校成員"
                    message={
                      prefilledName && searchQuery === prefilledName
                        ? `找不到名字開頭是「${prefilledName}」的同校成員。對方可能還沒有使用這個 App，或在 App 裡用了不同的名稱。`
                        : '找不到符合的成員。請確認名字或帳號 ID，對方也可能尚未開啟搜尋。'
                    }
                    primaryAction={{ label: '修改搜尋', onPress: () => input.current?.focus() }}
                    testID="friend-search-no-results"
                  />
                </View>
              )
            }
            ListFooterComponent={
              <View style={{ marginHorizontal: 16, marginTop: 16 }}>
                <EntryGroup>
                  <EntryRow
                    name="追蹤與粉絲"
                    icon="pulse-outline"
                    onPress={() => nav?.navigate?.('FollowingLists')}
                  />
                </EntryGroup>
              </View>
            }
            renderItem={({ item }) => (
              <FriendshipRow
                profile={item}
                friendship={rels[item.uid]}
                myUid={myUid}
                loadingRel={!(item.uid in rels)}
                navigation={nav}
                onFriendshipChange={onRelChange}
              />
            )}
          />
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    searchWrap: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: theme.colors.surface2,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    input: { flex: 1, color: theme.colors.text, fontSize: 15 },
    hint: { color: theme.colors.muted, fontSize: 12, marginTop: 8 },
    resultNote: { color: theme.colors.muted, fontSize: 12, lineHeight: 18, marginHorizontal: 16 },
    card: {
      marginHorizontal: 16,
      padding: 14,
      borderRadius: theme.radius.md,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    cardTitle: { fontSize: 16, fontWeight: '700', color: theme.colors.text },
    cardSub: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 4 },
    help: { color: theme.colors.muted, textAlign: 'center', fontSize: 14 },
    panel: { paddingHorizontal: 16, paddingTop: 8 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
    retry: { marginTop: 16, paddingHorizontal: 20, paddingVertical: 12 },
  });

export default FriendSearchScreen;
