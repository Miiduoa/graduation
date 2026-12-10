import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { AIEmptyState, AISection, aiTokens } from '../ui/aiFirst';
import { Button } from '../ui/components';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { isFirebaseMockMode } from '../firebase';
import { listBlockedUsers, type BlockedUser } from '../services/friends';
import { fetchSchoolDirectoryProfileMap } from '../services/memberDirectory';
import { confirmUnblock } from './confirmUnblock';
import { formatDate } from '../utils/format';

type BlockedRow = BlockedUser & {
  /** 查不到名字時為 null（例如對方已不在通訊錄）。 */
  name: string | null;
  detail: string;
};

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: BlockedRow[] };

const UNNAMED = '無法顯示名稱的帳號';

async function loadBlockedRows(myUid: string): Promise<BlockedRow[]> {
  const blocks = await listBlockedUsers(myUid);
  const uidsBySchool = new Map<string, string[]>();
  for (const block of blocks) {
    if (!block.schoolId) continue;
    uidsBySchool.set(block.schoolId, [
      ...(uidsBySchool.get(block.schoolId) ?? []),
      block.blockedUid,
    ]);
  }
  // 名字只是幫忙認人；查不到名字不影響移除封鎖，所以不讓它擋住整份名單。
  const profiles = Object.assign(
    {},
    ...(await Promise.all(
      [...uidsBySchool].map(([schoolId, uids]) =>
        fetchSchoolDirectoryProfileMap(schoolId, uids).catch(() => ({})),
      ),
    )),
  ) as Awaited<ReturnType<typeof fetchSchoolDirectoryProfileMap>>;
  return blocks.map((block) => {
    const profile = profiles[block.blockedUid];
    const displayName = profile?.displayName?.trim();
    // 通訊錄查不到人時會回帳號編號的前幾碼當名字，那不是給人看的名字。
    const name = displayName && displayName !== block.blockedUid.slice(0, 8) ? displayName : null;
    const detail = [profile?.roleLabel, profile?.department].filter(Boolean).join(' · ');
    return { ...block, name, detail };
  });
}

/** 轉圈加一句說明，給「還在讀」的狀態用。 */
export function BlockedUsersStatus({ text }: { text: string }) {
  const styles = useThemeStyleSheet(createStyles);
  return (
    <View style={styles.center}>
      <ActivityIndicator color={theme.colors.accent} />
      <Text style={styles.help}>{text}</Text>
    </View>
  );
}

/** 我封鎖的人，每一位都可以移除封鎖。換帳號時請用 key 重新掛載，上一個帳號的名單才不會留著。 */
export function BlockedUsersList({ myUid }: { myUid: string }) {
  // 示範模式沒有連到真正的資料，不去讀也不假裝有名單。
  if (isFirebaseMockMode()) return <AIEmptyState title="示範模式沒有封鎖名單" />;
  return <LoadedBlockedUsersList myUid={myUid} />;
}

function LoadedBlockedUsersList({ myUid }: { myUid: string }) {
  const styles = useThemeStyleSheet(createStyles);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadBlockedRows(myUid).then(
      (rows) => {
        if (active) setLoad({ status: 'ready', rows });
      },
      () => {
        if (active) setLoad({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [myUid, attempt]);

  const reload = () => {
    setLoad({ status: 'loading' });
    setAttempt((value) => value + 1);
  };

  const onUnblock = (row: BlockedRow) =>
    confirmUnblock({
      myUid,
      otherUid: row.blockedUid,
      onStart: () => setBusyUid(row.blockedUid),
      onDone: (removed) => {
        setBusyUid(null);
        if (!removed) return;
        setLoad((current) =>
          current.status === 'ready'
            ? {
                status: 'ready',
                rows: current.rows.filter((item) => item.blockedUid !== row.blockedUid),
              }
            : current,
        );
      },
    });

  if (load.status === 'loading') return <BlockedUsersStatus text="正在讀取封鎖名單…" />;
  if (load.status === 'error') {
    return (
      <View style={styles.center}>
        <Text accessibilityRole="alert" style={styles.help}>
          無法讀取封鎖名單，請確認網路後再試一次。
        </Text>
        <Button text="重新載入" kind="outline" onPress={reload} style={styles.centered} />
      </View>
    );
  }
  if (load.rows.length === 0) {
    return <AIEmptyState title="你沒有封鎖任何人" subtitle="收到好友邀請時，可以選擇封鎖對方。" />;
  }
  return (
    <AISection title="封鎖名單" subtitle="被你封鎖的人不能再送好友邀請給你。">
      {load.rows.map((row, index) => {
        const label = row.name ?? UNNAMED;
        return (
          <View key={row.blockedUid} style={[styles.row, index > 0 && styles.rowDivider]}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{label}</Text>
              {row.detail ? <Text style={styles.rowSub}>{row.detail}</Text> : null}
              {row.blockedAtMs ? (
                <Text style={styles.rowSub}>{`封鎖日期：${formatDate(row.blockedAtMs)}`}</Text>
              ) : null}
            </View>
            <Button
              text="移除封鎖"
              accessibilityLabel={`移除對「${label}」的封鎖`}
              kind="outline"
              size="small"
              loading={busyUid === row.blockedUid}
              disabled={busyUid !== null && busyUid !== row.blockedUid}
              onPress={() => onUnblock(row)}
            />
          </View>
        );
      })}
    </AISection>
  );
}

// 顏色跟著淺色／深色主題走，所以每次主題變更都重新產生。
const createStyles = () =>
  StyleSheet.create({
    center: { alignItems: 'center', gap: 12, paddingVertical: 48, paddingHorizontal: 32 },
    centered: { alignSelf: 'center' },
    help: { color: aiTokens.muted, textAlign: 'center', fontSize: 14, lineHeight: 20 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 15,
      paddingVertical: 12,
    },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: aiTokens.border },
    rowText: { flex: 1, minWidth: 0 },
    rowTitle: { fontSize: 16, lineHeight: 22, fontWeight: '500', color: aiTokens.text },
    rowSub: { fontSize: 13, lineHeight: 18, color: aiTokens.muted, marginTop: 1 },
  });
