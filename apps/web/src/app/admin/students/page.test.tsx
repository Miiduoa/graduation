import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import AdminStudentsIndexPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /admin/students to the admin home and keeps query parameters', async () => {
  await AdminStudentsIndexPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/admin?campus=pu');
});
