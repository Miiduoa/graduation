'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { adminLoginHref, currentPageReturnPath } from '@/features/platform/constants';
import { adminFetch, type PlatformResponse } from '@/features/platform/platformFetch';
import { useActiveRequest } from '@/features/platform/useActiveRequest';
import { SCHOOL_ADMIN_PATH } from '@/lib/schoolRoles';
import {
  inviteDay,
  inviteRoleLabels,
  PendingSchoolInvites,
  useSchoolInvites,
  type SchoolInvitesDoor,
  type SchoolInvitesState,
} from './AdminSchoolInvites';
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

const ACCOUNT_NOT_FOUND = 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND';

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

type PeopleEditorProps = {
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
};

export function AdminSchoolPeople({
  context,
  invitesDoor,
  ...props
}: PeopleEditorProps & {
  /**
   * Set when the API can hold a role for someone who has not signed in yet.
   * Must be a stable object.
   */
  invitesDoor?: SchoolInvitesDoor;
  /** The signed-in session the held-role list is read with. */
  context?: string;
}) {
  const invites = useSchoolInvites(
    props.tenantId === 'campus-demo' || !context ? undefined : invitesDoor,
    props.tenantId,
    context ?? '',
    !props.disabled,
  );
  return <SchoolPeopleEditor {...props} invites={invites} />;
}

