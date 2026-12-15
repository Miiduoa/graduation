import { beforeEach, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import ProfileSavedPage from './page';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
});

it('redirects /profile/saved to /saved', async () => {
  await ProfileSavedPage({});
  expect(redirect).toHaveBeenCalledExactlyOnceWith('/saved');
});

it('preserves campus context and repeated and empty query values', async () => {
  await ProfileSavedPage({
    searchParams: Promise.resolve({ campus: 'pu', tab: 'posts', tag: ['a#b', 'c'], preview: '' }),
  });
  expect(redirect).toHaveBeenCalledExactlyOnceWith(
    '/saved?campus=pu&tab=posts&tag=a%23b&tag=c&preview=',
  );
});
