import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionButton, ButtonPair, StatePanel, SummaryCard, TaskCard } from '../ui/kit';
import { isFirebaseMockMode } from '../firebase';
import { listBlockedUsers, type BlockedUser } from '../services/friends';
import { fetchSchoolDirectoryProfileMap } from '../services/memberDirectory';
import { removeBlock } from './confirmUnblock';
import { formatDate } from '../utils/format';

type BlockedRow = BlockedUser & {
  /** 查不到名字時為 null（例如對方已不在通訊錄）。 */
  name: string | null;
  detail: string;
};

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: BlockedRow[] };

/**
 * list → confirm（移除封鎖？）→ 伺服器回覆後才到 done（封鎖名單已更新）或 failed（移除封鎖失敗）。
 * 沒有收到結果前不顯示成功。
 */
type Step =
  | { kind: 'list' }
  | { kind: 'confirm'; row: BlockedRow; running: boolean }
  | { kind: 'done'; row: BlockedRow }
  | { kind: 'failed'; row: BlockedRow };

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

/** 讀取中的狀態（同一個 StatePanel，畫面不會跳）。 */
export function BlockedUsersStatus({ text }: { text: string }) {
  return <StatePanel kind="loading" title={text} variant="plain" />;
}

function rowLabel(row: BlockedRow): string {
  return row.name ?? UNNAMED;
}

function rowMeta(row: BlockedRow): string {
  return [row.detail, row.blockedAtMs ? `封鎖日期：${formatDate(row.blockedAtMs)}` : '']
    .filter(Boolean)
    .join(' · ');
}

/** 我封鎖的人，每一位都可以移除封鎖。換帳號時請用 key 重新掛載，上一個帳號的名單才不會留著。 */
export function BlockedUsersList({ myUid }: { myUid: string }) {
  // 示範模式沒有連到真正的資料，不去讀也不假裝有名單。
  if (isFirebaseMockMode()) {
    return <StatePanel kind="unavailable" title="示範模式沒有封鎖名單" />;
  }
  return <LoadedBlockedUsersList myUid={myUid} />;
}

function LoadedBlockedUsersList({ myUid }: { myUid: string }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<Step>({ kind: 'list' });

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

  const backToList = () => setStep({ kind: 'list' });

  const runRemove = async (row: BlockedRow) => {
    setStep({ kind: 'confirm', row, running: true });
    const removed = await removeBlock(myUid, row.blockedUid);
    if (!removed) {
      setStep({ kind: 'failed', row });
      return;
    }
    setLoad((current) =>
      current.status === 'ready'
        ? {
            status: 'ready',
            rows: current.rows.filter((item) => item.blockedUid !== row.blockedUid),
          }
        : current,
    );
    setStep({ kind: 'done', row });
  };

  if (step.kind === 'confirm') {
    const label = rowLabel(step.row);
    return (
      <View style={styles.stack}>
        <SummaryCard
          title="移除封鎖？"
          rows={[
            { label: '對象', value: label },
            { label: '移除後', value: '對方可以再送好友邀請給你' },
          ]}
          testID="blocked-users-confirm"
        >
          <ButtonPair>
            <ActionButton
              label="取消"
              variant="secondary"
              disabled={step.running}
              onPress={backToList}
            />
            <ActionButton
              label="移除封鎖"
              variant="danger"
              loading={step.running}
              disabled={step.running}
              accessibilityLabel={`確認移除對「${label}」的封鎖`}
              onPress={() => void runRemove(step.row)}
            />
          </ButtonPair>
        </SummaryCard>
      </View>
    );
  }

  if (step.kind === 'done') {
    return (
      <StatePanel
        kind="done"
        title="封鎖名單已更新"
        rows={[
          { label: '對象', value: rowLabel(step.row) },
          { label: '封鎖狀態', value: '已移除' },
        ]}
        primaryAction={{ label: '返回封鎖名單', onPress: backToList }}
        testID="blocked-users-done"
      />
    );
  }

  if (step.kind === 'failed') {
    return (
      <StatePanel
        kind="error"
        title="移除封鎖失敗"
        message="這次沒有移除成功，請確認網路後再試一次。"
        rows={[
          { label: '對象', value: rowLabel(step.row) },
          { label: '狀態', value: '仍在封鎖名單', tone: 'danger' },
        ]}
        primaryAction={{ label: '重新確認移除', onPress: () => void runRemove(step.row) }}
        secondaryAction={{ label: '返回封鎖名單', onPress: backToList }}
        testID="blocked-users-failed"
      />
    );
  }

  if (load.status === 'loading') return <BlockedUsersStatus text="正在讀取封鎖名單…" />;
  if (load.status === 'error') {
    return (
      <StatePanel
        kind="error"
        title="無法讀取封鎖名單"
        message="請確認網路後再試一次。"
        primaryAction={{ label: '重新載入', onPress: reload }}
      />
    );
  }
  if (load.rows.length === 0) {
    return <StatePanel kind="empty" title="你沒有封鎖任何人" />;
  }
  return (
    <View style={styles.stack}>
      {load.rows.map((row) => {
        const label = rowLabel(row);
        return (
          <TaskCard
            key={row.blockedUid}
            title={label}
            meta={rowMeta(row) || undefined}
            accessibilityLabel={`移除對「${label}」的封鎖`}
            accessibilityHint={rowMeta(row) || undefined}
            onPress={() => setStep({ kind: 'confirm', row, running: false })}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
});
