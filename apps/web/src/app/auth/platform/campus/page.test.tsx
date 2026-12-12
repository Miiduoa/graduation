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
    .mockResolvedValue({ available: true, schoolId: 'pu', provider: 'tronclass' });
});

async function page(returnUrl?: string | string[]) {
  const view = await CampusAccountPage({ searchParams: Promise.resolve({ returnUrl }) });
  return (
    view.props as {
      children: ReactElement<{ capability: CampusLoginCapability; returnUrl: string }>;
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
    capability: { available: true, schoolId: 'pu', provider: 'tronclass' },
    returnUrl: '/student-card?campus=pu',
  });
});

it('only sends the public capability projection to the client', async () => {
  capability.mockResolvedValue({
    available: false,
    schoolId: 'pu',
    provider: 'tronclass',
    secret: 'private-config',
  });
  expect((await page()).capability).toEqual({
    available: false,
    schoolId: 'pu',
    provider: 'tronclass',
  });
});

it('closes the credential page if capability readiness cannot be confirmed', async () => {
  capability.mockRejectedValue(new Error('private-server-configuration'));
  expect((await page()).capability).toEqual({
    available: false,
    schoolId: 'pu',
    provider: 'tronclass',
  });
});

it('opens the Providence coursework workspace after a direct login', async () => {
  expect((await page()).returnUrl).toBe('/tronclass?campus=pu');
});

it.each([
  ['/', '/tronclass'],
  'https://other.example.test',
  '//other.example.test',
  '/auth/platform/campus',
])('sanitizes server returnUrl %s', async (returnUrl) => {
  expect((await page(returnUrl)).returnUrl).toBe('/classroom');
});
