'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { inviteRoleLabels } from './AdminSchoolInvites';
import { useOpsCapabilities, useOpsCapabilitiesAnswered } from './capabilities';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  accountChangePath,
  accountLookupPath,
  accountLookupQuery,
  parseAccountLookup,
  parseAccountSuspension,
  parseOperatorChange,
  type PlatformAccount,
  type PlatformAccountSchoolRole,
  type PlatformAccountState,
} from './operationsApi';
import common from '@/app/servicePages.module.css';
import styles from './Admin.module.css';

export const accountStateLabels: Record<PlatformAccountState, string> = {
  active: '使用中',
  suspended: '已停用',
  deleted: '本人已關閉',
};

const schoolRoleStateLabels: Record<PlatformAccountSchoolRole['state'], string> = {
  active: '使用中',
  suspended: '已停用',
  revoked: '已移除',
};

const signInMethodLabels: Record<string, string> = {
  google: 'Google',
  apple: 'Apple',
  password: '帳號密碼',
};

type AccountAction = 'suspend' | 'reinstate' | 'grant';

const actionCopy: Record<
  AccountAction,
  {
    label: string;
    confirm: string;
    title: (name: string) => string;
    consequence: string;
    done: (name: string) => string;
    danger: boolean;
  }
> = {
  suspend: {
    label: '停用帳號',
    confirm: '確定停用',
    title: (name) => `停用${name}的帳號？`,
    consequence: '對方會立刻被登出，恢復之前都不能登入。',
    done: (name) => `已停用${name}的帳號。`,
    danger: true,
  },
  reinstate: {
    label: '恢復帳號',
    confirm: '確定恢復',
    title: (name) => `恢復${name}的帳號？`,
    consequence: '恢復後對方可以照常登入。',
    done: (name) => `已恢復${name}的帳號。`,
    danger: false,
  },
  grant: {
    label: '設為平台管理員',
    confirm: '確定設為平台管理員',
    title: (name) => `把${name}設為平台管理員？`,
    consequence: '對方可以使用平台管理頁的所有功能。',
    done: (name) => `${name}現在是平台管理員。`,
    danger: false,
  },
};

/** Moves focus to the element named on the last render, once it is on the page. */
function useFocusAfterRender() {
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (!next.current) return;
    document.getElementById(next.current)?.focus();
    next.current = null;
  });
  return (id: string) => {
    next.current = id;
  };
}

/**
 * The confirmation step every account change goes through: what will happen,
 * the reason that goes into the record, and nothing is sent before the press.
 */
export function ReasonConfirm({
  id,
  title,
  consequence,
  confirmLabel,
  danger = false,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  id: string;
  title: string;
  consequence: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  error: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const length = reason.trim().length;
  const problem =
    length < 5 ? '請寫下理由，至少 5 個字。' : length > 1000 ? '理由最多 1000 個字。' : '';
  return (
    <form
      className={styles.confirmForm}
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (problem) {
          setTried(true);
          field.current?.focus();
          return;
        }
        onConfirm(reason.trim());
      }}
    >
      <h4 id={`${id}-title`}>{title}</h4>
      <p>{consequence}</p>
      <Textarea
        ref={field}
        id={`${id}-reason`}
        label="理由"
        rows={3}
        maxLength={1000}
        value={reason}
        disabled={busy}
        error={tried && problem ? problem : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={busy}>
          {busy ? '處理中…' : confirmLabel}
        </Button>
        <Button type="button" disabled={busy} onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  );
}

/** A saved link to a section the deployed API cannot do yet. */
export function SectionNotOffered({
  title,
  onOverview,
}: {
  title: string;
  onOverview: () => void;
}) {
  const answered = useOpsCapabilitiesAnswered();
  if (!answered)
    return (
      <p role="status" className={common.loading}>
        正在讀取…
      </p>
    );
  return (
    <section className={common.stateCard}>
      <h2>{title}</h2>
      <div className={common.actions}>
        <Button onClick={onOverview}>回營運總覽</Button>
      </div>
    </section>
  );
}

function accountNotes(account: PlatformAccount, action: AccountAction): string | undefined {
  if (action === 'suspend' && account.isPlatformOperator)
    return '這個帳號是平台管理員，要先移除管理員身分，才能停用。';
  return undefined;
}

/**
 * Find one person by their full address or account id and act on that account.
 * Each page says which actions it offers; the API's capabilities narrow them.
 */
