import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { parseOpsCapabilities, type OpsCapability } from '@/lib/opsCapabilities';

export type { OpsCapability };

/** What the deployed API says it can do. Reading it never fails the page. */
export type OpsCapabilities = ReadonlySet<OpsCapability>;
export const NO_CAPABILITIES: OpsCapabilities = new Set<OpsCapability>();

export function parseCapabilitySet(value: unknown): OpsCapabilities {
  return new Set(parseOpsCapabilities(value));
}

/** Whether one school takes store applications, and what a store would choose from. */
export type MerchantOnboarding = {
  tenantId: string;
  open: boolean;
  note: string;
  campuses: Array<{ id: string; name: string }>;
};

function invalid(): never {
  throw new NuniError(502, 'INVALID_RESPONSE');
}

export function parseMerchantOnboarding(value: unknown, tenantId: string): MerchantOnboarding {
  const row = nuniRecord(value);
  if (
    row.tenantId !== tenantId ||
    typeof row.open !== 'boolean' ||
    typeof row.note !== 'string' ||
    row.note.length > 2000 ||
    !Array.isArray(row.campuses) ||
    row.campuses.length > 200
  )
    invalid();
  const campuses = (row.campuses as unknown[]).map((item) => {
    const campus = nuniRecord(item);
    if (
      typeof campus.id !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(campus.id) ||
      typeof campus.name !== 'string' ||
      !campus.name.trim() ||
      campus.name.length > 200
    )
      invalid();
    return { id: campus.id as string, name: campus.name as string };
  });
  return {
    tenantId,
    open: row.open as boolean,
    note: row.note as string,
    campuses,
  };
}

/** A school role held for a Google account that has not signed in yet. */
export type SchoolInvite = {
  inviteId: string;
  email: string;
  role: 'school_admin' | 'school_staff';
  invitedAt: string;
  expiresAt: string;
};
export type SchoolInvites = { tenantId: string; invites: SchoolInvite[] };

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
}

export function parseSchoolInvites(value: unknown, tenantId: string): SchoolInvites {
  const row = nuniRecord(value);
  if (row.tenantId !== tenantId || !Array.isArray(row.invites) || row.invites.length > 500)
    invalid();
  const invites = (row.invites as unknown[]).map((item) => {
    const invite = nuniRecord(item);
    if (
      typeof invite.inviteId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,120}$/.test(invite.inviteId) ||
      typeof invite.email !== 'string' ||
      invite.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+$/.test(invite.email) ||
      (invite.role !== 'school_admin' && invite.role !== 'school_staff') ||
      !timestamp(invite.invitedAt) ||
      !timestamp(invite.expiresAt)
    )
      invalid();
    return {
      inviteId: invite.inviteId as string,
      email: invite.email as string,
      role: invite.role as SchoolInvite['role'],
      invitedAt: invite.invitedAt as string,
      expiresAt: invite.expiresAt as string,
    };
  });
  return { tenantId, invites };
}
