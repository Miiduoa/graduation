import { NuniError } from '@campus/shared/src/nuni';
import { acceptsAccountConsent, type AccountConsentReceipt } from '../accountConsent';
import { POLICY_VERSION } from '../legal';
import { boundedBytes } from './boundedBytes';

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