export function AccountLookup({
  context,
  suspended,
  offer,
  idPrefix,
  onGranted,
}: {
  context: string;
  suspended: boolean;
  offer: readonly AccountAction[];
  /** Keeps element ids apart when two lookups share a page. */
  idPrefix: string;
  onGranted?: () => void;
}) {
  const capabilities = useOpsCapabilities();
  const searchField = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [path, setPath] = useState<string | null>(null);
  const lookup = useAdminResource(path, context, parseAccountLookup, !suspended);
  const mutation = useAdminMutation(context, !suspended);
  // What a change answered, newer than the lookup until the next lookup lands.
  const [changed, setChanged] = useState<{
    base: PlatformAccount[] | undefined;
    byId: Record<string, Partial<PlatformAccount>>;
  }>({ base: undefined, byId: {} });
  const [confirming, setConfirming] = useState<{ id: string; action: AccountAction } | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [responseError, setResponseError] = useState('');
  const [done, setDone] = useState<{ id: string; message: string } | null>(null);
  const focusAfterRender = useFocusAfterRender();

  // While the same lookup is read again, or after that read failed, the card
  // still shows the last answer but nothing on it can be acted on.
  const stale = lookup.loading || !!lookup.error;
  const accounts = lookup.value?.map((account) =>
    changed.base === lookup.value
      ? { ...account, ...changed.byId[account.platformAccountId] }
      : account,
  );

  function search() {
    const query = accountLookupQuery(text);
    if (!query) {
      setFieldError('請填完整的信箱或帳號代號。');
      searchField.current?.focus();
      return;
    }
    setFieldError('');
    setConfirming(null);
    setDone(null);
    setResponseError('');
    const next = accountLookupPath(query);
    if (next === path) lookup.reload();
    else setPath(next);
  }

  function actionsFor(account: PlatformAccount): AccountAction[] {
    // Closed by its owner: nothing here can change it.
    if (account.state === 'deleted') return [];
    const suspension = capabilities.has('account-suspension');
    return (['suspend', 'reinstate', 'grant'] as const).filter((action) => {
      if (!offer.includes(action)) return false;
      if (action === 'suspend') return suspension && account.state === 'active' && !account.isSelf;
      if (action === 'reinstate') return suspension && account.state === 'suspended';
      return (
        capabilities.has('platform-operators') &&
        account.state === 'active' &&
        !account.isPlatformOperator
      );
    });
  }

  function open(account: PlatformAccount, action: AccountAction) {
    if (stale) return;
    setConfirming({ id: account.platformAccountId, action });
    setAttempted(false);
    setResponseError('');
    setDone(null);
  }

  async function confirm(account: PlatformAccount, action: AccountAction, reason: string) {
    if (stale) return;
    const id = account.platformAccountId;
    const base = lookup.value;
    setAttempted(true);
    setResponseError('');
    const result = await mutation.run(
      action === 'grant' ? 'operators' : accountChangePath(id, action),
      action === 'grant' ? { platformAccountId: id, reason } : { reason },
    );
    if (result === undefined) return;
    let patch: Partial<PlatformAccount>;
    try {
      if (action === 'grant') {
        if (parseOperatorChange(result, id) !== 'active') throw new Error('unexpected state');
        patch = { isPlatformOperator: true };
      } else {
        const state = parseAccountSuspension(result, id);
        if (state !== (action === 'suspend' ? 'suspended' : 'active'))
          throw new Error('unexpected state');
        patch = { state };
      }
    } catch {
      setResponseError('無法確認結果，請重新查詢這個帳號。');
      return;
    }
    setChanged((previous) => {
      const kept = previous.base === base ? previous.byId : {};
      return { base, byId: { ...kept, [id]: { ...kept[id], ...patch } } };
    });
    setConfirming(null);
    setAttempted(false);
    setDone({ id, message: actionCopy[action].done(account.displayName) });
    focusAfterRender(`${idPrefix}-${id}-done`);
    if (action === 'grant') onGranted?.();
  }

  return (
    <div className={styles.stack}>
      <form
        role="search"
        aria-label="查詢帳號"
        className={styles.filterRow}
        onSubmit={(event) => {
          event.preventDefault();
          search();
        }}
      >
        <Input
          ref={searchField}
          id={`${idPrefix}-query`}
          label="信箱或帳號代號"
          type="search"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          maxLength={320}
          placeholder="name@example.com 或 pa_…"
          value={text}
          error={fieldError || undefined}
          disabled={suspended}
          onChange={(event) => {
            setText(event.target.value);
            setFieldError('');
          }}
        />
        <Button type="submit" disabled={suspended || lookup.loading}>
          查詢
        </Button>
      </form>

      {lookup.loading && <p role="status">正在查詢…</p>}
      {lookup.error && (
        <p role="alert" className={styles.error}>
          {lookup.error}
        </p>
      )}
      {accounts && !lookup.loading && !lookup.error && (
        <p role="status">
          {accounts.length ? `找到 ${accounts.length} 個帳號` : '找不到這個帳號。'}
        </p>
      )}

      {!!accounts?.length && (
        <ul className={styles.resultList} aria-label="查詢結果">
          {accounts.map((account) => {
            const key = `${idPrefix}-${account.platformAccountId}`;
            const pending = confirming?.id === account.platformAccountId ? confirming.action : null;
            const actions = actionsFor(account);
            return (
              <li key={account.platformAccountId} aria-labelledby={`${key}-name`}>
                <div className={styles.resultMain}>
                  <strong id={`${key}-name`}>
                    {account.displayName}
                    {account.isSelf ? '（你）' : ''}
                  </strong>
                  <div className={styles.rowActions}>
                    <span
                      className={styles.badge}
                      data-state={account.state === 'deleted' ? 'closed' : account.state}
                    >
                      {accountStateLabels[account.state]}
                    </span>
                    {account.isPlatformOperator && <span className={styles.badge}>平台管理員</span>}
                  </div>
                </div>
                <dl className={styles.facts}>
                  <div>
                    <dt>信箱</dt>
                    <dd>{account.email ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>帳號代號</dt>
                    <dd>{account.platformAccountId}</dd>
                  </div>
                  <div>
                    <dt>登入方式</dt>
                    <dd>
                      {account.signInMethods.length
                        ? account.signInMethods
                            .map((method) => signInMethodLabels[method] ?? method)
                            .join('、')
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>學校身分</dt>
                    <dd>
                      {account.schoolRoles.length ? (
                        <ul className={styles.compactList}>
                          {account.schoolRoles.map((role) => (
                            <li key={`${role.tenantId}:${role.role}`}>
                              {role.schoolName} · {inviteRoleLabels[role.role]} ·{' '}
                              {schoolRoleStateLabels[role.state]}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                </dl>
                {done?.id === account.platformAccountId && (
                  <p id={`${key}-done`} tabIndex={-1} role="status" className={styles.success}>
                    {done.message}
                  </p>
                )}
                {pending && !stale ? (
                  <ReasonConfirm
                    key={pending}
                    id={`${key}-${pending}`}
                    title={actionCopy[pending].title(account.displayName)}
                    consequence={actionCopy[pending].consequence}
                    confirmLabel={actionCopy[pending].confirm}
                    danger={actionCopy[pending].danger}
                    busy={mutation.busy}
                    error={attempted ? mutation.error || responseError : ''}
                    onConfirm={(reason) => void confirm(account, pending, reason)}
                    onCancel={() => {
                      setConfirming(null);
                      setAttempted(false);
                      focusAfterRender(`${key}-${pending}-open`);
                    }}
                  />
                ) : (
                  actions.length > 0 && (
                    <div className={styles.rowActions}>
                      {actions.map((action) => {
                        const blocked = accountNotes(account, action);
                        return (
                          <span key={action}>
                            <Button
                              id={`${key}-${action}-open`}
                              size="sm"
                              disabled={suspended || mutation.busy || stale || !!blocked}
                              aria-describedby={blocked ? `${key}-${action}-blocked` : undefined}
                              onClick={() => open(account, action)}
                            >
                              {actionCopy[action].label}
                            </Button>
                            {blocked && (
                              <span id={`${key}-${action}-blocked`} className={styles.srOnly}>
                                {blocked}
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** 帳號: look up one person and suspend, reinstate or make them a platform admin. */
export function AdminAccounts({
  context,
  suspended,
  onOverview,
}: {
  context: string;
  suspended: boolean;
  onOverview: () => void;
}) {
  const capabilities = useOpsCapabilities();
  if (!capabilities.has('account-lookup'))
    return <SectionNotOffered title="帳號查詢尚未開通" onOverview={onOverview} />;
  return (
    <section className={styles.panel} aria-labelledby="accounts-heading">
      <div className={styles.stack}>
        <h2 id="accounts-heading">查詢帳號</h2>
        <AccountLookup
          context={context}
          suspended={suspended}
          idPrefix="account"
          offer={['suspend', 'reinstate', 'grant']}
        />
      </div>
    </section>
  );
}
