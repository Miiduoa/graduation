import { useLayoutEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SchoolSessionNotice, SchoolSessionNoticeProvider, useSchoolSessionNoticePublisher } from './SchoolSessionNotice';

it('does not let cleanup from an older publication erase a newer notice', () => {
  let publish!: ReturnType<typeof useSchoolSessionNoticePublisher>;
  function Publisher() {
    const value = useSchoolSessionNoticePublisher();
    useLayoutEffect(() => { publish = value; }, [value]);
    return null;
  }
  render(<SchoolSessionNoticeProvider><Publisher /><SchoolSessionNotice /></SchoolSessionNoticeProvider>);
  let cleanupOld!: () => void;
  let cleanupCurrent!: () => void;
  act(() => { cleanupOld = publish({ message: '舊的身分確認錯誤', retry: vi.fn() }); });
  act(() => { cleanupCurrent = publish({ message: '目前的身分確認錯誤', retry: vi.fn() }); });
  act(cleanupOld);
  expect(screen.getByText('目前的身分確認錯誤')).toBeTruthy();
  act(cleanupCurrent);
  expect(screen.queryByRole('alert')).toBeNull();
});
