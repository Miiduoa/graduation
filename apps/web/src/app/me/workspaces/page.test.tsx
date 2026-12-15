import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import WorkspacesPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /me/workspaces to the current work page and keeps query parameters', async () => {
  await WorkspacesPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/profile/work?campus=pu');
});

it('sends a bare /me/workspaces to /profile/work', async () => {
  await WorkspacesPage({});
  expect(redirect).toHaveBeenCalledWith('/profile/work');
});
