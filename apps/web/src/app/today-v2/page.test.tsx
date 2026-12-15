import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import TodayV2Page from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /today-v2 to the home page and keeps query parameters', async () => {
  await TodayV2Page({
    searchParams: Promise.resolve({ campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/?campus=pu');
});
