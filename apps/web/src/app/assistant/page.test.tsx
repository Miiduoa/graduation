import { expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import AssistantPage from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

it('sends /assistant to the current assistant page and keeps query parameters', async () => {
  await AssistantPage({
    searchParams: Promise.resolve({ schoolId: 'pu', campus: 'pu' }),
  });
  expect(redirect).toHaveBeenCalledWith('/ai-assistant?schoolId=pu&campus=pu');
});

it('sends a bare /assistant to /ai-assistant', async () => {
  await AssistantPage({});
  expect(redirect).toHaveBeenCalledWith('/ai-assistant');
});
