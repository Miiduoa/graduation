import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_CONSENT_VERSION,
  assistantConsentGrantedAt,
  forgetAllAssistantConsent,
  forgetAssistantConsent,
  hasRememberedAssistantConsent,
  rememberAssistantConsent,
} from './assistantConsentPreference';

describe('remembered assistant consent', () => {
  it('belongs to one account and covers only the providers it was given for', () => {
    expect(rememberAssistantConsent('alpha', false)).toBe(true);
    expect(hasRememberedAssistantConsent('alpha', false)).toBe(true);
    // A fallback provider added later was not part of the original grant.
    expect(hasRememberedAssistantConsent('alpha', true)).toBe(false);
    expect(hasRememberedAssistantConsent('beta', false)).toBe(false);
    rememberAssistantConsent('alpha', true);
    expect(hasRememberedAssistantConsent('alpha', true)).toBe(true);
    expect(assistantConsentGrantedAt('alpha')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('ignores an older version, malformed data and an anonymous visitor', () => {
    localStorage.setItem('nuni:assistant-consent:alpha',
      JSON.stringify({ v: ASSISTANT_CONSENT_VERSION - 1, fallback: true, at: '2026-01-01T00:00:00Z' }));
    expect(hasRememberedAssistantConsent('alpha', false)).toBe(false);
    expect(assistantConsentGrantedAt('alpha')).toBeNull();
    localStorage.setItem('nuni:assistant-consent:alpha', '{not json');
    expect(hasRememberedAssistantConsent('alpha', false)).toBe(false);
    expect(rememberAssistantConsent('', false)).toBe(false);
    expect(hasRememberedAssistantConsent('', false)).toBe(false);
  });

  it('can be revoked for one account or cleared entirely on sign-out', () => {
    rememberAssistantConsent('alpha', false);
    rememberAssistantConsent('beta', false);
    localStorage.setItem('unrelated', 'kept');
    forgetAssistantConsent('alpha');
    expect(hasRememberedAssistantConsent('alpha', false)).toBe(false);
    expect(hasRememberedAssistantConsent('beta', false)).toBe(true);
    forgetAllAssistantConsent();
    expect(hasRememberedAssistantConsent('beta', false)).toBe(false);
    expect(localStorage.getItem('unrelated')).toBe('kept');
  });
});
