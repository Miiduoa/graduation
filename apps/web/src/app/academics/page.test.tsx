import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import AcademicsPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /academics to the classroom workspace and keeps query parameters', async () => {
  await AcademicsPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/classroom?campus=pu');
});
