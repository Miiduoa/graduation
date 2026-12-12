'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  confirmActorNoLongerOwner,
  createGroupOwnershipOrigin,
  isGroupOwnershipOriginCurrent,
  loadEligibleOwnershipMembers,
  transferGroupOwnership,
  transferGroupOwnershipErrorMessage,
  type GroupOwnershipOrigin,
  type OwnershipTransferMember,
} from './groupOwnershipService';
import { FlowStatePanel } from '@/components/flow/FlowStatePanel';
import styles from './groups.module.css';

type Props = {
  uid: string;
  schoolId: string;
  groupId: string;
  groupName: string;
  disabled?: boolean;
  /** Login identity / profile still loading: transfer stays disabled (R942D). */
  identityPending?: boolean;
  onTransferred?: (actorNewRole: string) => void;
};

type Phase =
  | { kind: 'closed' }
  | { kind: 'pick' }
  | { kind: 'confirm'; member: OwnershipTransferMember; origin: GroupOwnershipOrigin }
  | { kind: 'busy'; member: OwnershipTransferMember; origin: GroupOwnershipOrigin }
  | {
      kind: 'error';
      member: OwnershipTransferMember;
      origin: GroupOwnershipOrigin;
      message: string;
    }
  | {
      /** Server replied, but re-reading our own seat did not confirm the new role (R940D). */
      kind: 'unconfirmed';
      member: OwnershipTransferMember;
      origin: GroupOwnershipOrigin;
      actorNewRole: string;
      message: string;
      checking?: boolean;
    }
  /** The scope changed while a transfer was in flight; its reply is never applied (R943D). */
  | { kind: 'stale' }
  | { kind: 'done'; member: OwnershipTransferMember; actorNewRole: string };

function roleLabel(role: string): string {
  if (role === 'member') return '一般成員';
  if (role === 'moderator' || role === 'admin') return '管理員';
  if (role === 'instructor') return '教師';
  if (role === 'owner') return '擁有者';
  return role || '待確認';
}

