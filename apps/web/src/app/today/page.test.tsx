import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import TodayPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /today to the home page and keeps query parameters', async () => {
  await TodayPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/?campus=pu');
});

it('sends a bare /today to the home page', async () => {
  await TodayPage({});
  expect(redirect).toHaveBeenCalledWith('/');
});
