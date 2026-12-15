import { beforeEach, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import AssignmentsPage from './page';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
});

it('redirects /assignments to /classroom?workspace=tasks&task=all', async () => {
  await AssignmentsPage({});
  expect(redirect).toHaveBeenCalledExactlyOnceWith('/classroom?workspace=tasks&task=all');
});

it('keeps bookmark parameters while enforcing the destination filters', async () => {
  await AssignmentsPage({
    searchParams: Promise.resolve({
      campus: 'pu',
      workspace: 'courses',
      task: ['submitted', 'feedback'],
      q: 'a&b',
    }),
  });
  expect(redirect).toHaveBeenCalledExactlyOnceWith(
    '/classroom?campus=pu&workspace=tasks&task=all&q=a%26b',
  );
});
