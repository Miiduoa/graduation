// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { POLICY_VERSION } from '../legal';
import { validAccountConsentReceipt } from '../accountConsent';
import { readAccountConsent } from './accountConsent';

const accepted = `policyVersion=${POLICY_VERSION}&termsAccepted=yes&adultConfirmed=yes`;
function request(body: string, type = 'application/x-www-form-urlencoded') {
  return new Request('https://nuni.tw/auth/platform/start', {
    method: 'POST',
    headers: { 'Content-Type': type },
    body,
  });
}

describe('account entry consent', () => {
  it('records the server time and policy without collecting a birthday or an identity document', async () => {
    const before = Date.now();
    const receipt = await readAccountConsent(request(accepted));
    expect(receipt).toEqual({
      version: POLICY_VERSION,
      acceptedAt: expect.any(Number),
      audience: 'adult',
    });
    expect(receipt.acceptedAt).toBeGreaterThanOrEqual(before);
    expect(validAccountConsentReceipt(receipt)).toBe(true);
  });
  it.each([
    '',
    'termsAccepted=yes&adultConfirmed=yes',
    `policyVersion=${POLICY_VERSION}&termsAccepted=yes`,
    `policyVersion=${POLICY_VERSION}&adultConfirmed=yes`,
    accepted.replace('adultConfirmed=yes', 'adultConfirmed=no'),
    accepted.replace(POLICY_VERSION, '2020-01-01'),
    `${accepted}&termsAccepted=no`,
    `${accepted}&adultConfirmed=yes`,
    `${accepted}&birthday=2000-01-01`,
  ])('rejects absent, ambiguous, old or excessive consent fields: %s', async (body) => {
    await expect(readAccountConsent(request(body))).rejects.toMatchObject({
      code: 'ACCOUNT_CONSENT_REQUIRED',
    });
  });
  it('rejects oversized and non-form bodies', async () => {
    await expect(readAccountConsent(request('x'.repeat(1025)))).rejects.toMatchObject({
      code: 'BODY_TOO_LARGE',
    });
    await expect(readAccountConsent(request(accepted, 'text/plain'))).rejects.toMatchObject({
      code: 'ACCOUNT_CONSENT_REQUIRED',
    });
  });
  it('does not turn a future or expired transaction into current consent', () => {
    const now = Date.now();
    for (const acceptedAt of [now + 1, now - 600_000, Number.NaN, 0]) {
      expect(
        validAccountConsentReceipt({ version: POLICY_VERSION, audience: 'adult', acceptedAt }, now),
      ).toBe(false);
    }
    expect(
      validAccountConsentReceipt(
        { version: POLICY_VERSION, audience: 'minor', acceptedAt: now },
        now,
      ),
    ).toBe(false);
  });
});
