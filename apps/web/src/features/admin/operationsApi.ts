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
