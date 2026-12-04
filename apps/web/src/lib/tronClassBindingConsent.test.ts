import { expect, it } from 'vitest';
import { createTronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';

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
