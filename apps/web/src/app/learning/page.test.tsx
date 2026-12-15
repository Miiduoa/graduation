import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import LearningPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /learning to the classroom workspace and keeps query parameters', async () => {
  await LearningPage({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/classroom?campus=pu');
});
