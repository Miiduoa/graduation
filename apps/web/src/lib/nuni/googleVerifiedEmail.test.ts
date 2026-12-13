// @vitest-environment node
import { expect, it } from 'vitest';
import { verifiedGoogleEmail } from './oauth';

const token = (claims: Record<string, unknown>) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const now = Date.parse('2026-12-12T20:00:00Z');
const base = {
  iss: 'https://accounts.google.com',
  aud: 'client-1',
  nonce: 'n-1',
  email: 'Staff@Example.com',
  email_verified: true,
  exp: Math.floor(now / 1000) + 3600,
};

it('returns the lower-cased email only when issuer, audience, nonce, expiry and verification all match', () => {
  expect(verifiedGoogleEmail(token(base), 'client-1', 'n-1', now)).toBe('staff@example.com');
  expect(verifiedGoogleEmail(token({ ...base, iss: 'accounts.google.com' }), 'client-1', 'n-1', now)).toBe(
    'staff@example.com',
  );
});

it.each([
  ['unverified email', { email_verified: false }],
  ['string verification flag', { email_verified: 'true' }],
  ['other audience', { aud: 'client-2' }],
  ['other nonce', { nonce: 'n-2' }],
  ['other issuer', { iss: 'https://evil.example' }],
  ['missing issuer', { iss: undefined }],
  ['expired token', { exp: Math.floor(now / 1000) - 1 }],
  ['exp equal to now', { exp: Math.floor(now / 1000) }],
  ['missing exp', { exp: undefined }],
  ['string exp', { exp: String(Math.floor(now / 1000) + 3600) }],
  ['missing email', { email: undefined }],
  ['malformed email', { email: 'not-an-email' }],
])('ignores %s', (_label, change) => {
  expect(verifiedGoogleEmail(token({ ...base, ...change }), 'client-1', 'n-1', now)).toBeUndefined();
});

it('ignores malformed tokens', () => {
  expect(verifiedGoogleEmail('garbage', 'client-1', 'n-1', now)).toBeUndefined();
  expect(verifiedGoogleEmail('a.%%%.c', 'client-1', 'n-1', now)).toBeUndefined();
});
