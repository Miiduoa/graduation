'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { adminLoginHref, currentPageReturnPath } from '@/features/platform/constants';
import { adminFetch, type PlatformResponse } from '@/features/platform/platformFetch';
import { useActiveRequest } from '@/features/platform/useActiveRequest';
import { SCHOOL_ADMIN_PATH } from '@/lib/schoolRoles';
import { adminError } from './api';
import { createPeopleParser, type OversightPeople, type OversightPerson } from './oversightApi';
import styles from './Admin.module.css';

export type SchoolPeopleResource = {
  value?: OversightPeople;
  loading: boolean;
  error?: string;
  reload: () => void;
};

type Role = 'school_admin' | 'school_staff';
export type SchoolPersonAction = 'role' | 'suspend' | 'revoke' | 'restore';

/**
 * How this section reaches the server. Platform operators and a school's own
 * administrator manage the same list through different doors.
 */
export type SchoolPeopleTransport = {
  bind: (input: Record<string, unknown>) => Promise<PlatformResponse>;
  act: (
    personId: string,
    action: SchoolPersonAction,
    input: Record<string, unknown>,
  ) => Promise<PlatformResponse>;
  /** Where to send the browser when the session has ended. */
  signInHref: () => string;
};

export function operatorPeopleTransport(tenantId: string, context: string): SchoolPeopleTransport {
  return {
    bind: (input) => adminFetch('people/bind', 'POST', { ...input, tenantId }, context),
    act: (personId, action, input) =>
      adminFetch(
        `people/${encodeURIComponent(tenantId)}/${encodeURIComponent(personId)}/${action}`,
        'POST',
        input,
        context,
      ),
    signInHref: () => adminLoginHref(currentPageReturnPath('/admin')),
  };
}

/** The page a school's own administrator signs in to. */
export { SCHOOL_ADMIN_PATH };
const ACTIONABLE_PERSON = /^[A-Za-z0-9_-]{1,80}$/;

function failure(result: PlatformResponse, fallback: string): Error {
  const code = typeof result.body.error === 'string' ? result.body.error : '';
  const message = adminError(new NuniError(result.status, code || 'REQUEST_FAILED'));
  // A generic network sentence hides what went wrong with this particular action.
  return new Error(message === adminError(null) ? fallback : message);
}

const actionCopy: Record<
  'promote' | 'demote' | 'suspend' | 'revoke' | 'restore',
  { label: string; done: (name: string) => string }
> = {
  promote: { label: '設為管理員', done: (name) => `${name}現在是學校管理員。` },
  demote: { label: '改為職員', done: (name) => `${name}現在是學校職員。` },
  suspend: { label: '停用', done: (name) => `已停用${name}，對方暫時不能使用校方功能。` },
  revoke: { label: '移除', done: (name) => `已移除${name}的校方身分。` },
  restore: { label: '恢復', done: (name) => `已恢復${name}的校方身分。` },
};
type RowAction = keyof typeof actionCopy;

/**
 * The people who run one school: who they are, what each can do, and how a
 * newly added person signs in. The page that hosts this owns the list and the
 * editing lock, so this section never has to ask which school it is working on.
 */
