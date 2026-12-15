import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import StaffPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /staff to school admin and keeps query parameters', async () => {
  await StaffPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/school/admin?campus=pu');
});
