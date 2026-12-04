import { expect, it } from 'vitest';
import { createTronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';

it.each(['TRONCLASS_BINDING_CHANGED', 'TRONCLASS_RECONNECT_REQUIRED', 'SESSION_EXPIRED', 'SESSION_CHANGED', 'SIGN_IN_REQUIRED'])(
  'treats %s as actor revocation', (code) => {
    expect(isTronClassActorRevoked(code)).toBe(true);
  },
);

it.each(['TRONCLASS_COURSE_ACCESS_DENIED', 'FORBIDDEN', 'TRONCLASS_SOURCE_UNAVAILABLE', ''])(
  'does not treat %s as actor revocation', (code) => {
    expect(isTronClassActorRevoked(code)).toBe(false);
  },
);

it('does not pause when the same school account returns with a new revision', () => {
  const consent = createTronClassBindingConsent();
  consent.accept('firebase:one', 'a'.repeat(32), '410123456');
  expect(consent.permits('firebase:one', 'b'.repeat(32), '410123456')).toBe(true);
});

it('pauses only when the bound school account actually changed', () => {
  const consent = createTronClassBindingConsent();
  consent.accept('firebase:one', 'a'.repeat(32), '410123456');
  expect(consent.permits('firebase:one', 'b'.repeat(32), '410999999')).toBe(false);
  expect(consent.permits('firebase:one', 'b'.repeat(32), '410999999')).toBe(false);
});
