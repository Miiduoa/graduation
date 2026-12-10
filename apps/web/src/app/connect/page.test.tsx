import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ConnectPage from './page';
vi.mock('@/features/social/SocialWorkspace', () => ({
  SocialWorkspace: ({ boardHome }: { boardHome?: boolean }) => boardHome && <h1>Campus board</h1>,
}));
it('opens the shared discussion board directly from the Community tab', () => {
  render(<ConnectPage />);
  expect(screen.getByRole('heading', { name: 'Campus board' })).toBeTruthy();
});
