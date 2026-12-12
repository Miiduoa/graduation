import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { languageChanged } from '@/lib/useWebLanguage';
import { webPreferencesStorageKey } from '@/lib/webPreferences';
import { EnglishInterface } from './EnglishInterface';

vi.mock('@/lib/i18n/en.json', () => ({
  default: { 搜尋: 'Search', 課表: 'Timetable', 公告: 'Announcements', 設定: 'Settings' },
}));

function setLanguage(language: 'zh-TW' | 'en-US') {
  window.localStorage.setItem(webPreferencesStorageKey, JSON.stringify({ general: { language } }));
  window.dispatchEvent(new Event(languageChanged));
}

afterEach(() => {
  window.localStorage.clear();
});

function Page() {
  const [label, setLabel] = useState('課表');
  return (
    <main>
      <button type="button" aria-label="搜尋" onClick={() => setLabel('公告')}>
        {label}
      </button>
      <textarea defaultValue="設定" aria-label="設定" />
      <p translate="no">設定</p>
    </main>
  );
}

it('shows English while selected, follows React updates and restores Chinese', async () => {
  render(
    <>
      <EnglishInterface />
      <Page />
    </>,
  );
  expect(screen.getByRole('button', { name: '搜尋' }).textContent).toBe('課表');

  act(() => setLanguage('en-US'));
  const button = await screen.findByRole('button', { name: 'Search' });
  await waitFor(() => expect(button.textContent).toBe('Timetable'));
  expect((screen.getByRole('textbox', { name: 'Settings' }) as HTMLTextAreaElement).value).toBe('設定');
  expect(screen.getByRole('main').querySelector('p')?.textContent).toBe('設定');

  act(() => button.click());
  await waitFor(() => expect(button.textContent).toBe('Announcements'));

  act(() => setLanguage('zh-TW'));
  await waitFor(() => expect(screen.getByRole('button', { name: '搜尋' }).textContent).toBe('公告'));
});
