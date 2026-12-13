/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { useAuth } from '../state/auth';
import { shouldBlockForNoLogin } from '../services/demoSession';
import { useSchool } from '../state/school';
import { getDb, isFirebaseMockMode } from '../firebase';
import { fetchSchoolDirectoryProfileMap } from '../services/memberDirectory';
import { followUser, listFollowingIds, listFollowersIds, unfollowUser } from '../services/follows';
import { getPersona, isDemoPersonaUid, PERSONAS, type PersonaIdentity } from '../data/demoPersona';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
} from '../ui/kit';

type ProfileMap = Record<string, { displayName?: string | null; roleLabel?: string | null }>;
type Tab = 'following' | 'followers';

// Demo following/followers from demoPersona contactUids (only for a demo persona account).
function getDemoFollowData(myUid: string) {
  const me = isDemoPersonaUid(myUid) ? getPersona(myUid) : null;
  if (!me) return { following: [] as string[], followers: [] as string[], profileMap: {} as ProfileMap };
  const following = me.contactUids ?? [];
  const all = Object.values(PERSONAS) as PersonaIdentity[];
  const followers = all.filter((p) => p.uid !== myUid && (p.contactUids ?? []).includes(myUid)).map((p) => p.uid);
  const profileMap: ProfileMap = {};
  for (const uid of [...following, ...followers]) {
    const p = getPersona(uid);
    if (p) profileMap[uid] = { displayName: p.fullName, roleLabel: p.shortLabel ?? null };
  }
  return { following, followers, profileMap };
}

/**
 * SV914 追蹤中 / SV915 粉絲 / SV916 管理追蹤關係 / SV917 已取消追蹤（伺服器完成後）/
 * SV918 名單是空的 / SV919 追蹤狀態尚未更新（寫入失敗，不當成已完成）。
 */
