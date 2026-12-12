'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminError, adminRequest, type ManagementRequester } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseSchoolInvites, type SchoolInvite, type SchoolInvites } from './operationsApi';
import styles from './Admin.module.css';

/**
 * How one page reaches the held-role list. Platform operators and a school's
 * own administrator use different doors for the same list.
 */
export type SchoolInvitesDoor = {
  /** Must be a stable function. */
  request: ManagementRequester;
  listPath: string;
  invitePath: string;
  revokePath: (inviteId: string) => string;
  /** Fields every cancellation carries; the school door names its school in the body. */
  revokeInput: Record<string, unknown>;
};

export function operatorInvitesDoor(tenantId: string): SchoolInvitesDoor {
  const school = encodeURIComponent(tenantId);
  return {
    request: adminRequest,
    listPath: `school-invites?tenantId=${school}`,
    invitePath: 'school-invites',
    revokePath: (inviteId) => `school-invites/${school}/${encodeURIComponent(inviteId)}/revoke`,
    revokeInput: {},
  };
}

export const inviteRoleLabels: Record<SchoolInvite['role'], string> = {
  school_admin: '學校管理員',
  school_staff: '學校職員',
};

export function inviteDay(value: string): string {
  return new Date(value).toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Roles held for people who have not signed in yet. Without a door (the API
 * cannot hold a role) nothing is read and nothing is offered.
 */
export function useSchoolInvites(
  door: SchoolInvitesDoor | undefined,
  tenantId: string,
  context: string,
  enabled: boolean,
) {
  const parse = useCallback((value: unknown) => parseSchoolInvites(value, tenantId), [tenantId]);
  const resource = useAdminResource(
    door ? door.listPath : null,
    context,
    parse,
    enabled,
    door?.request,
  );
  const mutation = useAdminMutation(context, enabled && !!door, door?.request);
  // What the last change answered, newer than the list until its reload lands.
  const [saved, setSaved] = useState<{ base: unknown; value: SchoolInvites } | null>(null);
  const [responseError, setResponseError] = useState('');
  const value = saved && saved.base === resource.value ? saved.value : resource.value;

  async function write(
    path: string,
    input: Record<string, unknown>,
  ): Promise<SchoolInvites | undefined> {
    setResponseError('');
    const result = await mutation.run(path, input);
    if (result === undefined) return undefined;
    try {
      const updated = parse(result);
      setSaved({ base: resource.value, value: updated });
      return updated;
    } catch (failure) {
      setResponseError(adminError(failure));
      resource.reload();
      return undefined;
    }
  }

  return {
    available: !!door,
    invites: value?.invites ?? [],
    loading: resource.loading,
    readError: resource.error,
    reload: resource.reload,
    busy: mutation.busy,
    error: mutation.error || responseError,
    hold: (email: string, role: SchoolInvite['role']) =>
      door ? write(door.invitePath, { tenantId, email, role }) : Promise.resolve(undefined),
    cancel: (inviteId: string) =>
      door ? write(door.revokePath(inviteId), door.revokeInput) : Promise.resolve(undefined),
  };
}

export type SchoolInvitesState = ReturnType<typeof useSchoolInvites>;

/** The people whose role is waiting for their first sign-in. */
export function PendingSchoolInvites({
  state,
  ready,
  onCancelled,
}: {
  state: SchoolInvitesState;
  /** The page allows changes right now. */
  ready: boolean;
  onCancelled: (email: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  if (!state.available) return null;
  if (state.readError)
    return (
      <div className={styles.actions}>
        <p role="alert" className={styles.error}>
          目前讀不到等待登入的名單。
        </p>
        <Button size="sm" onClick={state.reload}>
          重新讀取等待登入的名單
        </Button>
      </div>
    );
  if (state.invites.length === 0) return null;
  return (
    <div id="school-invites" tabIndex={-1} aria-labelledby="school-invites-heading" role="group">
      <h4 id="school-invites-heading">等待對方第一次登入</h4>
      <p className={styles.muted}>
        下列信箱的身分已經保留。對方用這個 Google 帳號登入後自動生效，並出現在上方名單。
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">登入信箱</th>
              <th scope="col">角色</th>
              <th scope="col">保留到</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {state.invites.map((invite) => (
              <tr key={invite.inviteId} id={'school-invite-' + invite.inviteId} tabIndex={-1}>
                <td>{invite.email}</td>
                <td>{inviteRoleLabels[invite.role]}</td>
                <td>{inviteDay(invite.expiresAt)}</td>
                <td>
                  {confirming === invite.inviteId ? (
                    <div className={styles.rowActions}>
                      <span>確定不再保留 {invite.email} 的身分？</span>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={state.busy || !ready}
                        onClick={() =>
                          void state.cancel(invite.inviteId).then((updated) => {
                            if (!updated) return;
                            setConfirming(null);
                            onCancelled(invite.email);
                          })
                        }
                      >
                        確定取消保留
                      </Button>
                      <Button size="sm" disabled={state.busy} onClick={() => setConfirming(null)}>
                        先不要
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={state.busy || !ready}
                      aria-label={`取消保留${invite.email}`}
                      onClick={() => setConfirming(invite.inviteId)}
                    >
                      取消保留
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
