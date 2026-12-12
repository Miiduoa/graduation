import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Page, { metadata } from './page';
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('./GoogleLoginComplete', () => ({ GoogleLoginComplete: ({ state, returnUrl }: { state: string; returnUrl: string }) => <output>{JSON.stringify({ state, returnUrl })}</output> }));
it('keeps an exact opaque state and safe task for the completion client', async () => {
  render(await Page({ searchParams: Promise.resolve({ state: 's'.repeat(43), returnUrl: '/merchant/workspace' }) }));
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({ state: 's'.repeat(43), returnUrl: '/merchant/workspace' });
  expect(metadata.referrer).toBe('no-referrer');
});
it('rejects ambiguous query values and an external return location', async () => {
  render(await Page({ searchParams: Promise.resolve({ state: ['first', 'second'], returnUrl: 'https://outside.example' }) }));
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({ state: '', returnUrl: '/classroom' });
});
