import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import CampusAccountPage, { dynamic, metadata, runtime } from './page';
import type { CampusLoginCapability } from './CampusAccountEntry';

const capability = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/tronClassCampusSignIn', () => ({
  getTronClassCampusLoginCapability: capability,
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./CampusAccountEntry', () => ({ CampusAccountEntry: () => null }));

beforeEach(() => {
  capability
    .mockReset()
    .mockResolvedValue({ available: true, schoolIds: ['pu'], provider: 'tronclass' });
});

async function page(returnUrl?: string | string[], mode?: string, school?: string) {
  const view = await CampusAccountPage({ searchParams: Promise.resolve({ returnUrl, mode, school }) });
  return (
    view.props as {
      children: ReactElement<{
        capability: CampusLoginCapability; returnUrl: string; linkExistingOnly?: boolean; initialSchoolId?: string;
      }>;
    }
  ).children.props;
}

it('checks server capability on a dynamic non-indexed credential page', async () => {
  expect(dynamic).toBe('force-dynamic');
  expect(runtime).toBe('nodejs');
  expect(metadata).toMatchObject({
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  });
  const result = await page('/student-card?campus=pu');
  expect(capability).toHaveBeenCalledOnce();
  expect(result).toEqual({
    capability: {
      available: true,
      schools: [{ schoolId: 'pu', name: '靜宜大學', returnUrl: '/student-card?campus=pu' }],
      provider: 'tronclass',
    },
    initialSchoolId: 'pu',
    returnUrl: '/student-card?campus=pu',
  });
});

it('lists every open school with its own return page and starts on the requested school', async () => {
  capability.mockResolvedValue({ available: true, schoolIds: ['pu', 'thu', 'unknown'], provider: 'tronclass' });
  const result = await page('/classroom', undefined, 'thu');
  expect(result.capability.schools).toEqual([
    { schoolId: 'pu', name: '靜宜大學', returnUrl: '/classroom?campus=pu' },
    { schoolId: 'thu', name: '東海大學', returnUrl: '/classroom?campus=thu' },
  ]);
  expect(result.initialSchoolId).toBe('thu');
  expect(result.returnUrl).toBe('/classroom?campus=thu');
  expect((await page('/classroom', undefined, 'nope')).initialSchoolId).toBe('pu');
});

it('only sends the public capability projection to the client', async () => {
  capability.mockResolvedValue({
    available: false,
    schoolIds: ['pu'],
    provider: 'tronclass',
    secret: 'private-config',
  });
  expect((await page()).capability).toEqual({
    available: false,
    schools: [{ schoolId: 'pu', name: '靜宜大學', returnUrl: '/?campus=pu' }],
    provider: 'tronclass',
  });
});

it('closes the credential page if capability readiness cannot be confirmed', async () => {
  capability.mockRejectedValue(new Error('private-server-configuration'));
  expect((await page()).capability).toEqual({
    available: false,
    schools: [],
    provider: 'tronclass',
  });
});

it.each([
  ['/', '/tronclass'],
  'https://other.example.test',
  '//other.example.test',
  '/auth/platform/campus',
])('sanitizes server returnUrl %s', async (returnUrl) => {
  expect((await page(returnUrl)).returnUrl).toBe('/classroom?campus=pu');
});

it.each([
  [undefined, '/?campus=pu'],
  ['/', '/?campus=pu'],
  ['/student-card', '/student-card?campus=pu'],
  ['/student-card?campus=', '/student-card?campus=pu'],
  ['/classroom?section=latest#courses', '/classroom?section=latest&campus=pu#courses'],
  ['/calendar?schoolId=ntu', '/calendar?schoolId=ntu'],
  ['/social?campus=all', '/social?campus=all'],
  ['/grades?tab=semester', '/grades?tab=semester&campus=pu'],
  ['/grades?tab=semester&campus=pu', '/grades?tab=semester&campus=pu'],
  ['/lost-found?source=school&schoolId=pu', '/lost-found?source=school&schoolId=pu'],
])('opens %s after PU login with its campus context', async (requested, destination) => {
  expect((await page(requested)).returnUrl).toBe(destination);
});

it('keeps a valid requested page when the additional campus parameter would exceed the return URL limit', async () => {
  const destination = '/classroom?filter='.padEnd(1200, 'a');
  expect((await page(destination)).returnUrl).toBe(destination);
});

it('preserves an explicit link-only intent from the account settings page', async () => {
  expect((await page('/classroom/account', 'link-existing')).linkExistingOnly).toBe(true);
});
