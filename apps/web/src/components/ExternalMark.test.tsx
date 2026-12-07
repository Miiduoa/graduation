import { cleanup, render, screen } from '@testing-library/react';
import Link from 'next/link';
import { afterEach, expect, it } from 'vitest';
import { BackMark } from './BackMark';
import { ExternalMark } from './ExternalMark';

afterEach(cleanup);

it('tells a screen reader that the link opens a new tab, without an arrow in its name', () => {
  render(
    <a href="https://example.edu/" target="_blank" rel="noopener noreferrer">
      官方網站
      <ExternalMark />
    </a>,
  );
  const link = screen.getByRole('link', { name: '官方網站（另開分頁）' });
  expect(link.textContent).not.toMatch(/[↗→]/);
  const drawing = link.querySelector('svg');
  expect(drawing?.getAttribute('role')).toBe('img');
  expect(drawing?.getAttribute('aria-label')).toBe('（另開分頁）');
  expect(drawing?.getAttribute('aria-hidden')).toBeNull();
  expect(drawing?.getAttribute('focusable')).toBe('false');
});

it('marks a step towards another site without claiming a new tab', () => {
  render(
    <Link href="/cafeteria/1/order">
      前往店家網站點餐
      <ExternalMark newTab={false} />
    </Link>,
  );
  const link = screen.getByRole('link', { name: '前往店家網站點餐' });
  const drawing = link.querySelector('svg');
  expect(drawing?.getAttribute('aria-hidden')).toBe('true');
  expect(drawing?.getAttribute('aria-label')).toBeNull();
});

it('keeps a button that submits to another site named the same way', () => {
  render(
    <button type="submit">
      搜尋學校館藏
      <ExternalMark />
    </button>,
  );
  expect(screen.getByRole('button', { name: '搜尋學校館藏（另開分頁）' })).toBeTruthy();
});

it('adds nothing to the name of a back link', () => {
  render(
    <Link href="/announcements">
      <BackMark /> 返回公告列表
    </Link>,
  );
  const link = screen.getByRole('link', { name: '返回公告列表' });
  expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});
