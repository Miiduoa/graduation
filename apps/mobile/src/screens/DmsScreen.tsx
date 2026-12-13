/* eslint-disable */
/**
 * DmsScreen — 訊息 (Figma M41) conversation list
 * ═══════════════════════════════════════════════
 * Live school-scoped DM list, search, 全部 | 未讀, 建立對話.
 */
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { FlatList, Text, View, RefreshControl, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldInput,
  SegmentedTabs,
  StatePanel,
} from '../ui/kit';
import { ConversationCard } from '../ui/social';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useAuth } from '../state/auth';
import { shouldBlockForNoLogin } from '../services/demoSession';
import { useSchool } from '../state/school';
import { getDb, isFirebaseMockMode } from '../firebase';
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { fetchSchoolDirectoryProfiles } from '../services/memberDirectory';
import {
  conversationListPreview,
  filterInbox,
  schoolConversations,
  unreadConversation,
} from './messagingInboxModel';
import {
  getPersonaConversationSummaries,
  isDemoPersonaUid,
  getPersona,
} from '../data/demoPersona';

// ═══════ Types ═══════

type Conversation = {
  id: string;
  type: 'dm' | 'group_chat';
  schoolId?: string;
  memberIds: string[];
  lastMessageText?: string;
  lastMessageAt?: any;
  lastMessageSenderId?: string;
  lastMessage?: { senderId?: string; content?: string };
  lastReadBy?: Record<string, any>;
  onlineUsers?: Record<string, any>;
  typingUsers?: Record<string, any>;
  unreadCount?: number;
};

type ConvoRow = Conversation & {
  peerName: string;
  peerOnline: boolean;
  peerTyping: boolean;
  timeLabel: string;
};

// ═══════ Helpers ═══════

