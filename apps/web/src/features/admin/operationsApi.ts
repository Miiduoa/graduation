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

/** A whole account: in use, stopped by an operator, or closed by its owner. */
export type PlatformAccountState = 'active' | 'suspended' | 'deleted';

/** A school role the account holds or held, with its state at that school. */
export type PlatformAccountSchoolRole = {
  tenantId: string;
  schoolName: string;
  role: 'school_admin' | 'school_staff';
  state: 'active' | 'suspended' | 'revoked';
};

/** One account found by an exact lookup. Only what handling this person needs. */
export type PlatformAccount = {
  platformAccountId: string;
  displayName: string;
  state: PlatformAccountState;
  email: string | null;
  createdAt: string;
  /** Ways the person can still sign in, e.g. google, apple, password. */
  signInMethods: string[];
  schoolRoles: PlatformAccountSchoolRole[];
  isPlatformOperator: boolean;
  isSelf: boolean;
};

/** Someone who runs the platform today. */
export type PlatformOperator = {
  platformAccountId: string;
  displayName: string;
  email: string | null;
  grantedAt: string;
  isSelf: boolean;
};

export type AccountLookupQuery = { email: string } | { accountId: string };

const PLATFORM_ACCOUNT_ID = /^pa_[0-9a-f-]{36}$/;
const ACCOUNT_LOOKUP_LIMIT = 5;

/**
 * What the search field holds: an account id when it starts with pa_, otherwise
 * a full address. Null when it is neither, so nothing is sent.
 */
export function accountLookupQuery(text: string): AccountLookupQuery | null {
  const value = text.trim();
  if (/^pa_/i.test(value)) {
    const accountId = value.toLowerCase();
    return PLATFORM_ACCOUNT_ID.test(accountId) ? { accountId } : null;
  }
  return value.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(value) ? { email: value } : null;
}

export function accountLookupPath(query: AccountLookupQuery): string {
  return 'email' in query
    ? `accounts?email=${encodeURIComponent(query.email)}`
    : `accounts?accountId=${encodeURIComponent(query.accountId)}`;
}

export function accountChangePath(platformAccountId: string, action: 'suspend' | 'reinstate') {
  return `accounts/${encodeURIComponent(platformAccountId)}/${action}`;
}

export function operatorRevokePath(platformAccountId: string) {
  return `operators/${encodeURIComponent(platformAccountId)}/revoke`;
}

function displayName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200;
}

function optionalEmail(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= 320);
}

function parseSchoolRole(value: unknown): PlatformAccountSchoolRole {
  const row = nuniRecord(value);
  if (
    typeof row.tenantId !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.tenantId) ||
    typeof row.schoolName !== 'string' ||
    row.schoolName.length > 200 ||
    (row.role !== 'school_admin' && row.role !== 'school_staff') ||
    !['active', 'suspended', 'revoked'].includes(row.state as string)
  )
    invalid();
  return {
    tenantId: row.tenantId as string,
    schoolName: row.schoolName as string,
    role: row.role as PlatformAccountSchoolRole['role'],
    state: row.state as PlatformAccountSchoolRole['state'],
  };
}

function parseAccount(value: unknown): PlatformAccount {
  const row = nuniRecord(value);
  if (
    typeof row.platformAccountId !== 'string' ||
    !PLATFORM_ACCOUNT_ID.test(row.platformAccountId) ||
    !displayName(row.displayName) ||
    !['active', 'suspended', 'deleted'].includes(row.state as string) ||
    !optionalEmail(row.email) ||
    !timestamp(row.createdAt) ||
    !Array.isArray(row.signInMethods) ||
    row.signInMethods.length > 20 ||
    !row.signInMethods.every(
      (method) => typeof method === 'string' && /^[a-z0-9_-]{1,40}$/.test(method),
    ) ||
    !Array.isArray(row.schoolRoles) ||
    row.schoolRoles.length > 200 ||
    typeof row.isPlatformOperator !== 'boolean' ||
    typeof row.isSelf !== 'boolean'
  )
    invalid();
  return {
    platformAccountId: row.platformAccountId as string,
    displayName: row.displayName as string,
    state: row.state as PlatformAccountState,
    email: row.email as string | null,
    createdAt: row.createdAt as string,
    signInMethods: [...(row.signInMethods as string[])],
    schoolRoles: (row.schoolRoles as unknown[]).map(parseSchoolRole),
    isPlatformOperator: row.isPlatformOperator as boolean,
    isSelf: row.isSelf as boolean,
  };
}

export function parseAccountLookup(value: unknown): PlatformAccount[] {
  const rows = nuniRecord(value).accounts;
  if (!Array.isArray(rows) || rows.length > ACCOUNT_LOOKUP_LIMIT) invalid();
  return rows.map(parseAccount);
}

/** The state a suspend or reinstate left this account in. */
export function parseAccountSuspension(
  value: unknown,
  platformAccountId: string,
): 'active' | 'suspended' {
  const row = nuniRecord(value);
  if (
    row.platformAccountId !== platformAccountId ||
    (row.state !== 'active' && row.state !== 'suspended')
  )
    invalid();
  return row.state as 'active' | 'suspended';
}

/** Whether this account runs the platform after an add or a removal. */
export function parseOperatorChange(
  value: unknown,
  platformAccountId: string,
): 'active' | 'revoked' {
  const row = nuniRecord(value);
  if (
    row.platformAccountId !== platformAccountId ||
    (row.state !== 'active' && row.state !== 'revoked')
  )
    invalid();
  return row.state as 'active' | 'revoked';
}

export function parseOperators(value: unknown): PlatformOperator[] {
  const rows = nuniRecord(value).operators;
  if (!Array.isArray(rows) || rows.length > 200) invalid();
  return rows.map((item) => {
    const row = nuniRecord(item);
    if (
      typeof row.platformAccountId !== 'string' ||
      !PLATFORM_ACCOUNT_ID.test(row.platformAccountId) ||
      !displayName(row.displayName) ||
      !optionalEmail(row.email) ||
      !timestamp(row.grantedAt) ||
      typeof row.isSelf !== 'boolean'
    )
      invalid();
    return {
      platformAccountId: row.platformAccountId as string,
      displayName: row.displayName as string,
      email: row.email as string | null,
      grantedAt: row.grantedAt as string,
      isSelf: row.isSelf as boolean,
    };
  });
}
