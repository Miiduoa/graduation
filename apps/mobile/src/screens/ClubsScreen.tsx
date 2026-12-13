/**
 * 社團 (Figma M44) — 已加入 | 探索.
 * 已加入 reads the member's own active club memberships (users/{uid}/groups);
 * 探索 reuses the authorized club portal directory. No sample clubs.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { getDb, isFirebaseMockMode } from '../firebase';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useAsyncList } from '../hooks/useAsyncList';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldInput,
  SegmentedTabs,
  StatePanel,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { ClubPortal } from './ClubPortal';

type JoinedClub = {
  groupId: string;
  schoolId: string;
  type: string;
  name: string;
  role?: string;
  status?: string;
};

type ClubTab = 'joined' | 'discover';

const OFFICER_ROLES = new Set(['owner', 'moderator', 'officer', 'admin']);

export function ClubsScreen(props: any) {
  const { school, selectionReady } = useSchool();
  const { user } = useAuth();
  return (
    <ClubsContent key={JSON.stringify([user?.uid, school.id, selectionReady !== false])} {...props} />
  );
}

function ClubsContent(props: any) {
  const s = useThemeStyleSheet(createStyles);
  const nav = props?.navigation;
  const { school, selectionReady } = useSchool();
  const auth = useAuth();
  const scopeReady = selectionReady !== false && !!school.id;
  const db = getDb();
  // The officer entry (roleWorkspaceFlow) asks for 已加入 explicitly; otherwise pick a default below.
  const [tab, setTab] = useState<ClubTab | null>(
    props?.route?.params?.initialSegment === 'mine' ? 'joined' : null,
  );
  const [search, setSearch] = useState('');
  const [joinedSearch, setJoinedSearch] = useState('');

  const {
    items: groups,
    loading,
    error,
    reload,
    refresh,
    refreshing,
    lastRefreshError,
  } = useAsyncList<JoinedClub>(async () => {
    if (!scopeReady || !auth.user || isFirebaseMockMode()) return [];
    const qy = query(
      collection(db, 'users', auth.user.uid, 'groups'),
      where('schoolId', '==', school.id),
      where('status', '==', 'active'),
    );
    const snap = await getDocs(qy);
    return snap.docs.map((d) => d.data() as JoinedClub);
  }, [db, auth.user?.uid, school.id, scopeReady]);

  const clubs = useMemo(() => groups.filter((g) => g.type === 'club'), [groups]);
  const visibleClubs = useMemo(() => {
    const needle = joinedSearch.trim().toLocaleLowerCase('zh-TW');
    return needle ? clubs.filter((club) => club.name.toLocaleLowerCase('zh-TW').includes(needle)) : clubs;
  }, [clubs, joinedSearch]);

  // Returning from a club re-reads memberships (join / leave happen on the detail page).
  useEffect(() => {
    if (!scopeReady || typeof nav?.addListener !== 'function') return;
    let left = false;
    const stopBlur = nav.addListener('blur', () => {
      left = true;
    });
    const stopFocus = nav.addListener('focus', () => {
      if (!left) return;
      left = false;
      void refresh();
    });
    return () => {
      stopBlur();
      stopFocus();
    };
  }, [nav, scopeReady, refresh]);

  // Default once: 已加入 when the member has a club, otherwise 探索. Later refreshes keep the choice.
  useEffect(() => {
    if (!loading && !error && tab === null && scopeReady) setTab(clubs.length > 0 ? 'joined' : 'discover');
  }, [loading, error, tab, scopeReady, clubs.length]);
  const activeTab: ClubTab = tab ?? (clubs.length > 0 ? 'joined' : 'discover');
  const openClub = (groupId: string) => {
    safeNavigate(nav, 'ClubDetail', { groupId });
  };

  const page = (body: React.ReactNode) => (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      {body}
    </ScrollView>
  );

  if (!scopeReady) {
    return page(<StatePanel kind="unavailable" title="請先確認瀏覽校園" />);
  }
  if (!auth.user) {
    return page(<StatePanel kind="unavailable" title="登入後查看學校社團" />);
  }
  if (loading) {
    return page(<StatePanel kind="loading" title="正在讀取社團" />);
  }
  if (error) {
    return page(
      <StatePanel
        kind="error"
        title="社團資料暫時無法讀取"
        primaryAction={{ label: '重新讀取社團資料', onPress: reload }}
      />,
    );
  }

  const single = clubs.length === 1 ? clubs[0] : null;

  return page(
    <>
      <SegmentedTabs
        tabs={[
          { id: 'joined', label: '已加入' },
          { id: 'discover', label: '探索' },
        ]}
        selected={activeTab}
        onSelect={(next) => setTab(next)}
        accessibilityLabel="社團分類"
        testID="clubs-tabs"
      />

      {lastRefreshError ? (
        <StatePanel
          kind="error"
          title="社團名單尚未更新"
          variant="plain"
          secondaryAction={{
            label: refreshing ? '讀取中…' : '重新讀取社團資料',
            onPress: () => void refresh(),
          }}
          testID="clubs-refresh-error"
        />
      ) : null}

      {activeTab === 'joined' ? (
        clubs.length === 0 ? (
          <StatePanel
            kind="empty"
            title="還沒有加入社團"
            primaryAction={{ label: '找社團', onPress: () => setTab('discover') }}
            testID="clubs-empty"
          />
        ) : (
          <View style={{ gap: 16 }}>
            {clubs.length > 1 ? (
              <FieldInput
                label="搜尋我的社團"
                value={joinedSearch}
                onChangeText={setJoinedSearch}
                placeholder="輸入社團名稱"
                returnKeyType="search"
                autoCorrect={false}
              />
            ) : null}
            {!visibleClubs.length ? (
              <StatePanel kind="empty" title="沒有符合條件的結果" variant="plain" />
            ) : null}
            {visibleClubs.map((club) => (
              <View key={club.groupId} style={s.card}>
                <View style={s.cardHead}>
                  <View style={s.icon}>
                    <Ionicons name="people-outline" size={22} color={theme.colors.accent} />
                  </View>
                  <Text accessibilityRole="header" style={s.cardTitle} numberOfLines={2}>
                    {club.name}
                  </Text>
                </View>
                <ActionButton
                  label="查看活動"
                  variant="secondary"
                  accessibilityLabel={`查看活動：${club.name}`}
                  onPress={() => {
                    openClub(club.groupId);
                  }}
                />
              </View>
            ))}
            {single ? (
              <EntryGroup>
                <EntryRow
                  name="社團討論"
                  icon="chatbubbles-outline"
                  onPress={() => safeNavigate(nav, 'GroupDetail', { groupId: single.groupId })}
                />
                <EntryRow
                  name="成員"
                  icon="person-outline"
                  onPress={() => safeNavigate(nav, 'GroupMembers', { groupId: single.groupId })}
                />
                {single.role && OFFICER_ROLES.has(single.role) ? (
                  <EntryRow
                    name="社團工作台"
                    icon="briefcase-outline"
                    onPress={() => openClub(single.groupId)}
                  />
                ) : null}
              </EntryGroup>
            ) : null}
          </View>
        )
      ) : (
        <View style={{ gap: 16 }}>
          <FieldInput
            label="搜尋社團"
            value={search}
            onChangeText={setSearch}
            placeholder="搜尋名稱或類別"
            returnKeyType="search"
            autoCorrect={false}
          />
          <ClubPortal
            key={`${auth.user.uid}:${school.id}`}
            uid={auth.user.uid}
            schoolId={school.id}
            searchQuery={search}
            onOpen={openClub}
          />
        </View>
      )}
    </>,
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      padding: theme.layout.screenHorizontalPadding,
      gap: 24,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
    },
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: 20,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      padding: 20,
      gap: 16,
    },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    icon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: theme.colors.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardTitle: { flex: 1, fontSize: 22, lineHeight: 30, fontWeight: '700', color: theme.colors.text },
  });
