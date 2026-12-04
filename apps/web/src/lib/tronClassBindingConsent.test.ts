import { expect, it } from 'vitest';
import { createTronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';
import {
  isTronClassActorRevoked,
  isTronClassBindingRevoked,
  keepsTronClassConnectEntry,
} from '@campus/shared/src/tronClassIntegration';

it.each(['TRONCLASS_BINDING_CHANGED', 'TRONCLASS_RECONNECT_REQUIRED', 'SESSION_EXPIRED', 'SESSION_CHANGED', 'SIGN_IN_REQUIRED'])(
  'treats %s as actor revocation of dependent views', (code) => {
    expect(isTronClassActorRevoked(code)).toBe(true);
  },
);

it.each(['TRONCLASS_COURSE_ACCESS_DENIED', 'FORBIDDEN', 'TRONCLASS_SOURCE_UNAVAILABLE', ''])(
  'does not treat %s as actor revocation', (code) => {
    expect(isTronClassActorRevoked(code)).toBe(false);
  },
);

it('treats only a school-account replacement as a full binding wipe', () => {
  expect(isTronClassBindingRevoked('TRONCLASS_BINDING_CHANGED')).toBe(true);
  expect(isTronClassBindingRevoked('TRONCLASS_RECONNECT_REQUIRED')).toBe(false);
  expect(isTronClassBindingRevoked('SESSION_EXPIRED')).toBe(false);
  expect(isTronClassBindingRevoked('SESSION_CHANGED')).toBe(false);
  expect(isTronClassBindingRevoked('SIGN_IN_REQUIRED')).toBe(false);
});

it.each(['TRONCLASS_RECONNECT_REQUIRED', 'SESSION_EXPIRED', 'SESSION_CHANGED', 'SIGN_IN_REQUIRED'])(
  'keeps the connect entry for %s', (code) => {
    expect(keepsTronClassConnectEntry(code)).toBe(true);
    expect(isTronClassBindingRevoked(code)).toBe(false);
  },
);

it('does not keep the connect entry for a true binding replacement', () => {
  expect(keepsTronClassConnectEntry('TRONCLASS_BINDING_CHANGED')).toBe(false);
});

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
