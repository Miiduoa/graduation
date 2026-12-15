import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import HubPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /hub to the home page and keeps query parameters', async () => {
  await HubPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/?campus=pu');
});
