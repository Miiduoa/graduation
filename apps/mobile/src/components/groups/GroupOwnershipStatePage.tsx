/**
 * 群組擁有權轉讓的狀態頁（Figma R939–R943）。
 * pending → 伺服器回覆 → 重新讀取自己的成員身分；只有讀到已不是擁有者才算完成。
 * 回覆後讀不到角色 = 待核對（不再送第二次轉讓）；未收到回覆 = 用同一 operationId 重試。
 */
import React from 'react';
import { FlowStatePage } from '../flow/FlowStatePage';
import type { GroupOwnershipOrigin } from '../../services/groupOwnership';
import { GROUP_OWNERSHIP_COPY as C } from '@campus/shared/src/groupOwnershipStates';

export type GroupOwnershipView =
  | { kind: 'pending'; targetName: string; groupName: string }
  | { kind: 'checking'; targetName: string; origin: GroupOwnershipOrigin }
  | { kind: 'unconfirmed'; targetName: string; origin: GroupOwnershipOrigin; message?: string }
  | { kind: 'failed'; targetName: string; origin: GroupOwnershipOrigin; message: string }
  /** No trustworthy receipt (timeout, dropped connection): re-check with the same operationId (R606–R611). */
  | { kind: 'unknown'; targetName: string; origin: GroupOwnershipOrigin; message: string }
  /** The server refused the chosen recipient: pick another member. */
  | { kind: 'ineligible'; targetName: string; message: string }
  | { kind: 'identity' }
  | { kind: 'stale' }
  | { kind: 'done'; targetName: string; actorRole: string };

type Props = {
  view: GroupOwnershipView;
  groupName: string;
  identityLoading: boolean;
  onBack: () => void;
  onRetry: (origin: GroupOwnershipOrigin, targetName: string) => void;
  onRecheck: (origin: GroupOwnershipOrigin, targetName: string) => void;
  onReloadScope: () => void;
  onRechoose: () => void;
};

export function GroupOwnershipStatePage({
  view,
  groupName,
  identityLoading,
  onBack,
  onRetry,
  onRecheck,
  onReloadScope,
  onRechoose,
}: Props) {
  switch (view.kind) {
    case 'pending':
      return (
        <FlowStatePage
          testID="ownership-pending"
          title="正在轉讓群組擁有權"
          rows={[
            { label: '群組', value: view.groupName || groupName || '—' },
            { label: '接任人', value: view.targetName },
          ]}
          status={{ status: 'processing', label: '等待伺服器回覆' }}
          primary={{ label: '正在確認', onPress: () => undefined, loading: true, disabled: true }}
        />
      );
    case 'checking':
    case 'unconfirmed':
      return (
        <FlowStatePage
          testID="ownership-unconfirmed"
          title="轉讓回覆需要再核對"
          accessibilityHint="轉讓回覆不等於目前角色。重新讀取你的成員身分後，再繼續管理或退出群組。"
          rows={[
            { label: '接任人', value: view.targetName },
            { label: '轉讓請求', value: '已送出' },
            { label: '目前角色', value: '待確認', tone: 'warning' },
          ]}
          status={{ status: 'unknown' }}
          message={view.kind === 'unconfirmed' ? view.message : undefined}
          messageTone="error"
          secondary={
            view.kind === 'unconfirmed'
              ? {
                  label: '返回成員名單',
                  onPress: onReloadScope,
                  accessibilityHint: '目前角色仍待確認，成員名單會重新讀取',
                }
              : undefined
          }
          primary={{
            label: '更新成員名單',
            loading: view.kind === 'checking',
            disabled: view.kind === 'checking',
            onPress: () => onRecheck(view.origin, view.targetName),
          }}
        />
      );
    case 'failed':
      return (
        <FlowStatePage
          testID="ownership-failed"
          title="轉讓尚未完成確認"
          accessibilityHint="保留原接任人與操作紀錄，避免重複轉讓。"
          rows={[
            { label: '接任人', value: view.targetName },
            { label: '重試範圍', value: '同一次轉讓' },
          ]}
          status={{ status: 'error' }}
          message={view.message}
          messageTone="error"
          secondary={{ label: '返回成員名單', onPress: onBack }}
          primary={{
            label: '用同一操作重試',
            onPress: () => onRetry(view.origin, view.targetName),
          }}
        />
      );
    case 'unknown':
      return (
        <FlowStatePage
          testID="ownership-unknown"
          title={C.unknownTitle}
          rows={[
            { label: '群組', value: groupName || '—' },
            { label: '原選擇接任人', value: view.targetName },
            { label: '處理狀態', value: C.unknownStatus, tone: 'warning' },
          ]}
          status={{ status: 'unknown' }}
          message={view.message}
          messageTone="error"
          secondary={{ label: C.backToGroup, onPress: onBack }}
          primary={{
            label: C.unknownAction,
            onPress: () => onRetry(view.origin, view.targetName),
          }}
        />
      );
    case 'ineligible':
      return (
        <FlowStatePage
          testID="ownership-ineligible"
          title={C.ineligibleTitle}
          rows={[
            { label: '群組', value: groupName || '—' },
            { label: '接任人', value: view.targetName },
            { label: '目前狀態', value: C.ineligibleStatus, tone: 'danger' },
          ]}
          status={{ status: 'error' }}
          message={view.message}
          messageTone="error"
          secondary={{ label: C.backToGroup, onPress: onBack }}
          primary={{ label: C.rechoose, onPress: onRechoose }}
        />
      );
    case 'identity':
      return (
        <FlowStatePage
          testID="ownership-identity"
          title="正在確認登入身分"
          rows={[{ label: '狀態', value: identityLoading ? '核對中' : '已確認' }]}
          status={identityLoading ? { status: 'verifying' } : undefined}
          primary={{
            label: '轉讓擁有權',
            disabled: identityLoading,
            accessibilityHint: '登入身分確認後，回到成員名單重新選擇接任人',
            onPress: onBack,
          }}
        />
      );
    case 'stale':
      return (
        <FlowStatePage
          testID="ownership-stale"
          title="群組操作範圍已變更"
          accessibilityHint="舊範圍的轉讓回覆不會套用到目前群組。請重新核對成員與角色。"
          rows={[{ label: '狀態', value: '已停止套用舊範圍的回覆' }]}
          status={{ status: 'cancelled', label: '已停止' }}
          primary={{ label: '重新查看目前群組', onPress: onReloadScope }}
        />
      );
    case 'done':
      return (
        <FlowStatePage
          testID="ownership-done"
          title="已轉讓擁有權"
          rows={[
            { label: '群組', value: groupName || '—' },
            { label: '接任人', value: view.targetName },
            { label: '你的角色', value: view.actorRole },
          ]}
          status={{ status: 'done' }}
          primary={{ label: '返回成員名單', onPress: onBack }}
        />
      );
  }
}
