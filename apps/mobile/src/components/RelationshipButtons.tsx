/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, Alert, StyleSheet, type ViewStyle } from 'react-native';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { Button } from '../ui/components';
import {
  sendFriendRequest,
  acceptFriendRequest,
  removeFriendship,
  getFriendshipBetween,
  blockUser,
  unblockUser,
  hasBlockedUser,
  declineFriendRequest,
  friendshipDeclinedAtMs,
  type Friendship,
} from '../services/friends';
import { canResendFriendRequest, friendResendCopy } from '@campus/shared';
import { useSchool } from '../state/school';
import { isFirebaseMockMode } from '../firebase';

export type RelationshipButtonsProps = {
  profileUid: string;
  myUid: string;
  friendship: Friendship | null | undefined;
  loadingRel: boolean;
  navigation: unknown;
  onFriendshipChange: (uid: string, f: Friendship | null) => void;
  /** 已是好友時是否顯示「解除」 */
  showUnfriend?: boolean;
  style?: ViewStyle;
};

/** 我有沒有封鎖對方：blocked 已封鎖、clear 沒封鎖、unknown 這次沒查成功。 */
type BlockState = 'blocked' | 'clear' | 'unknown';

async function readBlockState(myUid: string, otherUid: string): Promise<BlockState> {
  try {
    return (await hasBlockedUser(myUid, otherUid)) ? 'blocked' : 'clear';
  } catch {
    return 'unknown';
  }
}

