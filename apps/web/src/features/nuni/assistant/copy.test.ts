import { expect, it } from 'vitest';
import { inAppHref, isInternalPath, isSafeHref, pageLabel } from './copy';

it('distinguishes assistant permissions from the general settings entry', () => {
  expect(pageLabel('/settings?schoolId=pu')).toBe('設定');
  expect(pageLabel('/settings?section=assistant&schoolId=pu')).toBe('助理權限');
  expect(pageLabel('/settings?section=assistant&section=profile')).toBe('設定');
});

it('accepts campus paths and rejects javascript or protocol-relative hrefs', () => {
  expect(isInternalPath('/food?tenant=a&location=dining-a')).toBe(true);
  expect(isInternalPath('/calendar#today')).toBe(true);
  expect(isInternalPath('https://example.invalid')).toBe(false);
  expect(isInternalPath('javascript:alert(1)')).toBe(false);
  expect(isInternalPath('//evil.test/food')).toBe(false);
});

it('treats https as a safe URL but not an in-app path', () => {
  expect(isSafeHref('/clubs')).toBe(true);
  expect(isSafeHref('https://example.invalid/x')).toBe(true);
  expect(isSafeHref('javascript:alert(1)')).toBe(false);
  expect(inAppHref('/food?tenant=a')).toBe('/food?tenant=a');
  expect(inAppHref('https://example.invalid')).toBeNull();
  expect(inAppHref('javascript:alert(1)')).toBeNull();
});

it('rejects ambiguous assistant paths without changing valid query strings or anchors', () => {
  for (const href of ['/calendar/../settings', '/calendar/./today', '/calendar//today',
    '/calendar\n', '/calendar\r', '/calendar/..', '/calendar/.', '//evil.test/food',
    'javascript:alert(1)', '/calendar/%2e%2e/settings']) {
    expect(isInternalPath(href)).toBe(false);
    expect(inAppHref(href)).toBeNull();
  }
  for (const href of ['/calendar/', '/classroom/course/part.1', '/calendar#today',
    '/map?ref=/campus//map', '/food?return=/map/../calendar',
    '/food?tenant=a&location=dining-a', '/calendar', '/calendar?foo=bar#today']) {
    expect(isInternalPath(href)).toBe(true);
    expect(inAppHref(href)).toBe(href);
  }
});

it('labels fragment-only and query-and-fragment routes consistently', () => {
  expect(pageLabel('/calendar#today')).toBe('行事曆');
  expect(pageLabel('/calendar?foo=bar#today')).toBe('行事曆');
  expect(pageLabel('/classroom/course/part.1')).toBe('課程');
});
