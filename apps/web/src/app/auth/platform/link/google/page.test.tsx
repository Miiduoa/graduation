import { beforeEach, expect, it, vi } from 'vitest';
import GoogleLinkPage from './page';

const { managementEnabled, redirect, notFound } = vi.hoisted(() => ({
  managementEnabled: vi.fn(),
  redirect: vi.fn(() => { throw new Error('redirect'); }),
  notFound: vi.fn(() => { throw new Error('not-found'); }),
}));
vi.mock('@/lib/nuni/googleAccountLink', () => ({ googleAccountManagementEnabled: managementEnabled }));
vi.mock('@/lib/server/tronClassCampusSignIn', () => ({
  getTronClassCampusLoginCapability: vi.fn(async () => ({
    available: false,
    schoolId: 'pu',
    provider: 'tronclass',
  })),
}));
vi.mock('next/navigation', () => ({ redirect, notFound }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: () => null }));
vi.mock('./GoogleLinkEntry', () => ({ GoogleLinkEntry: () => null }));
beforeEach(() => {
  vi.clearAllMocks();
  managementEnabled.mockReturnValue(false);
});

it.each([
  ['/tronclass?campus=pu', '/tronclass?campus=pu'],
  ['https://outside.example', '/classroom'],
])('continues campus onboarding to a safe destination when linking is disabled', async (returnUrl, expected) => {
  await expect(GoogleLinkPage({ searchParams: Promise.resolve({ returnUrl }) })).rejects.toThrow('redirect');
  expect(redirect).toHaveBeenCalledWith(expected);
});

it('keeps the direct account-management page closed when linking is disabled', async () => {
  await expect(GoogleLinkPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('not-found');
  expect(redirect).not.toHaveBeenCalled();
});
