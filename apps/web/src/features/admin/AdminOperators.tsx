'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { AccountLookup, ReasonConfirm, SectionNotOffered } from './AdminAccounts';
import { useOpsCapabilities } from './capabilities';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  operatorRevokePath,
  parseOperatorChange,
  parseOperators,
  type PlatformOperator,
} from './operationsApi';
import common from '@/app/servicePages.module.css';
import styles from './Admin.module.css';

/** 平台管理員: who can use this page, removing one and adding one through the account lookup. */
export function AdminOperators({
  context,
  suspended,
  onOverview,
}: {
  context: string;
  suspended: boolean;
  onOverview: () => void;
}) {
  const capabilities = useOpsCapabilities();
  if (!capabilities.has('platform-operators'))
    return <SectionNotOffered title="平台管理員名單尚未開通" onOverview={onOverview} />;
  return <OperatorDesk context={context} suspended={suspended} />;
}

function OperatorDesk({ context, suspended }: { context: string; suspended: boolean }) {
  const capabilities = useOpsCapabilities();
  const list = useAdminResource('operators', context, parseOperators, !suspended);
  const mutation = useAdminMutation(context, !suspended);
  const [removing, setRemoving] = useState<PlatformOperator | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [responseError, setResponseError] = useState('');
  const [done, setDone] = useState('');
  const doneNotice = useRef<HTMLParagraphElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    if (focusNext.current === 'done') doneNotice.current?.focus();
    else document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  // While the list is read again, or after that read failed, the names stay
  // on screen but nobody on it can be removed.
  const stale = list.loading || !!list.error;
  function reloadList() {
    setRemoving(null);
    setAttempted(false);
    list.reload();
  }

  async function revoke(operator: PlatformOperator, reason: string) {
    if (stale) return;
    const id = operator.platformAccountId;
    setAttempted(true);
    setResponseError('');
    const result = await mutation.run(operatorRevokePath(id), { reason });
    if (result === undefined) return;
    try {
      if (parseOperatorChange(result, id) !== 'revoked') throw new Error('unexpected state');
    } catch {
      setResponseError('無法確認結果，請重新讀取名單。');
      return;
    }
    setRemoving(null);
    setAttempted(false);
    setDone(`已移除${operator.displayName}的平台管理員身分。`);
    focusNext.current = 'done';
    list.reload();
  }

  return (
    <>
      <section className={styles.panel} aria-labelledby="operators-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <h2 id="operators-heading">目前的平台管理員</h2>
            <Button size="sm" disabled={suspended || list.loading} onClick={reloadList}>
              重新讀取名單
            </Button>
          </div>
          {done && (
            <p ref={doneNotice} tabIndex={-1} role="status" className={styles.success}>
              {done}
            </p>
          )}
          {list.loading && (
            <p role="status" className={common.loading}>
              正在讀取平台管理員…
            </p>
          )}
          {list.error && (
            <p role="alert" className={styles.error}>
              {list.error}
            </p>
          )}
          {list.value && list.value.length === 0 && <p>目前沒有平台管理員。</p>}
          {!!list.value?.length && (
            <ul className={styles.resultList} aria-labelledby="operators-heading">
              {list.value.map((operator) => {
                const key = `operator-${operator.platformAccountId}`;
                const open = !stale && removing?.platformAccountId === operator.platformAccountId;
                return (
                  <li key={operator.platformAccountId} aria-labelledby={`${key}-name`}>
                    <div className={styles.resultMain}>
                      <div>
                        <strong id={`${key}-name`}>
                          {operator.displayName}
                          {operator.isSelf ? '（你）' : ''}
                        </strong>
                        <p>{operator.email ?? '—'}</p>
                      </div>
                      {!operator.isSelf && !open && (
                        <Button
                          id={`${key}-revoke-open`}
                          size="sm"
                          disabled={suspended || mutation.busy || stale}
                          aria-label={`移除${operator.displayName}的平台管理員身分`}
                          onClick={() => {
                            if (stale) return;
                            setRemoving(operator);
                            setAttempted(false);
                            setResponseError('');
                            setDone('');
                          }}
                        >
                          移除
                        </Button>
                      )}
                    </div>
                    {open && (
                      <ReasonConfirm
                        id={`${key}-revoke`}
                        title={`移除${operator.displayName}的平台管理員身分？`}
                        consequence="對方不能再進入平台管理頁，帳號本身照常可以使用。"
                        confirmLabel="確定移除"
                        danger
                        busy={mutation.busy}
                        error={attempted ? mutation.error || responseError : ''}
                        onConfirm={(reason) => void revoke(operator, reason)}
                        onCancel={() => {
                          setRemoving(null);
                          setAttempted(false);
                          focusNext.current = `${key}-revoke-open`;
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {capabilities.has('account-lookup') && (
        <section className={styles.panel} aria-labelledby="operators-add-heading">
          <div className={styles.stack}>
            <h2 id="operators-add-heading">新增平台管理員</h2>
            <AccountLookup
              context={context}
              suspended={suspended}
              idPrefix="operator-add"
              offer={['grant']}
              onGranted={reloadList}
            />
          </div>
        </section>
      )}
    </>
  );
}
