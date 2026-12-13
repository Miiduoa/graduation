import { NuniError } from '@campus/shared/src/nuni';
import {
  accountConsentFieldsFailureReason,
  type AccountConsentFailureReason,
  type AccountConsentReceipt,
} from '../accountConsent';
import { POLICY_VERSION } from '../legal';
import { boundedBytes } from './boundedBytes';

const CONSENT_REASON = new WeakMap<NuniError, AccountConsentFailureReason>();

export function accountConsentFailureReasonOf(error: unknown): AccountConsentFailureReason | undefined {
  return error instanceof NuniError ? CONSENT_REASON.get(error) : undefined;
}

function rejectConsent(reason: AccountConsentFailureReason): never {
  const error = new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
  CONSENT_REASON.set(error, reason);
  throw error;
}

function requireConsentFields(fields: URLSearchParams): void {
  const reason = accountConsentFieldsFailureReason(fields);
  if (reason) rejectConsent(reason);
}

/** JSON login entries must meet the same policy as the existing browser form. */
export function readJsonAccountConsent(
  value: unknown,
  now = Date.now(),
): AccountConsentReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) rejectConsent('wrong_body_shape');
  const fields = new URLSearchParams();
  for (const [key, field] of Object.entries(value)) {
    if (typeof field !== 'string') rejectConsent('wrong_body_shape');
    fields.append(key, field);
  }
  requireConsentFields(fields);
  return { version: POLICY_VERSION, acceptedAt: now, audience: 'adult' };
}

export async function readAccountConsent(request: Request): Promise<AccountConsentReceipt> {
  if (
    request.method !== 'POST' ||
    request.headers.get('content-type')?.split(';')[0].trim() !==
      'application/x-www-form-urlencoded'
  ) {
    rejectConsent('wrong_body_shape');
  }
  const body = await boundedBytes(request, 1024);
  const fields = new URLSearchParams(body.toString('utf8'));
  requireConsentFields(fields);
  return { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' };
}