/** The school dashboard and editor share a single tenant-scoped invitation list. */
export function SchoolPeopleEditor({
  transport,
  invites,
  tenantId,
  schoolName,
  people,
  canEdit,
  lockedHint,
  disabled,
  showSignInGuide = true,
  onChanged,
  onDraftChange,
}: PeopleEditorProps & { invites: SchoolInvitesState }) {
  const parsePeople = useMemo(() => createPeopleParser(tenantId), [tenantId]);
  const accountInput = useRef<HTMLInputElement>(null);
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
  // The address that has no account yet, waiting for the choice to hold a role for it.
  const [offer, setOffer] = useState<{ email: string; role: Role } | null>(null);
  const dirty = Boolean(account.trim()) || busy || invites.busy;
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
  const [filters, setFilters] = useState({ query: '', role: '', state: '' });
  function filterPeople(next: Partial<typeof filters>) {
    setConfirming(null);
    setFilters({ ...filters, ...next });
  }
  const query = filters.query.trim().toLowerCase();
  const matching = (data?.people ?? []).filter(
    (person) =>
      (!filters.role || person.role === filters.role) &&
      (!filters.state || person.state === filters.state) &&
      (!query ||
        [person.displayName, person.email, person.personId].some((field) =>
          field?.toLowerCase().includes(query),
        )),
  );
  const activeAdmins = data?.roleAdmins.length ?? 0;
  const ready = listReady && canEdit && !disabled && !demo;
  const effectiveRole: Role = hasRoleAdmin ? role : 'school_admin';

  function run(
    signature: string,
    send: (idempotencyKey: string) => Promise<PlatformResponse>,
    fallback: string,
    done: () => void,
    /** Returns true when the refusal was turned into a next step instead of an error. */
    refused?: (result: PlatformResponse) => boolean,
  ) {
    const isCurrent = captureRequest();
    if (!isCurrent() || mutationPending.current || !ready || invites.busy) return;
    mutationPending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setOffer(null);
    const idempotencyKey = retryKeys.current.get(signature) ?? `web-people-${crypto.randomUUID()}`;
    retryKeys.current.set(signature, idempotencyKey);
    void send(idempotencyKey)
      .then((result) => {
        if (!isCurrent()) return;
        if (result.status === 401) {
          window.location.replace(transport.signInHref());
          return;
        }
        if (!result.ok) {
          if (refused?.(result)) {
            retryKeys.current.delete(signature);
            return;
          }
          throw failure(result, fallback);
        }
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
      (result) => {
        // Nobody has signed in with this address yet: offer to hold the role for them.
        if (
          !invites.available ||
          !body.email ||
          result.status !== 404 ||
          result.body.error !== ACCOUNT_NOT_FOUND
        )
          return false;
        setOffer({ email: trimmed, role: effectiveRole });
        return true;
      },
    );
  }

  function hold() {
    if (!offer || !ready || busy || invites.busy) return;
    setError('');
    setNotice('');
    void invites.hold(offer.email, offer.role).then((updated) => {
      if (!updated) return;
      const held = updated.invites.find(
        (invite) => invite.email.toLowerCase() === offer.email.toLowerCase(),
      );
      setOffer(null);
      setAccount('');
      setRole('school_staff');
      setNotice(
        `已保留 ${offer.email} 的${inviteRoleLabels[offer.role]}身分。${
          held
            ? `對方在 ${inviteDay(held.expiresAt)} 前第一次用這個 Google 帳號登入就會自動生效`
            : '對方第一次用這個 Google 帳號登入就會自動生效'
        }；請把登入方式告訴對方。`,
      );
    });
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
        {ready && (
          <Button
            size="sm"
            variant="primary"
            disabled={busy || invites.busy}
            onClick={() => accountInput.current?.focus()}
          >
            邀請成員
          </Button>
        )}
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

      {error || invites.error ? (
        <p role="alert" className={styles.error}>
          {error || invites.error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className={styles.success}>
          {notice}
        </p>
      ) : null}

      {listVisible && data.people.length > 0 && (
        <div role="search" aria-label="成員與權限" className={styles.filterRow}>
          <Input
            label="搜尋成員"
            type="search"
            autoComplete="off"
            placeholder="姓名、信箱或帳號"
            value={filters.query}
            onChange={(event) => filterPeople({ query: event.target.value })}
          />
          <Select
            label="成員身分"
            value={filters.role}
            onChange={(event) => filterPeople({ role: event.target.value })}
            options={[
              { value: '', label: '所有身分' },
              { value: 'school_admin', label: '管理員' },
              { value: 'school_staff', label: '職員' },
            ]}
          />
          <Select
            label="成員狀態"
            value={filters.state}
            onChange={(event) => filterPeople({ state: event.target.value })}
            options={[
              { value: '', label: '所有狀態' },
              { value: 'active', label: '使用中' },
              { value: 'suspended', label: '已停用' },
              { value: 'revoked', label: '已移除' },
            ]}
          />
          {(filters.query || filters.role || filters.state) && (
            <Button
              variant="ghost"
              onClick={() => filterPeople({ query: '', role: '', state: '' })}
            >
              清除成員篩選
            </Button>
          )}
        </div>
      )}
      {listVisible &&
        (data.people.length === 0 ? (
          <p className={styles.muted}>目前沒有任何校方人員。</p>
        ) : matching.length === 0 ? (
          <p role="status">找不到符合條件的成員。</p>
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
                {matching.map((person) => {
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

      <PendingSchoolInvites
        state={invites}
        ready={ready && !busy}
        onCancelled={(email) => {
          setError('');
          setNotice(`已取消保留 ${email} 的身分。`);
        }}
      />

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
            ref={accountInput}
            label="對方的 Google 登入信箱"
            type="text"
            inputMode="email"
            autoComplete="off"
            value={account}
            onChange={(event) => {
              setAccount(event.target.value);
              setOffer(null);
            }}
            required
            maxLength={200}
            disabled={busy || invites.busy || !ready}
            hint={
              invites.available
                ? '對方還沒登入過也可以：系統會問你要不要先保留身分，等對方第一次登入後生效。'
                : '對方必須先用這個 Google 帳號登入過一次，系統才找得到。'
            }
          />
          <Select
            label="角色"
            value={effectiveRole}
            disabled={busy || invites.busy || !ready}
            onChange={(event) => {
              setRole(event.target.value as Role);
              setOffer(null);
            }}
            hint={hasRoleAdmin ? undefined : '第一位人員必須是學校管理員。'}
            options={[
              ...(hasRoleAdmin ? [{ value: 'school_staff', label: '學校職員' }] : []),
              { value: 'school_admin', label: '學校管理員' },
            ]}
          />
        </div>
        {offer ? (
          <div role="alert" className={styles.notice}>
            <p>
              <strong>{offer.email}</strong> 還沒有登入過 nuni，所以現在不能直接新增。
            </p>
            <p>
              {`可以先保留這個${inviteRoleLabels[offer.role]}身分，對方第一次用這個 Google 帳號登入時自動生效。請再確認信箱沒有打錯，因為身分會交給用這個信箱登入的人。`}
            </p>
            <div className={styles.actions}>
              <Button
                type="button"
                variant="primary"
                disabled={busy || invites.busy || !ready}
                onClick={hold}
              >
                {invites.busy ? '處理中…' : '保留身分，等對方登入'}
              </Button>
              <Button type="button" disabled={invites.busy} onClick={() => setOffer(null)}>
                先不要
              </Button>
            </div>
          </div>
        ) : (
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || invites.busy || !ready || !account.trim()}
            >
              {busy ? '處理中…' : '新增人員'}
            </Button>
          </div>
        )}
      </form>

      {showSignInGuide && (
        <aside className={styles.signInGuide} aria-labelledby="school-signin-heading">
          <h4 id="school-signin-heading">校方人員怎麼登入</h4>
          <ol>
            {invites.available ? (
              <>
                <li>
                  在上方填入對方的 Google
                  信箱，指定為學校管理員或學校職員。對方還沒登入過時，可以先保留身分。
                </li>
                <li>
                  請對方到 nuni 登入頁（<code>/login</code>），用同一個 Google
                  帳號登入。保留的身分會在登入時生效。
                </li>
              </>
            ) : (
              <>
                <li>
                  請對方先到 nuni 登入頁（<code>/login</code>），用自己的 Google 帳號登入一次。
                </li>
                <li>在上方填入同一個 Google 信箱，指定為學校管理員或學校職員。</li>
              </>
            )}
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
