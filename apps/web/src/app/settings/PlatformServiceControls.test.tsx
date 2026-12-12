import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PlatformServiceControls } from './PlatformServiceControls';
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({ session: null }) }));
it('returns to the inline platform permission editor after sign-in', () => {
  render(<PlatformServiceControls />);
  expect(screen.getByRole('heading', { name: '平台權限' })).toBeTruthy();
  expect(screen.queryByText('選擇 nuni 可以替你的平台帳號準備哪些操作。變更後請按儲存。')).toBeNull();
  const link = new URL(
    screen.getByRole('link', { name: '前往登入' }).getAttribute('href')!,
    'http://localhost',
  );
  expect(link.searchParams.get('returnUrl')).toBe('/settings?section=platform');
});
