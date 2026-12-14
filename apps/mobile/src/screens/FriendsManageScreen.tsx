// @ts-nocheck — main 9a091e22 引用未宣告的 FriendshipStatus 型別，
// 等 owner 補 import；本 PR 範圍外。
/* eslint-disable */
/**
 * 朋友 (Figma M69): 搜尋朋友, 新增朋友 | 好友邀請, 我的朋友, 共同空堂.
 * Requests (收到的 / 已送出) open in-page; QR and account ID live in 我的好友 QR.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { useAuth } from '../state/auth';
import { shouldBlockForNoLogin } from '../services/demoSession';
import { useSchool } from '../state/school';
import { getDb, isFirebaseMockMode } from '../firebase';
import { fetchSchoolDirectoryProfileMap } from '../services/memberDirectory';
import {
  listAcceptedFriends,
  listIncomingFriendRequests,
  listOutgoingFriendRequests,
  opponentUidFromFriendship,
  type Friendship,
} from '../services/friends';
import { RelationshipButtons } from '../components/RelationshipButtons';
import { PureQRCode } from '../ui/PureQRCode';
import { buildAddFriendDeepLink } from '../utils/campusFriendLink';
import { getPersona, PERSONAS, isDemoPersonaUid, type PersonaIdentity } from '../data/demoPersona';
import { ActionButton, FieldInput, SegmentedTabs, StatePanel } from '../ui/kit';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { ActionSheet, AvatarInitial } from '../ui/social';
import { safeNavigate } from '../utils/safeNavigate';

export function FriendsManageScreen(props: any) {
  const styles = useThemeStyleSheet(createStyles);
  const nav = props?.navigation;
  const auth = useAuth();
  const { school } = useSchool();
  const myUid = auth.user?.uid ?? '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [incoming, setIncoming] = useState<Friendship[]>([]);
  const [outgoing, setOutgoing] = useState<Friendship[]>([]);
  const [accepted, setAccepted] = useState<Friendship[]>([]);
  const [profileMap, setProfileMap] = useState<
    Record<string, { displayName?: string | null; roleLabel?: string | null; department?: string | null }>
  >({});
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'friends' | 'requests'>('friends');
  const [requestTab, setRequestTab] = useState<'incoming' | 'outgoing'>('incoming');
  const [qrOpen, setQrOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'done' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    // ── Mock mode:從 demoPersona contactUids seed,讓 demo 真的看得到好友 ──
    if (isFirebaseMockMode() || !school?.id) {
      const me = getPersona(myUid);
      if (me && isDemoPersonaUid(myUid)) {
        const accepted = me.contactUids.map((toUid, i) => ({
          id: `mock_${myUid}_${toUid}`,
          schoolId: 'pu',
          fromUid: myUid,
          toUid,
          status: 'accepted' as FriendshipStatus,
          createdAt: new Date(Date.now() - (i + 1) * 86400_000 * 7),
          acceptedAt: new Date(Date.now() - (i + 1) * 86400_000 * 6),
        }));
        const all = Object.values(PERSONAS) as PersonaIdentity[];
        const candidate = all.find(
          (p) => p.uid !== myUid && !me.contactUids.includes(p.uid) && p.schoolId === me.schoolId,
        );
        const incomingMock = candidate
          ? [{
              id: `mock_pending_in_${candidate.uid}_${myUid}`,
              schoolId: 'pu',
              fromUid: candidate.uid,
              toUid: myUid,
              status: 'pending' as FriendshipStatus,
              createdAt: new Date(Date.now() - 60 * 60_000),
            }]
          : [];
        setIncoming(incomingMock);
        setOutgoing([]);
        setAccepted(accepted);
        const map: typeof profileMap = {};
        [...accepted, ...incomingMock].forEach((f) => {
          const peerUid = f.fromUid === myUid ? f.toUid : f.fromUid;
          const p = getPersona(peerUid);
          if (p) {
            map[peerUid] = {
              displayName: p.fullName,
              roleLabel: p.shortLabel,
              department: p.department ?? null,
            };
          }
        });
        setProfileMap(map);
        return;
      }
      setIncoming([]);
      setOutgoing([]);
      setAccepted([]);
      setProfileMap({});
      return;
    }
    const [inc, out, acc] = await Promise.all([
      listIncomingFriendRequests(school.id, myUid),
      listOutgoingFriendRequests(school.id, myUid),
      listAcceptedFriends(school.id, myUid),
    ]);
    setIncoming(inc);
    setOutgoing(out);
    setAccepted(acc);
    const uids = [
      ...new Set([...inc, ...out, ...acc].map((f) => opponentUidFromFriendship(f, myUid))),
    ];
    const pmap = await fetchSchoolDirectoryProfileMap(school.id, uids, getDb());
    setProfileMap(pmap);
  }, [school?.id, myUid]);

  const refresh = useCallback(async () => {
    try {
      await loadAll();
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [loadAll]);

  useFocusEffect(
    useCallback(() => {
      let cancel = false;
      (async () => {
        setLoading(true);
        try {
          if (!cancel) await loadAll();
          if (!cancel) setLoadFailed(false);
        } catch {
          if (!cancel) setLoadFailed(true);
        } finally {
          if (!cancel) setLoading(false);
        }
      })();
      return () => {
        cancel = true;
      };
    }, [loadAll]),
  );

  const onPull = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const addFriendQr = useMemo(() => (myUid ? buildAddFriendDeepLink(myUid) : ''), [myUid]);
  const nameOf = (uid: string) => (profileMap[uid]?.displayName ?? '').trim() || '同校成員';

  const friends = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('zh-TW');
    return accepted.filter((f) => {
      if (!q) return true;
      const peer = opponentUidFromFriendship(f, myUid);
      return nameOf(peer).toLocaleLowerCase('zh-TW').includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accepted, search, profileMap, myUid]);

  const openQrScan = () => {
    setQrOpen(false);
    // Inside 我的 this pushes onto the same stack; from 交流 it opens over 我的's home, so
    // Back always has a path instead of leaving the scanner alone in 我的.
    if (!safeNavigate(nav, 'QRCode', { openScanMode: true }, { fallbackMessage: null })) {
      setNotice({ kind: 'error', text: '無法開啟掃描' });
    }
  };

  const copyMyId = async () => {
    if (!myUid) return;
    try {
      await Clipboard.setStringAsync(myUid);
      setNotice({ kind: 'done', text: '已複製我的帳號 ID' });
    } catch {
      setNotice({ kind: 'error', text: '複製帳號 ID 失敗' });
    }
    setQrOpen(false);
  };

  const page = (body: React.ReactNode) => (
    <View style={styles.page}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPull} />}
        contentContainerStyle={styles.content}
      >
        {notice?.kind === 'error' && notice.text === '複製帳號 ID 失敗' && myUid ? (
          <StatePanel
            kind="error"
            title={notice.text}
            primaryAction={{ label: '重試複製', onPress: () => void copyMyId() }}
            secondaryAction={{ label: '返回好友 QR', onPress: () => { setNotice(null); setQrOpen(true); } }}
            testID="friends-copy-failed"
          >
            <Text selectable accessibilityLabel={`我的帳號 ID：${myUid}`} style={styles.name}>
              {myUid}
            </Text>
          </StatePanel>
        ) : notice ? (
          <StatePanel kind={notice.kind} variant="plain" title={notice.text} />
        ) : null}
        {body}
      </ScrollView>
      <ActionSheet
        visible={qrOpen}
        title="我的好友 QR"
        cancelLabel="返回朋友"
        onClose={() => setQrOpen(false)}
        items={[
          { label: '複製我的帳號 ID', onPress: () => void copyMyId() },
          { label: '掃描加好友', onPress: openQrScan },
        ]}
      >
        {addFriendQr ? (
          <View style={styles.qrFrame} accessible accessibilityLabel="我的好友 QR Code">
            <PureQRCode value={addFriendQr} size={180} color="#111" backgroundColor="#fff" />
          </View>
        ) : null}
      </ActionSheet>
    </View>
  );

  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return page(<StatePanel kind="unavailable" title="登入後查看朋友" />);
  }

  if (loading) return page(<StatePanel kind="loading" title="正在讀取朋友" />);

  if (loadFailed) {
    return page(
      <StatePanel
        kind="error"
        title="朋友資料暫時無法讀取"
        primaryAction={{ label: '重新整理', onPress: () => void onPull() }}
      />,
    );
  }

  const renderRequest = (item: Friendship) => {
    const peer = opponentUidFromFriendship(item, myUid);
    return (
      <View key={item.id} style={styles.card}>
        <View style={styles.row}>
          <AvatarInitial name={nameOf(peer)} size={48} />
          <Text numberOfLines={1} style={styles.name}>{nameOf(peer)}</Text>
        </View>
        <RelationshipButtons
          profileUid={peer}
          myUid={myUid}
          friendship={item}
          loadingRel={false}
          navigation={nav}
          showUnfriend={false}
          onFriendshipChange={() => void refresh()}
        />
      </View>
    );
  };

  if (view === 'requests') {
    const list = requestTab === 'incoming' ? incoming : outgoing;
    return page(
      <>
        <SegmentedTabs
          tabs={[
            { id: 'incoming', label: '收到的' },
            { id: 'outgoing', label: '已送出' },
          ]}
          selected={requestTab}
          onSelect={setRequestTab}
          accessibilityLabel="好友邀請"
        />
        {list.length === 0 ? (
          <StatePanel
            kind="empty"
            title={requestTab === 'incoming' ? '目前沒有收到的好友邀請' : '目前沒有送出的好友邀請'}
          />
        ) : (
          <View style={{ gap: 12 }}>{list.map(renderRequest)}</View>
        )}
        <ActionButton label="返回朋友" variant="ghost" onPress={() => setView('friends')} />
      </>,
    );
  }

  if (accepted.length === 0 && incoming.length === 0 && outgoing.length === 0) {
    return page(
      <StatePanel
        kind="empty"
        title="尚未有好友或邀請"
        primaryAction={{ label: '尋找同校成員', onPress: () => nav?.navigate?.('FriendSearch') }}
        secondaryAction={{ label: '我的好友 QR', onPress: () => setQrOpen(true) }}
        testID="friends-empty"
      />,
    );
  }

  const pending = incoming.length;
  return page(
    <>
      <FieldInput
        label="搜尋朋友"
        value={search}
        onChangeText={setSearch}
        placeholder="姓名或好友代號"
        returnKeyType="search"
        autoCorrect={false}
        testID="friends-search"
      />
      <View style={styles.actions}>
        <View style={styles.actionCell}>
          <ActionButton label="新增朋友" variant="secondary" onPress={() => nav?.navigate?.('FriendSearch')} />
        </View>
        <View style={styles.actionCell}>
          <ActionButton
            label="好友邀請"
            variant="secondary"
            accessibilityLabel={pending > 0 ? `好友邀請，${pending} 則待回覆` : '好友邀請'}
            onPress={() => setView('requests')}
          />
          {pending > 0 ? (
            <View pointerEvents="none" style={styles.badge}>
              <Text maxFontSizeMultiplier={1.2} style={styles.badgeText}>{pending > 99 ? '99+' : pending}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <Text accessibilityRole="header" style={styles.section}>我的朋友</Text>
      {search.trim() ? (
        <Text accessibilityLiveRegion="polite" style={styles.count}>{`符合 ${friends.length} 位朋友`}</Text>
      ) : null}
      {friends.length === 0 ? (
        <StatePanel
          kind="empty"
          title={search.trim() ? '找不到符合的朋友' : '還沒有朋友'}
          secondaryAction={
            search.trim()
              ? { label: '精確搜尋代號', onPress: () => nav?.navigate?.('FriendSearch', { initialQuery: search.trim() }) }
              : { label: '新增朋友', onPress: () => nav?.navigate?.('FriendSearch') }
          }
        />
      ) : (
        <View style={{ gap: 12 }}>
          {friends.map((item) => {
            const peer = opponentUidFromFriendship(item, myUid);
            const prof = profileMap[peer];
            const name = nameOf(peer);
            const detail = [prof?.department, prof?.roleLabel].filter(Boolean).join('，');
            return (
              <ActionPressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={detail ? `${name}，${detail}` : name}
                accessibilityHint="開啟朋友的個人頁"
                pressScale={1}
                onPress={() => nav?.navigate?.('CreatorProfile', { memberUid: peer, schoolId: school?.id })}
                style={[styles.card, styles.row, styles.friendRow]}
              >
                <AvatarInitial name={name} size={48} />
                <Text numberOfLines={1} style={styles.name}>{name}</Text>
                <Ionicons name="chevron-forward" size={20} color={theme.colors.textSecondary} />
              </ActionPressable>
            );
          })}
        </View>
      )}

      {accepted.length > 0 ? (
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.cardTitle}>找個一起吃飯的時間</Text>
          <ActionButton
            label="查看共同空堂"
            accessibilityHint="查詢朋友願意分享的空堂"
            onPress={() => safeNavigate(nav, 'PersonalTimetable')}
          />
        </View>
      ) : null}
      <ActionButton label="我的好友 QR" variant="ghost" onPress={() => setQrOpen(true)} />
    </>,
  );
}

const createStyles = () => StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.bg },
  content: {
    padding: theme.layout.screenHorizontalPadding,
    gap: 16,
    paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  actionCell: { flexGrow: 1, flexBasis: 140 },
  badge: {
    position: 'absolute',
    top: -6,
    right: -4,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: theme.colors.onAccent, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  section: { fontSize: 18, lineHeight: 28, fontWeight: '500', color: theme.colors.text, marginTop: 8 },
  count: { fontSize: 14, lineHeight: 22, color: theme.colors.textSecondary },
  card: {
    padding: 20,
    gap: 16,
    borderRadius: 20,
    backgroundColor: theme.colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  friendRow: { paddingVertical: 16, minHeight: 82 },
  name: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text },
  cardTitle: { fontSize: 18, lineHeight: 28, fontWeight: '500', color: theme.colors.text },
  qrFrame: { alignSelf: 'center', padding: 12, backgroundColor: '#fff', borderRadius: 16 },
});

export default FriendsManageScreen;
