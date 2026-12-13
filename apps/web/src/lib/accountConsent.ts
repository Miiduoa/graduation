import { POLICY_VERSION } from './legal';

/** Self-service account entry is limited to adults until a guardian review flow exists. */
export type AccountConsentReceipt = {
  version: string;
  acceptedAt: number;
  audience: 'adult';
};

export const ACCOUNT_CONSENT_FIELDS = ['policyVersion', 'termsAccepted', 'adultConfirmed'] as const;

export type AccountConsentFailureReason =
  | 'wrong_body_shape'
  | 'extra_key'
  | 'duplicate_key'
  | 'policy_version_mismatch'
  | 'terms_accepted'
  | 'adult_confirmed';

export function accountConsentFieldsFailureReason(
  fields: URLSearchParams,
): AccountConsentFailureReason | null {
  const allowed = ACCOUNT_CONSENT_FIELDS as readonly string[];
  if ([...fields.keys()].some((key) => !allowed.includes(key))) return 'extra_key';
  if (ACCOUNT_CONSENT_FIELDS.some((key) => fields.getAll(key).length > 1)) return 'duplicate_key';
  if (fields.getAll('policyVersion').length !== 1 || fields.get('policyVersion') !== POLICY_VERSION) {
    return 'policy_version_mismatch';
  }
  if (fields.getAll('termsAccepted').length !== 1 || fields.get('termsAccepted') !== 'yes') {
    return 'terms_accepted';
  }
  if (fields.getAll('adultConfirmed').length !== 1 || fields.get('adultConfirmed') !== 'yes') {
    return 'adult_confirmed';
  }
  return null;
}

export function acceptsAccountConsent(fields: URLSearchParams): boolean {
  return accountConsentFieldsFailureReason(fields) === null;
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