export function RelationshipButtons(props: RelationshipButtonsProps) {
  const styles = useThemeStyleSheet(createStyles);
  const {
    profileUid,
    myUid,
    friendship,
    loadingRel,
    navigation: navigationProp,
    onFriendshipChange,
    showUnfriend = false,
    style,
  } = props;
  const nav = navigationProp as any;
  const { school } = useSchool();
  const [busy, setBusy] = useState(false);

  // 查到的結果連同「是哪兩個人」一起記；換了對象或帳號，舊結果自然不算數。
  const pair = `${myUid}\n${profileUid}`;
  const canCheckBlock = !isFirebaseMockMode() && !!myUid && !!profileUid && myUid !== profileUid;
  const [block, setBlock] = useState<{ pair: string; state: BlockState } | null>(null);
  const blockState: BlockState | 'checking' = !canCheckBlock
    ? 'clear'
    : block?.pair === pair
      ? block.state
      : 'checking';

  useEffect(() => {
    if (!canCheckBlock) return;
    let active = true;
    void readBlockState(myUid, profileUid).then((state) => {
      if (active) setBlock({ pair, state });
    });
    return () => {
      active = false;
    };
  }, [canCheckBlock, myUid, profileUid, pair]);

  const status = friendship?.status;
  const isIncomingPending =
    status === 'pending' &&
    friendship &&
    friendship.toUid === myUid &&
    friendship.fromUid !== myUid;
  const isOutgoingPending =
    status === 'pending' &&
    friendship &&
    friendship.fromUid === myUid &&
    friendship.toUid === profileUid;
  const isFriend = status === 'accepted';
  // 只有送出邀請的人看得到婉拒；被邀請的人那邊什麼都不顯示
  const declinedAtMs = friendshipDeclinedAtMs(friendship);
  const waitingAfterDecline =
    status === 'declined' &&
    !!friendship &&
    friendship.fromUid === myUid &&
    declinedAtMs > 0 &&
    !canResendFriendRequest(declinedAtMs);
  const isBlocked = status === 'blocked';

  const onAddFriend = async () => {
    if (!school?.id) return;
    setBusy(true);
    try {
      await sendFriendRequest(school.id, myUid, profileUid);
      const next = await getFriendshipBetween(school.id, myUid, profileUid);
      onFriendshipChange(profileUid, next);
      Alert.alert('已送出邀請');
    } catch (e: any) {
      if (e?.message === 'declined-wait') {
        const next = await getFriendshipBetween(school.id, myUid, profileUid);
        onFriendshipChange(profileUid, next);
      } else {
        Alert.alert('無法送出', e?.message ?? String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const onAccept = async () => {
    if (!friendship?.id || !school?.id) return;
    setBusy(true);
    try {
      await acceptFriendRequest(friendship.id);
      const next = await getFriendshipBetween(school.id, myUid, profileUid);
      onFriendshipChange(profileUid, next);
    } catch (e: any) {
      Alert.alert('接受失敗', e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const onDecline = async () => {
    if (!friendship?.id || !school?.id) return;
    setBusy(true);
    try {
      await declineFriendRequest(friendship.id);
      onFriendshipChange(profileUid, null);
    } catch (e: any) {
      Alert.alert('婉拒失敗', e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const onBlockIncoming = () => {
    if (!friendship?.id || !school?.id) return;
    Alert.alert('封鎖對方', '封鎖後，對方不能再送好友邀請給你。', [
      { text: '取消', style: 'cancel' },
      {
        text: '封鎖',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await blockUser(school.id, myUid, profileUid, friendship.id);
            setBlock({ pair, state: 'blocked' });
            const next = await getFriendshipBetween(school.id, myUid, profileUid);
            onFriendshipChange(profileUid, next);
          } catch (e: any) {
            Alert.alert('封鎖失敗', e?.message ?? String(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const onUnblock = () => {
    Alert.alert('移除封鎖', '移除後，對方可以再送好友邀請給你。', [
      { text: '取消', style: 'cancel' },
      {
        text: '移除封鎖',
        onPress: async () => {
          setBusy(true);
          try {
            await unblockUser(myUid, profileUid);
            setBlock({ pair, state: 'clear' });
          } catch {
            // 封鎖可能已經在別的裝置移除了：再問一次伺服器，確定沒有封鎖才當作完成。
            const state = await readBlockState(myUid, profileUid);
            if (state === 'clear') setBlock({ pair, state });
            else Alert.alert('移除封鎖失敗', '這次沒有移除成功，請確認網路後再試一次。');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const onRecheckBlock = async () => {
    setBlock(null);
    const state = await readBlockState(myUid, profileUid);
    setBlock({ pair, state });
  };

  const onRemove = () => {
    if (!friendship?.id) return;
    Alert.alert('確定要移除此筆關係？', '撤回邀請、略過邀請或解除好友皆會刪除這筆紀錄。', [
      { text: '取消', style: 'cancel' },
      {
        text: '確定',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await removeFriendship(friendship.id);
            onFriendshipChange(profileUid, null);
          } catch (e: any) {
            Alert.alert('操作失敗', e?.message ?? String(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const onMessage = () => {
    nav?.navigate?.('Chat', { peerId: profileUid });
  };

  if (isFirebaseMockMode()) {
    return <Text style={styles.meta}>模擬模式</Text>;
  }

  return (
    <View style={[styles.row, style]}>
      {loadingRel || blockState === 'checking' ? (
        <ActivityIndicator size="small" color={theme.colors.accent} />
      ) : blockState === 'blocked' ? (
        <View style={styles.inline}>
          <Text style={styles.meta}>你已封鎖此對象</Text>
          <Button text="移除封鎖" kind="outline" size="small" loading={busy} onPress={onUnblock} />
        </View>
      ) : isBlocked ? (
        <View style={styles.inline}>
          <Text style={styles.meta}>你已封鎖此對象</Text>
          <Pressable onPress={onRemove} style={[styles.btn, styles.btnOutline]} disabled={busy}>
            <Text style={styles.btnOutlineText}>移除封鎖</Text>
          </Pressable>
        </View>
      ) : isFriend ? (
        <View style={styles.inline}>
          <Pressable onPress={onMessage} style={[styles.btn, styles.btnPrimary]} disabled={busy}>
            <Text style={styles.btnPrimaryText}>私訊</Text>
          </Pressable>
          {showUnfriend ? (
            <Pressable onPress={onRemove} style={[styles.btn, styles.btnOutline]} disabled={busy}>
              <Text style={styles.btnOutlineText}>解除</Text>
            </Pressable>
          ) : null}
        </View>
      ) : isIncomingPending ? (
        <View style={styles.inline}>
          <Pressable onPress={onAccept} style={[styles.btn, styles.btnPrimary]} disabled={busy}>
            <Text style={styles.btnPrimaryText}>接受好友</Text>
          </Pressable>
          <Pressable onPress={onDecline} style={[styles.btn, styles.btnGhost]} disabled={busy}>
            <Text style={styles.btnGhostText}>婉拒</Text>
          </Pressable>
          <Pressable onPress={onBlockIncoming} style={[styles.btn, styles.btnOutline]} disabled={busy}>
            <Text style={[styles.btnOutlineText, { color: theme.colors.danger }]}>封鎖</Text>
          </Pressable>
        </View>
      ) : isOutgoingPending ? (
        <View style={styles.inline}>
          <Text style={styles.meta}>邀請已送出</Text>
          <Pressable onPress={onRemove} style={[styles.btn, styles.btnOutline]} disabled={busy}>
            <Text style={styles.btnOutlineText}>撤回</Text>
          </Pressable>
        </View>
      ) : waitingAfterDecline ? (
        <View style={{ gap: 4 }}>
          <Pressable
            accessibilityState={{ disabled: true }}
            style={[styles.btn, styles.btnOutline, { opacity: 0.5 }]}
            disabled
          >
            <Text style={styles.btnOutlineText}>加好友</Text>
          </Pressable>
          <Text style={styles.meta}>{friendResendCopy(declinedAtMs)}</Text>
        </View>
      ) : (
        <>
          <Pressable onPress={onAddFriend} style={[styles.btn, styles.btnOutline]} disabled={busy}>
            <Text style={styles.btnOutlineText}>加好友</Text>
          </Pressable>
          <Pressable onPress={onMessage} style={[styles.btn, styles.btnGhost]} disabled={busy}>
            <Text style={styles.btnGhostText}>私訊</Text>
          </Pressable>
        </>
      )}
      {blockState === 'unknown' && !loadingRel ? (
        <View style={[styles.inline, styles.ownLine]}>
          <Text style={styles.meta}>無法確認你是否已封鎖此對象</Text>
          <Button text="重新確認" kind="outline" size="small" onPress={onRecheckBlock} />
        </View>
      ) : null}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  // 佔滿一整列，排在原本那排按鈕下面
  ownLine: { flexBasis: '100%' },
  btn: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
  btnOutline: {
    borderWidth: 1,
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.bg,
  },
  btnOutlineText: { color: theme.colors.accent, fontWeight: '700', fontSize: 13 },
  btnPrimary: { backgroundColor: theme.colors.accent },
  btnPrimaryText: { color: theme.colors.onAccent, fontWeight: '700', fontSize: 13 },
  btnGhost: { backgroundColor: theme.colors.surface2 },
  btnGhostText: { color: theme.colors.text, fontWeight: '700', fontSize: 13 },
  meta: { color: theme.colors.muted, fontSize: 13 },
});
