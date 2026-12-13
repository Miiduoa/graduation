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
import {
  GROUP_OWNERSHIP_COPY,
  classifyGroupOwnershipFailure,
  groupOwnershipRoleAfter,
} from '@campus/shared/src/groupOwnershipStates';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';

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
  const [filter, setFilter] = useState('');
  const [checked, setChecked] = useState(false);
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
    setFilter('');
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
    setChecked(false);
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

  const C = GROUP_OWNERSHIP_COPY;

  if (phase.kind === 'done') {
    return (
      <div role="status" className={styles.ownershipPanel}>
        <SummaryCard
          title={C.doneTitle}
          headingLevel={3}
          titleAccessory={<StatusPill status="done" />}
          items={[
            { label: '群組', value: groupName },
            { label: '新擁有者', value: phase.member.displayName },
            { label: '你的角色', value: roleLabel(phase.actorNewRole) },
          ]}
        />
        <Button size="action" onClick={() => setPhase({ kind: 'closed' })}>
          {C.backToGroup}
        </Button>
      </div>
    );
  }

  if (phase.kind === 'error') {
    const kind = classifyGroupOwnershipFailure(phase.message);
    const retry = () => void runTransfer(phase.origin, phase.member);
    const rechoose = () => {
      setChecked(false);
      openPicker();
    };
    return (
      <div className={styles.ownershipPanel}>
        {kind === 'unknown' ? (
          <StatusView
            kind="error"
            size="compact"
            headingLevel={3}
            title={C.unknownTitle}
            description={phase.message}
            details={[
              { label: '群組', value: groupName },
              { label: '原選擇接任人', value: phase.member.displayName },
              { label: '處理狀態', value: <StatusPill status="unknown" label={C.unknownStatus} /> },
            ]}
            retryLabel={C.unknownAction}
            onRetry={retry}
            secondaryAction={{ label: C.backToGroup, onClick: () => setPhase({ kind: 'closed' }) }}
          />
        ) : kind === 'ineligible' ? (
          <StatusView
            kind="error"
            size="compact"
            headingLevel={3}
            title={C.ineligibleTitle}
            description={phase.message}
            details={[
              { label: '群組', value: groupName },
              { label: '接任人', value: phase.member.displayName },
              { label: '目前狀態', value: C.ineligibleStatus, tone: 'danger' },
            ]}
            retryLabel={C.rechoose}
            onRetry={rechoose}
            secondaryAction={{ label: C.backToGroup, onClick: () => setPhase({ kind: 'closed' }) }}
          />
        ) : (
          <StatusView
            kind="error"
            size="compact"
            headingLevel={3}
            title={C.failedTitle}
            description={phase.message}
            details={[
              { label: '群組', value: groupName },
              { label: '接任人', value: phase.member.displayName },
            ]}
            retryLabel="用同一操作重試"
            onRetry={retry}
            secondaryAction={{ label: C.backToList, onClick: rechoose }}
          />
        )}
      </div>
    );
  }

  if (phase.kind === 'confirm') {
    return (
      <div className={styles.ownershipPanel}>
        <SummaryCard
          title={C.confirmTitle}
          headingLevel={3}
          items={[
            { label: '群組', value: groupName },
            { label: '接任人', value: phase.member.displayName },
            { label: '轉讓後角色', value: groupOwnershipRoleAfter(phase.member.displayName) },
          ]}
        />
        <label className={styles.ownershipCheck}>
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          {C.confirmChecked}
        </label>
        <div className={styles.ownershipActions}>
          <Button size="action" onClick={() => setPhase({ kind: 'pick' })}>
            {C.backToList}
          </Button>
          <Button
            variant="danger"
            size="action"
            disabled={disabled || !checked}
            onClick={() => void runTransfer(phase.origin, phase.member)}
          >
            {C.confirmAction}
          </Button>
        </div>
      </div>
    );
  }

  const query = filter.trim();
  const visible = query ? members.filter((m) => m.displayName.includes(query)) : members;
  return (
    <div className={styles.ownershipPanel}>
      <SectionHeading title={C.pickTitle} headingLevel={3} />
      <SummaryCard as="div" items={[{ label: '群組', value: groupName }]} />
      <Input label={C.searchLabel} inputSize="xl" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {listError ? (
        <StatusView
          kind="error"
          size="compact"
          headingLevel={4}
          title="成員名單讀取失敗"
          description={listError}
          onRetry={() => void loadPage(true)}
        />
      ) : loadingMembers && members.length === 0 ? (
        <StatusView kind="loading" size="compact" title="正在載入可接任的成員…" />
      ) : visible.length === 0 ? (
        <StatusView
          kind="empty"
          size="compact"
          headingLevel={4}
          title={query && members.length ? C.noMatchTitle : C.emptyTitle}
          description={query ? undefined : C.emptyMessage}
          action={query ? { label: C.clearFilter, onClick: () => setFilter('') } : undefined}
          secondaryAction={{ label: C.backToGroup, onClick: () => setPhase({ kind: 'closed' }) }}
        />
      ) : (
        <EntryGroup label="可接任的成員">
          {visible.map((member) => (
            <EntryRow
              key={member.uid}
              name={member.displayName}
              srHint="可接任，有效成員"
              disabled={disabled}
              onClick={() => chooseMember(member)}
            />
          ))}
        </EntryGroup>
      )}
      {hasMore && (
        <Button size="action" disabled={loadingMembers || disabled} onClick={() => void loadPage(false)}>
          {loadingMembers ? '載入中…' : '載入更多成員'}
        </Button>
      )}
      <Button size="action" onClick={() => setPhase({ kind: 'closed' })}>
        {C.backToGroup}
      </Button>
    </div>
  );
}