export function GroupOwnershipTransfer({
  uid,
  schoolId,
  groupId,
  groupName,
  disabled = false,
  identityPending = false,
  onTransferred,
}: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'closed' });
  const inFlight = useRef(false);
  const [members, setMembers] = useState<OwnershipTransferMember[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const identityRef = useRef({ uid, schoolId, groupId });

  useEffect(() => {
    identityRef.current = { uid, schoolId, groupId };
    generation.current += 1;
    // Robust to prop changes even without a parent key remount.
    const wasInFlight = inFlight.current;
    inFlight.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional scope fence reset
    setPhase(wasInFlight ? { kind: 'stale' } : { kind: 'closed' });
    setMembers([]);
    setCursor(null);
    setHasMore(false);
    setListError(null);
    setLoadingMembers(false);
  }, [uid, schoolId, groupId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);

  const live = useCallback(
    () => ({
      generation: generation.current,
      uid: identityRef.current.uid,
      schoolId: identityRef.current.schoolId,
      groupId: identityRef.current.groupId,
    }),
    [],
  );

  const current = useCallback(
    (originGeneration?: number) =>
      mounted.current &&
      (originGeneration == null || originGeneration === generation.current),
    [],
  );

  const loadPage = useCallback(
    async (reset: boolean) => {
      const requestGeneration = generation.current;
      setLoadingMembers(true);
      setListError(null);
      try {
        const page = await loadEligibleOwnershipMembers(uid, schoolId, groupId, {
          current: () => current(requestGeneration),
          cursor: reset ? null : cursor,
          excludeUid: uid,
        });
        if (!current(requestGeneration)) return;
        setMembers((previous) => (reset ? page.members : [...previous, ...page.members]));
        setCursor(page.cursor);
        setHasMore(page.hasMore);
      } catch (error) {
        if (current(requestGeneration)) {
          setListError(transferGroupOwnershipErrorMessage(error));
        }
      } finally {
        if (current(requestGeneration)) setLoadingMembers(false);
      }
    },
    [uid, schoolId, groupId, cursor, current],
  );

  function openPicker() {
    if (disabled) return;
    setPhase({ kind: 'pick' });
    setMembers([]);
    setCursor(null);
    setHasMore(false);
    void loadPage(true);
  }

  function chooseMember(member: OwnershipTransferMember) {
    if (disabled || phase.kind === 'busy') return;
    const origin = createGroupOwnershipOrigin({
      generation: generation.current,
      uid,
      schoolId,
      groupId,
      targetUid: member.uid,
    });
    setPhase({ kind: 'confirm', member, origin });
  }

  async function runTransfer(origin: GroupOwnershipOrigin, member: OwnershipTransferMember) {
    if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
    setPhase({ kind: 'busy', member, origin });
    inFlight.current = true;
    let replied: string | null = null;
    try {
      const result = await transferGroupOwnership(
        uid,
        {
          groupId: origin.groupId,
          targetUid: origin.targetUid,
          operationId: origin.operationId,
          expectedCurrentOwnerUid: origin.uid,
        },
        () => isGroupOwnershipOriginCurrent(origin, live()) && mounted.current,
      );
      if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
      replied = result.actorNewRole || '';
      const actorNewRole = await confirmActorNoLongerOwner(
        uid,
        schoolId,
        groupId,
        () => isGroupOwnershipOriginCurrent(origin, live()) && mounted.current,
      );
      if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
      setPhase({
        kind: 'done',
        member,
        actorNewRole: result.actorNewRole || actorNewRole,
      });
      onTransferred?.(result.actorNewRole || actorNewRole);
    } catch (error) {
      if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
      if (replied !== null) {
        // A receipt is not the current role: never offer a second transfer from here.
        setPhase({
          kind: 'unconfirmed',
          member,
          origin,
          actorNewRole: replied,
          message: transferGroupOwnershipErrorMessage(error),
        });
        return;
      }
      setPhase({
        kind: 'error',
        member,
        origin,
        message: transferGroupOwnershipErrorMessage(error),
      });
    } finally {
      if (isGroupOwnershipOriginCurrent(origin, live()) && mounted.current) inFlight.current = false;
    }
  }

  async function recheck(phaseNow: Extract<Phase, { kind: 'unconfirmed' }>) {
    const { origin, member } = phaseNow;
    if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
    setPhase({ ...phaseNow, checking: true });
    try {
      const role = await confirmActorNoLongerOwner(
        uid,
        schoolId,
        groupId,
        () => isGroupOwnershipOriginCurrent(origin, live()) && mounted.current,
      );
      if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
      setPhase({ kind: 'done', member, actorNewRole: phaseNow.actorNewRole || role });
      onTransferred?.(phaseNow.actorNewRole || role);
    } catch (error) {
      if (!isGroupOwnershipOriginCurrent(origin, live()) || !mounted.current) return;
      setPhase({ ...phaseNow, checking: false, message: transferGroupOwnershipErrorMessage(error) });
    }
  }

  if (phase.kind === 'closed') {
    if (identityPending) {
      return (
        <FlowStatePanel
          headingLevel={3}
          role="status"
          title="正在確認登入身分"
          status={{ status: 'verifying' }}
          items={[{ label: '狀態', value: '核對中' }]}
          primary={{ label: '轉讓擁有權', onClick: () => undefined, disabled: true }}
        />
      );
    }
    return (
      <button className="btn" type="button" disabled={disabled} onClick={openPicker}>
        轉讓擁有權
      </button>
    );
  }

  if (phase.kind === 'stale') {
    return (
      <FlowStatePanel
        headingLevel={3}
        role="status"
        title="群組操作範圍已變更"
        srHint="舊範圍的轉讓回覆不會套用到目前群組。請重新核對成員與角色。"
        status={{ status: 'cancelled', label: '已停止' }}
        items={[{ label: '狀態', value: '已停止套用舊範圍的回覆' }]}
        primary={{ label: '重新查看目前群組', onClick: () => setPhase({ kind: 'closed' }) }}
      />
    );
  }

  if (phase.kind === 'busy') {
    return (
      <FlowStatePanel
        headingLevel={3}
        role="status"
        title="正在轉讓群組擁有權"
        status={{ status: 'processing', label: '等待伺服器回覆' }}
        items={[
          { label: '群組', value: groupName },
          { label: '接任人', value: phase.member.displayName },
        ]}
        primary={{ label: '正在確認', onClick: () => undefined, loading: true }}
      />
    );
  }

  if (phase.kind === 'unconfirmed') {
    return (
      <FlowStatePanel
        headingLevel={3}
        title="轉讓回覆需要再核對"
        srHint="轉讓回覆不等於目前角色。重新讀取你的成員身分後，再繼續管理或退出群組。"
        status={{ status: 'unknown' }}
        items={[
          { label: '接任人', value: phase.member.displayName },
          { label: '轉讓請求', value: '已送出' },
          { label: '目前角色', value: '待確認', tone: 'warning' },
        ]}
        message={phase.checking ? undefined : phase.message}
        messageTone="error"
        secondary={
          phase.checking
            ? undefined
            : { label: '返回成員名單', onClick: () => setPhase({ kind: 'closed' }) }
        }
        primary={{
          label: '更新成員名單',
          loading: phase.checking,
          onClick: () => void recheck(phase),
        }}
      />
    );
  }

  if (phase.kind === 'error') {
    return (
      <FlowStatePanel
        headingLevel={3}
        title="轉讓尚未完成確認"
        srHint="保留原接任人與操作紀錄，避免重複轉讓。"
        status={{ status: 'error' }}
        items={[
          { label: '接任人', value: phase.member.displayName },
          { label: '重試範圍', value: '同一次轉讓' },
        ]}
        message={phase.message}
        messageTone="error"
        secondary={{ label: '返回成員名單', onClick: () => setPhase({ kind: 'pick' }) }}
        primary={{
          label: '用同一操作重試',
          disabled,
          onClick: () => void runTransfer(phase.origin, phase.member),
        }}
      />
    );
  }

  if (phase.kind === 'done') {
    return (
      <FlowStatePanel
        headingLevel={3}
        role="status"
        title="已轉讓擁有權"
        status={{ status: 'done' }}
        items={[
          { label: '群組', value: groupName },
          { label: '接任人', value: phase.member.displayName },
          { label: '你的角色', value: roleLabel(phase.actorNewRole) },
        ]}
        primary={{ label: '關閉', onClick: () => setPhase({ kind: 'closed' }) }}
      />
    );
  }

  return (
    <div className={styles.ownershipPanel}>
      <h3>轉讓擁有權</h3>
      <p>
        選擇一位仍有效的成員接收「{groupName}」的擁有權。轉讓後對方會成為唯一擁有者；你會改為一般成員。
      </p>
      {phase.kind === 'confirm' ? (
        <div className={styles.confirm}>
          <p>
            確定將擁有權轉給「{phase.member.displayName}」？成功後你會改為一般成員，才能退出此群組。
          </p>
          <button
            className="btn primary"
            type="button"
            disabled={disabled}
            onClick={() => void runTransfer(phase.origin, phase.member)}
          >
            確認轉讓
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => setPhase({ kind: 'pick' })}
          >
            返回名單
          </button>
        </div>
      ) : (
        <>
          {listError && (
            <p role="alert" className={styles.notice}>
              {listError}
            </p>
          )}
          {loadingMembers && members.length === 0 ? (
            <p className={styles.status} role="status">
              正在載入可接收的成員…
            </p>
          ) : members.length === 0 ? (
            <p className={styles.status}>目前沒有其他符合資格的成員可接收擁有權。</p>
          ) : (
            <ul className={styles.ownershipList}>
              {members.map((member) => (
                <li key={member.uid}>
                  <button
                    className="btn"
                    type="button"
                    disabled={disabled}
                    onClick={() => chooseMember(member)}
                  >
                    {member.displayName}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {hasMore && (
            <button
              className="btn"
              type="button"
              disabled={loadingMembers || disabled}
              onClick={() => void loadPage(false)}
            >
              {loadingMembers ? '載入中…' : '載入更多成員'}
            </button>
          )}
          <button className="btn" type="button" onClick={() => setPhase({ kind: 'closed' })}>
            取消
          </button>
        </>
      )}
    </div>
  );
}
