import { POLICY_VERSION } from './legal';

/** Self-service account entry is limited to adults until a guardian review flow exists. */
export type AccountConsentReceipt = {
  version: string;
  acceptedAt: number;
  audience: 'adult';
};

export const ACCOUNT_CONSENT_FIELDS = ['policyVersion', 'termsAccepted', 'adultConfirmed'] as const;

export function acceptsAccountConsent(fields: URLSearchParams): boolean {
  return (
    [...fields.keys()].every((key) =>
      (ACCOUNT_CONSENT_FIELDS as readonly string[]).includes(key),
    ) &&
    ACCOUNT_CONSENT_FIELDS.every((key) => fields.getAll(key).length === 1) &&
    fields.get('policyVersion') === POLICY_VERSION &&
    fields.get('termsAccepted') === 'yes' &&
    fields.get('adultConfirmed') === 'yes'
  );
}

export function validAccountConsentReceipt(
  value: unknown,
  now = Date.now(),
  maxAge = 600_000,
): value is AccountConsentReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  return (
    receipt.version === POLICY_VERSION &&
    receipt.audience === 'adult' &&
    typeof receipt.acceptedAt === 'number' &&
    Number.isSafeInteger(receipt.acceptedAt) &&
    receipt.acceptedAt > 0 &&
    receipt.acceptedAt <= now &&
    receipt.acceptedAt > now - maxAge
  );
}