export function AdminSchoolPeople({
  transport,
  tenantId,
  schoolName,
  people,
  canEdit,
  lockedHint,
  disabled,
  showSignInGuide = true,
  onChanged,
  onDraftChange,
}: {
  transport: SchoolPeopleTransport;
  tenantId: string;
  schoolName: string;
  people: SchoolPeopleResource;
  /** False while the school page has not unlocked editing (an open school without proxy). */
  canEdit: boolean;
  lockedHint?: string;
  /** The school page is busy or revalidating the session. */
  disabled: boolean;
  /** Operators need to tell the other person how to sign in; the person themself does not. */
  showSignInGuide?: boolean;
  onChanged: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const parsePeople = useMemo(() => createPeopleParser(tenantId), [tenantId]);
  const [account, setAccount] = useState('');
  const [role, setRole] = useState<Role>('school_staff');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<{ personId: string; action: RowAction } | null>(
    null,
  );
  // A write's response is newer than the list it was made from, until the reload lands.
  const [latest, setLatest] = useState<{
    base: OversightPeople | undefined;
    value: OversightPeople;
  } | null>(null);
  const captureRequest = useActiveRequest();
  const mutationPending = useRef(false);
  const retryKeys = useRef(new Map<string, string>());
  const demo = tenantId === 'campus-demo';
  const dirty = Boolean(account.trim()) || busy;
  useEffect(() => {
    onDraftChange?.(dirty);
  }, [dirty, onDraftChange]);
  useEffect(() => () => onDraftChange?.(false), [onDraftChange]);
  const listed = people.value;
  const data = latest && latest.base === listed ? latest.value : listed;
  // While the list refreshes after a change, keep it on screen but not editable.
  const listVisible = !people.error && !!data;
  const listReady = listVisible && !people.loading;
  const hasRoleAdmin = data?.hasRoleAdmin ?? false;
  const activeAdmins = data?.roleAdmins.length ?? 0;
  const ready = listReady && canEdit && !disabled && !demo;
  const effectiveRole: Role = hasRoleAdmin ? role : 'school_admin';

  function run(
    signature: string,
    send: (idempotencyKey: string) => Promise<PlatformResponse>,
    fallback: string,
    done: () => void,
  ) {
    const isCurrent = captureRequest();
    if (!isCurrent() || mutationPending.current || !ready) return;
    mutationPending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const idempotencyKey = retryKeys.current.get(signature) ?? `web-people-${crypto.randomUUID()}`;
    retryKeys.current.set(signature, idempotencyKey);
    void send(idempotencyKey)
      .then((result) => {
        if (!isCurrent()) return;
        if (result.status === 401) {
          window.location.replace(transport.signInHref());
          return;
        }
        if (!result.ok) throw failure(result, fallback);
        try {
          setLatest({ base: listed, value: parsePeople(result.body) });
        } catch {
          throw new Error('無法確認操作結果，請重新讀取人員名單。');
        }
        retryKeys.current.delete(signature);
        done();
        onChanged();
      })
      .catch((problem: Error) => {
        if (isCurrent()) setError(problem.message);
      })
      .finally(() => {
        if (isCurrent()) {
          mutationPending.current = false;
          setBusy(false);
        }
      });
  }

  function submit() {
    const trimmed = account.trim();
    if (!trimmed || trimmed.length > 200) return;
    const body: Record<string, unknown> = { role: effectiveRole };
    if (trimmed.includes('@')) body.email = trimmed;
    else body.personId = trimmed;
    run(
      JSON.stringify(['bind', tenantId, trimmed, effectiveRole]),
      (idempotencyKey) => transport.bind({ ...body, idempotencyKey }),
      '新增人員沒有完成，請稍後再試。',
      () => {
        setAccount('');
        setRole('school_staff');
        setNotice(
          effectiveRole === 'school_admin'
            ? `已將這個帳號設為${schoolName}的學校管理員。`
            : `已將這個帳號加入${schoolName}的學校職員。`,
        );
      },
    );
  }

  function act(person: OversightPerson, action: RowAction) {
    const upstream: SchoolPersonAction =
      action === 'promote' || action === 'demote' ? 'role' : action;
    const input: Record<string, unknown> =
      upstream === 'role' ? { role: action === 'promote' ? 'school_admin' : 'school_staff' } : {};
    run(
      JSON.stringify([action, tenantId, person.personId]),
      (idempotencyKey) => transport.act(person.personId, upstream, { ...input, idempotencyKey }),
      '這項操作沒有完成，請稍後再試。',
      () => {
        setConfirming(null);
        setNotice(actionCopy[action].done(person.displayName));
      },
    );
  }

  function rowActions(person: OversightPerson): RowAction[] {
    if (person.state === 'revoked') return ['restore'];
    if (person.state === 'suspended') return ['restore', 'revoke'];
    return person.role === 'school_admin' ? ['demote', 'suspend'] : ['promote', 'suspend'];
  }

  async function copySignInLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${SCHOOL_ADMIN_PATH}`);
      setCopied(true);
    } catch {
      setCopied(false);
      setError(`無法自動複製，請手動複製網址：${window.location.origin}${SCHOOL_ADMIN_PATH}`);
    }
  }

  return (
    <section className={styles.hubSection} aria-labelledby="school-people-heading">
      <div className={styles.toolbar}>
        <div className={styles.sectionIntro}>
          <h3 id="school-people-heading">校方人員</h3>
          <p className={styles.muted}>
            學校管理員可以自己新增、停用或移除這所學校的校方人員；學校職員沒有管理權限。
          </p>
        </div>
        <Button size="sm" disabled={people.loading || busy} onClick={people.reload}>
          重新讀取名單
        </Button>
      </div>

      {people.loading && !listVisible && <p role="status">正在讀取校方人員…</p>}
      {people.error && (
        <p role="alert" className={styles.error}>
          {people.error}
        </p>
      )}

      {listVisible && !hasRoleAdmin && (
        <p role="status" className={styles.error}>
          {data?.tenantState === 'provisioned'
            ? '這所學校還沒有學校管理員。請在下方新增第一位管理員，之後才能開通。'
            : '這所學校目前沒有學校管理員。請在下方新增一位管理員，校方才能自己管理人員。'}
        </p>
      )}

      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className={styles.success}>
          {notice}
        </p>
      ) : null}

      {listVisible &&
        (data.people.length === 0 ? (
          <p className={styles.muted}>目前沒有任何校方人員。</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">姓名</th>
                  <th scope="col">登入信箱</th>
                  <th scope="col">角色</th>
                  <th scope="col">狀態</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {data.people.map((person) => {
                  const lastAdmin =
                    person.role === 'school_admin' &&
                    person.state === 'active' &&
                    activeAdmins <= 1;
                  const actionable = ACTIONABLE_PERSON.test(person.personId);
                  const pending = confirming?.personId === person.personId ? confirming : null;
                  return (
                    <tr key={person.personId}>
                      <td>{person.displayName}</td>
                      <td>{person.email || '—'}</td>
                      <td>{person.roleLabel}</td>
                      <td>
                        <span className={styles.badge} data-state={person.state}>
                          {person.stateLabel}
                        </span>
                      </td>
                      <td>
                        {!actionable ? (
                          <span className={styles.muted}>—</span>
                        ) : pending ? (
                          <div className={styles.rowActions}>
                            <span>
                              確定要{actionCopy[pending.action].label}
                              {person.displayName}？
                            </span>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy || !ready}
                              onClick={() => act(person, pending.action)}
                            >
                              確定{actionCopy[pending.action].label}
                            </Button>
                            <Button size="sm" disabled={busy} onClick={() => setConfirming(null)}>
                              取消
                            </Button>
                          </div>
                        ) : (
                          <div className={styles.rowActions}>
                            {rowActions(person).map((action) => {
                              const blocked =
                                lastAdmin && (action === 'demote' || action === 'suspend');
                              return (
                                <Button
                                  key={action}
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy || !ready || blocked}
                                  title={blocked ? '至少要保留一位學校管理員' : undefined}
                                  aria-label={`${actionCopy[action].label}${person.displayName}`}
                                  onClick={() =>
                                    action === 'suspend' || action === 'revoke'
                                      ? setConfirming({ personId: person.personId, action })
                                      : act(person, action)
                                  }
                                >
                                  {actionCopy[action].label}
                                </Button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      {listVisible && activeAdmins === 1 && data.people.length > 0 && (
        <p className={styles.muted}>
          目前只有一位學校管理員。要更換管理員，請先新增或指定另一位，再調整原本那位。
        </p>
      )}

      <form
        aria-label="新增校方人員"
        className={styles.addPerson}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h4>新增校方人員</h4>
        {demo ? (
          <p className={styles.notice}>示範學校不開放調整校方人員。</p>
        ) : !canEdit && lockedHint ? (
          <p className={styles.notice}>{lockedHint}</p>
        ) : null}
        <div className={styles.addPersonFields}>
          <Input
            label="對方的 Google 登入信箱"
            type="text"
            inputMode="email"
            autoComplete="off"
            value={account}
            onChange={(event) => setAccount(event.target.value)}
            required
            maxLength={200}
            disabled={busy || !ready}
            hint="對方必須先用這個 Google 帳號登入過一次，系統才找得到。"
          />
          <Select
            label="角色"
            value={effectiveRole}
            disabled={busy || !ready}
            onChange={(event) => setRole(event.target.value as Role)}
            hint={hasRoleAdmin ? undefined : '第一位人員必須是學校管理員。'}
            options={[
              ...(hasRoleAdmin ? [{ value: 'school_staff', label: '學校職員' }] : []),
              { value: 'school_admin', label: '學校管理員' },
            ]}
          />
        </div>
        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={busy || !ready || !account.trim()}>
            {busy ? '處理中…' : '新增人員'}
          </Button>
        </div>
      </form>

      {showSignInGuide && (
        <aside className={styles.signInGuide} aria-labelledby="school-signin-heading">
          <h4 id="school-signin-heading">校方人員怎麼登入</h4>
          <ol>
            <li>
              請對方先到 nuni 登入頁（<code>/login</code>），用自己的 Google 帳號登入一次。
            </li>
            <li>在上方填入同一個 Google 信箱，指定為學校管理員或學校職員。</li>
            <li>
              學校管理員之後到學校管理頁（<code>{SCHOOL_ADMIN_PATH}</code>
              ），用同一個 Google 帳號登入，就能自己管理校方人員。不需要另外設定密碼。
            </li>
          </ol>
          <div className={styles.actions}>
            <Button size="sm" onClick={() => void copySignInLink()}>
              複製學校管理頁網址
            </Button>
            {copied && (
              <span role="status" className={styles.muted}>
                已複製，可以直接貼給對方。
              </span>
            )}
          </div>
        </aside>
      )}
    </section>
  );
}