function formatLastTime(ts: any): string {
  if (!ts) return '';
  const d = ts?.toDate ? ts.toDate() : new Date(ts.seconds ? ts.seconds * 1000 : ts);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return '剛剛';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分鐘前`;
  if (d.toDateString() === now.toDateString()) {
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return '昨天';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// ═══════ Main Component ═══════

export function DmsScreen(props: any) {
  const s = useThemeStyleSheet(createStyles);
  const nav = props?.navigation;
  const auth = useAuth();
  const { school } = useSchool();
  const db = getDb();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [peerNames, setPeerNames] = useState<Record<string, string>>({});
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [loadedScope, setLoadedScope] = useState('');
  const [previewTick, setPreviewTick] = useState(0);

  const myUid = auth.user?.uid;

  useFocusEffect(
    useCallback(() => {
      setPreviewTick((value) => value + 1);
    }, []),
  );
  const scope = `${myUid ?? ''}:${school.id ?? ''}`;
  const demo = isFirebaseMockMode() || isDemoPersonaUid(myUid);
  const isUnread = (row: Conversation) =>
    demo ? (row.unreadCount ?? 0) > 0 : unreadConversation(row, myUid);

  // ── Demo persona 模式：嚴格按身分隔離載入對話 ──
  useEffect(() => {
    if (!(isFirebaseMockMode() || isDemoPersonaUid(myUid)) || !myUid) return;
    const summaries = getPersonaConversationSummaries(myUid);
    const rows: Conversation[] = summaries.map((s) => ({
      id: s.id,
      type: 'dm',
      schoolId: school.id,
      memberIds: [myUid, s.peerUid],
      lastMessageText: s.lastMessage,
      lastMessageAt: { seconds: Math.floor(new Date(s.lastMessageAt).getTime() / 1000) },
      unreadCount: s.unread ? 1 : 0,
    }));
    setConversations(rows);
    const names: Record<string, string> = {};
    summaries.forEach((s) => {
      const p = getPersona(s.peerUid);
      if (p) names[s.peerUid] = `${p.fullName}（${p.shortLabel}）`;
    });
    setPeerNames(names);
    setLoadedScope(scope);
    setLoadError('');
    setLoading(false);
    setRefreshing(false);
  }, [myUid, school.id, scope]);

  // Restrict a live inbox to the signed-in user's current school.
  useEffect(() => {
    if (!myUid || demo) {
      if (!demo) {
        setConversations([]);
        setLoadedScope(scope);
        setLoading(false);
      }
      return;
    }
    if (!school.id) {
      setConversations([]);
      setLoadedScope(scope);
      setLoadError('尚未確認所屬學校，無法載入私人對話。');
      setLoading(false);
      setRefreshing(false);
      return;
    }
    let active = true;
    setConversations([]);
    setPeerNames({});
    setLoadedScope('');
    setLoadError('');
    setLoading(true);
    const qy = query(
      collection(db, 'conversations'),
      where('type', '==', 'dm'),
      where('memberIds', 'array-contains', myUid),
      where('schoolId', '==', school.id),
    );
    const unsub = onSnapshot(
      qy,
      (snapshot) => {
        if (!active) return;
        const entries = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...(doc.data() as Omit<Conversation, 'id'>),
        }));
        const scoped = schoolConversations(entries, myUid, school.id);
        setConversations(scoped);
        setLoadedScope(scope);
        setLoadError('');
        setLoading(false);
        setRefreshing(false);

        const peerIds = [
          ...new Set(scoped.flatMap((row) => row.memberIds.filter((id) => id !== myUid))),
        ];
        if (peerIds.length) {
          fetchSchoolDirectoryProfiles(school.id, peerIds, db)
            .then((profiles) => {
              if (!active) return;
              const names: Record<string, string> = {};
              profiles.forEach((profile) => {
                if (profile?.uid) names[profile.uid] = profile.displayName ?? profile.uid.slice(0, 8);
              });
              setPeerNames(names);
            })
            .catch(() => {
              // Directory access is optional; an inaccessible name never blocks messages.
            });
        }
      },
      (error) => {
        if (!active) return;
        setConversations([]);
        setLoadedScope(scope);
        setLoadError(
          error?.code === 'permission-denied'
            ? '目前帳號沒有讀取本校對話的權限，請重新確認登入狀態。'
            : '無法取得最新對話，請檢查網路後重試。',
        );
        setLoading(false);
        setRefreshing(false);
      },
    );
    return () => {
      active = false;
      unsub();
    };
  }, [db, myUid, school.id, scope, refreshKey, demo]);

  // ── 建構列表行 ──
  const rows: ConvoRow[] = useMemo(() => {
    return (loadedScope === scope ? conversations : [])
      .map((c) => {
        const peerId = c.memberIds.find((id) => id !== myUid) ?? '';
        const name = peerNames[peerId] ?? peerId.slice(0, 8);

        // 在線狀態
        let online = false;
        if (c.onlineUsers && peerId && c.onlineUsers[peerId]) {
          const ts = c.onlineUsers[peerId];
          const tsMs = ts?.toMillis?.() ?? (typeof ts?.seconds === 'number' ? ts.seconds * 1000 : 0);
          online = tsMs > 0 && Date.now() - tsMs < 60000;
        }

        // 打字狀態
        let typing = false;
        if (c.typingUsers && peerId && c.typingUsers[peerId]) {
          const ts = c.typingUsers[peerId];
          const tsMs = ts?.toMillis?.() ?? (typeof ts?.seconds === 'number' ? ts.seconds * 1000 : 0);
          typing = tsMs > 0 && Date.now() - tsMs < 5000;
        }

        return {
          ...c,
          peerName: name,
          peerOnline: online,
          peerTyping: typing,
          timeLabel: formatLastTime(c.lastMessageAt),
        };
      })
      .sort((a, b) => {
        const atA = (a.lastMessageAt?.seconds ?? 0) as number;
        const atB = (b.lastMessageAt?.seconds ?? 0) as number;
        return atB - atA;
      });
  }, [conversations, peerNames, myUid, loadedScope, scope, previewTick]);

  const unreadCount = rows.filter(isUnread).length;
  const filteredRows = useMemo(
    () => filterInbox(rows, myUid, searchQuery, onlyUnread, demo ? (row) => (row.unreadCount ?? 0) > 0 : undefined),
    [rows, myUid, searchQuery, onlyUnread, demo, previewTick],
  );

  // ── 未登入 ──
  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return (
      <View style={s.page}>
        <View style={s.pad}>
          <StatePanel
            kind="unavailable"
            title="登入學校以使用校園訊息"
            primaryAction={{ label: '連結學校帳號', onPress: () => nav?.navigate?.('我的') }}
          />
        </View>
      </View>
    );
  }

  const renderItem = ({ item }: { item: ConvoRow }) => {
    const peerId = item.memberIds.find((id) => id !== myUid) ?? '';
    const unread = isUnread(item);
    const preview = item.peerTyping ? '正在輸入⋯' : conversationListPreview(item, myUid);
    return (
      <ConversationCard
        name={item.peerName}
        time={item.timeLabel}
        preview={preview}
        unread={unread}
        accessibilityLabel={`${item.peerName}${unread ? '，未讀訊息' : ''}${item.peerOnline ? '，在線' : ''}，${preview}`}
        onPress={() => nav?.navigate?.('Chat', { peerId, conversationId: item.id })}
      />
    );
  };

  const newConversation = () => nav?.navigate?.('DmNew');
  const header = (
    <View style={s.header}>
      <FieldInput
        label="搜尋對話"
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="搜尋姓名或訊息"
        returnKeyType="search"
        autoCorrect={false}
        testID="dms-search"
      />
      <SegmentedTabs
        tabs={[
          { id: 'all', label: '全部' },
          { id: 'unread', label: '未讀' },
        ]}
        selected={onlyUnread ? 'unread' : 'all'}
        onSelect={(id) => setOnlyUnread(id === 'unread')}
        accessibilityLabel="對話篩選"
      />
      {searchQuery.trim() ? (
        <Text accessibilityLiveRegion="polite" style={s.count}>{`符合 ${filteredRows.length} 則對話`}</Text>
      ) : null}
    </View>
  );
  // 群組 is the only way into Groups from 訊息, so it stays reachable even with no conversations.
  const footer = (
    <View style={s.footer}>
      {filteredRows.length > 0 ? (
        <ActionButton label="建立對話" onPress={newConversation} testID="dms-new" />
      ) : null}
      <EntryGroup>
        <EntryRow name="群組" icon="chatbubbles-outline" onPress={() => nav?.navigate?.('Groups')} />
      </EntryGroup>
    </View>
  );

  const failed = !!loadError && loadedScope === scope;
  const busy = !failed && (loading || loadedScope !== scope);

  return (
    <View style={s.page}>
      {failed ? (
        <View style={s.pad}>
          {header}
          <StatePanel
            kind="error"
            title="對話清單讀取失敗"
            message={loadError}
            secondaryAction={{ label: '重新讀取', onPress: () => setRefreshKey((value) => value + 1) }}
          />
        </View>
      ) : busy ? (
        <View style={s.pad}>
          {header}
          <StatePanel kind="loading" title="正在讀取對話" />
        </View>
      ) : (
        <FlatList
          data={filteredRows}
          keyExtractor={(c) => c.id}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          contentContainerStyle={s.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                setRefreshKey((value) => value + 1);
              }}
              tintColor={theme.colors.accent}
            />
          }
          ListEmptyComponent={
            searchQuery.trim() ? (
              <StatePanel
                kind="empty"
                title="找不到符合的對話"
                secondaryAction={{ label: '清除搜尋', onPress: () => setSearchQuery('') }}
              />
            ) : onlyUnread ? (
              <StatePanel
                kind="empty"
                title="目前沒有未讀訊息"
                secondaryAction={{ label: '查看全部對話', onPress: () => setOnlyUnread(false) }}
              />
            ) : (
              <StatePanel
                kind="empty"
                title="尚未開始對話"
                primaryAction={{ label: '建立對話', onPress: newConversation }}
              />
            )
          }
        />
      )}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.bg },
  pad: { padding: theme.layout.screenHorizontalPadding, gap: 16 },
  header: { gap: 16, paddingBottom: 16 },
  footer: { gap: 16, paddingTop: 16 },
  count: { fontSize: 14, lineHeight: 22, color: theme.colors.textSecondary },
  list: {
    padding: theme.layout.screenHorizontalPadding,
    paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
  },
});