export function FollowingListsScreen(props: any) {
  const styles = useThemeStyleSheet(createStyles);
  const nav = props?.navigation;
  const auth = useAuth();
  const { school } = useSchool();
  const myUid = auth.user?.uid ?? '';
  const schoolId = school?.id ?? '';

  const [tab, setTab] = useState<Tab>(props?.route?.params?.tab === 'followers' ? 'followers' : 'following');
  const [following, setFollowing] = useState<string[]>([]);
  const [followers, setFollowers] = useState<string[]>([]);
  const [profileMap, setProfileMap] = useState<ProfileMap>({});
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  /** The member whose follow relationship is open (SV916/917/919). */
  const [selected, setSelected] = useState<string | null>(null);
  const [write, setWrite] = useState<
    { kind: 'idle' } | { kind: 'busy' } | { kind: 'unfollowed' } | { kind: 'failed'; action: 'unfollow' | 'follow' }
  >({ kind: 'idle' });
  const scope = useRef('');
  scope.current = JSON.stringify([myUid, schoolId]);

  const load = useCallback(async () => {
    const at = JSON.stringify([myUid, schoolId]);
    if (!schoolId || !myUid || isFirebaseMockMode()) {
      const demo = getDemoFollowData(myUid);
      setFollowing(demo.following);
      setFollowers(demo.followers);
      setProfileMap(demo.profileMap);
      setLoadFailed(false);
      return;
    }
    try {
      const [fIds, ferIds] = await Promise.all([
        listFollowingIds(schoolId, myUid, 200),
        listFollowersIds(schoolId, myUid, 200),
      ]);
      const uniq = [...new Set([...fIds, ...ferIds])];
      const map = await fetchSchoolDirectoryProfileMap(schoolId, uniq, getDb());
      if (scope.current !== at) return;
      setFollowing(fIds);
      setFollowers(ferIds);
      setProfileMap(map);
      setLoadFailed(false);
    } catch {
      if (scope.current === at) setLoadFailed(true);
    }
  }, [schoolId, myUid]);

  useFocusEffect(
    useCallback(() => {
      let c = false;
      (async () => {
        setLoading(true);
        try {
          if (!c) await load();
        } finally {
          if (!c) setLoading(false);
        }
      })();
      return () => {
        c = true;
      };
    }, [load]),
  );

  React.useEffect(() => {
    props?.navigation?.setOptions?.({ title: '追蹤與粉絲' });
  }, [props?.navigation]);

  const onPull = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  /** Demo persona lists cannot be written; the button says so instead of doing nothing. */
  const readOnly = !schoolId || isFirebaseMockMode();
  const nameOf = (uid: string) => profileMap[uid]?.displayName?.trim() || '同校成員';

  async function changeFollow(target: string, action: 'unfollow' | 'follow') {
    if (!schoolId || isFirebaseMockMode() || write.kind === 'busy') return;
    const at = scope.current;
    setWrite({ kind: 'busy' });
    try {
      if (action === 'unfollow') await unfollowUser(schoolId, myUid, target);
      else await followUser(schoolId, myUid, target);
      await load();
      if (scope.current !== at) return;
      setWrite(action === 'unfollow' ? { kind: 'unfollowed' } : { kind: 'idle' });
    } catch {
      if (scope.current === at) setWrite({ kind: 'failed', action });
    }
  }

  const page = (body: React.ReactNode) => (
    <View style={styles.page}>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPull} />}
        contentContainerStyle={styles.content}
      >
        {body}
      </ScrollView>
    </View>
  );

  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return page(<StatePanel kind="unavailable" title="登入後查看追蹤與粉絲" />);
  }
  if (loading) return page(<StatePanel kind="loading" title="正在讀取追蹤名單" />);
  if (loadFailed) {
    return page(
      <StatePanel
        kind="error"
        title="追蹤名單暫時無法讀取"
        primaryAction={{ label: '重新整理', onPress: () => void onPull() }}
        testID="follow-load-failed"
      />,
    );
  }

  if (selected) {
    const isFollowing = following.includes(selected);
    const statusLabel =
      write.kind === 'failed' ? '待確認' : isFollowing ? '已追蹤' : '未追蹤';
    const rows = [
      { label: '成員', value: nameOf(selected) },
      { label: '追蹤狀態', value: statusLabel },
    ];
    const back = () => {
      setSelected(null);
      setWrite({ kind: 'idle' });
    };
    if (write.kind === 'failed') {
      return page(
        <StatePanel
          kind="pending"
          title="追蹤狀態尚未更新"
          rows={rows}
          primaryAction={{
            label: '重新確認名單',
            onPress: () => {
              setWrite({ kind: 'idle' });
              void onPull();
            },
          }}
          testID="follow-write-failed"
        />,
      );
    }
    return page(
      <>
        <SummaryCard
          title={write.kind === 'unfollowed' ? '已取消追蹤' : '管理追蹤關係'}
          titleAccessory={
            write.kind === 'unfollowed' ? <StatusPill status="done" label="已取消追蹤" /> : undefined
          }
          rows={rows}
          testID="follow-manage"
        />
        {write.kind === 'unfollowed' ? (
          <>
            <ActionButton
              label="重新追蹤"
              variant="secondary"
              loading={false}
              onPress={() => void changeFollow(selected, 'follow')}
            />
            <ActionButton label="返回名單" onPress={back} />
          </>
        ) : (
          <>
            <ActionButton
              label={isFollowing ? '取消追蹤' : '追蹤'}
              variant={isFollowing ? 'danger' : 'secondary'}
              loading={write.kind === 'busy'}
              disabled={write.kind === 'busy' || readOnly}
              accessibilityHint={readOnly ? '示範名單無法變更追蹤' : undefined}
              onPress={() => void changeFollow(selected, isFollowing ? 'unfollow' : 'follow')}
            />
            <ActionButton
              label="傳送訊息"
              onPress={() => nav?.navigate?.('Chat', { peerId: selected })}
            />
            <ActionButton label="返回名單" variant="ghost" onPress={back} />
          </>
        )}
      </>,
    );
  }

  const data = tab === 'following' ? following : followers;
  const other: Tab = tab === 'following' ? 'followers' : 'following';
  return page(
    <>
      <SegmentedTabs
        tabs={[
          { id: 'following', label: '追蹤中' },
          { id: 'followers', label: '粉絲' },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as Tab)}
        accessibilityLabel="名單"
        testID="follow-tabs"
      />
      {data.length === 0 ? (
        <StatePanel
          kind="empty"
          title="這份名單目前是空的"
          primaryAction={{ label: '尋找同校成員', onPress: () => nav?.navigate?.('FriendSearch') }}
          secondaryAction={{ label: '切換名單', onPress: () => setTab(other) }}
          testID="follow-empty"
        />
      ) : (
        <EntryGroup testID="follow-list">
          {data.map((uid) => (
            <EntryRow
              key={uid}
              icon="person-outline"
              name={nameOf(uid)}
              accessibilityHint={profileMap[uid]?.roleLabel ?? undefined}
              trailing={
                tab === 'following' || following.includes(uid) ? (
                  <StatusPill status="done" label="已追蹤" icon={null} />
                ) : (
                  <StatusPill tone="neutral" label="可追蹤" icon={null} />
                )
              }
              onPress={() => {
                setWrite({ kind: 'idle' });
                setSelected(uid);
              }}
              testID={`follow-row-${uid}`}
            />
          ))}
        </EntryGroup>
      )}
      <ActionButton
        label={tab === 'following' ? '查看粉絲' : '查看追蹤中'}
        variant="ghost"
        onPress={() => setTab(other)}
      />
    </>,
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 16,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
      gap: 16,
    },
  });

export default FollowingListsScreen;
