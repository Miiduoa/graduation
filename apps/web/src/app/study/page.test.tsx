import { beforeEach, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import StudyPage from './page';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
});

it('redirects /study to /classroom', async () => {
  await StudyPage({});
  expect(redirect).toHaveBeenCalledExactlyOnceWith('/classroom');
});

it('preserves campus context and repeated and empty query values', async () => {
  await StudyPage({
    searchParams: Promise.resolve({ schoolId: 'tw-pu', seg: 'work', filter: ['a', '', 'b'] }),
  });
  expect(redirect).toHaveBeenCalledExactlyOnceWith(
    '/classroom?schoolId=tw-pu&seg=work&filter=a&filter=&filter=b',
  );
});
