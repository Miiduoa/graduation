import { nuniRecord } from '@campus/shared/src/nuni';

/**
 * Management operations a deployed API may or may not have yet. The page offers
 * one only when the API says it can do it, so an older API keeps the page it
 * already had instead of buttons that fail.
 */
export const OPS_CAPABILITIES = [
  'school-reopen',
  'school-detail',
  'school-merchants',
  'school-invites',
  'merchant-onboarding',
  'merchant-application-on-behalf',
  'merchant-interest-leads',
  'account-lookup',
  'account-suspension',
  'platform-operators',
] as const;
export type OpsCapability = (typeof OPS_CAPABILITIES)[number];

/** Unknown names are dropped; anything unusable means "nothing new". */
export function parseOpsCapabilities(value: unknown): OpsCapability[] {
  try {
    const rows = nuniRecord(value).capabilities;
    if (!Array.isArray(rows)) return [];
    return OPS_CAPABILITIES.filter((name) => rows.includes(name));
  } catch {
    return [];
  }
}
