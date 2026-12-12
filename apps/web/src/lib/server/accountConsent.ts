import { NuniError } from '@campus/shared/src/nuni';
import { acceptsAccountConsent, type AccountConsentReceipt } from '../accountConsent';
import { POLICY_VERSION } from '../legal';
import { boundedBytes } from './boundedBytes';

/** JSON login entries must meet the same policy as the existing browser form. */
export function readJsonAccountConsent(
  value: unknown,
  now = Date.now(),
): AccountConsentReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
  const fields = new URLSearchParams();
  for (const [key, field] of Object.entries(value)) {
    if (typeof field !== 'string') throw new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
    fields.append(key, field);
  }
  if (!acceptsAccountConsent(fields)) throw new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
  return { version: POLICY_VERSION, acceptedAt: now, audience: 'adult' };
}

export async function readAccountConsent(request: Request): Promise<AccountConsentReceipt> {
  if (
    request.method !== 'POST' ||
    request.headers.get('content-type')?.split(';')[0].trim() !==
      'application/x-www-form-urlencoded'
  ) {
    throw new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
  }
  const body = await boundedBytes(request, 1024);
  const fields = new URLSearchParams(body.toString('utf8'));
  if (!acceptsAccountConsent(fields)) throw new NuniError(400, 'ACCOUNT_CONSENT_REQUIRED');
  return { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' };
}
