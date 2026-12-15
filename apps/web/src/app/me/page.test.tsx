import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import MePage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /me to the profile page and keeps query parameters', async () => {
  await MePage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/profile?campus=pu');
});

it('sends a bare /me to /profile', async () => {
  await MePage({});
  expect(redirect).toHaveBeenCalledWith('/profile');
});
