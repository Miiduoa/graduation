import { cleanup, render, screen } from '@testing-library/react';
import Link from 'next/link';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ExternalMark, NEW_TAB_LABEL } from './ExternalMark';

afterEach(cleanup);

it('tells a screen reader that the link opens a new tab, instead of reading the arrow', () => {
  render(
    <a href="https://example.edu/" target="_blank" rel="noopener noreferrer">
      官方網站
      <ExternalMark />
    </a>,
  );
  const link = screen.getByRole('link', { name: '官方網站（另開分頁）' });
  expect(link.textContent).toBe('官方網站 ↗');
  const glyph = link.querySelector('[role="img"]');
  expect(glyph?.getAttribute('aria-label')).toBe(NEW_TAB_LABEL);
});

it('adds only the hidden label where the link draws no arrow of its own', () => {
  render(
    <a href="https://example.edu/" target="_blank" rel="noopener noreferrer">
      看原文
      <ExternalMark glyph={false} />
    </a>,
  );
  const link = screen.getByRole('link', { name: '看原文（另開分頁）' });
  expect(link.textContent).not.toContain('↗');
});

it('shows the arrow without claiming a new tab when the step stays in this tab', () => {
  render(
    <Link href="/cafeteria/1/order">
      前往店家網站點餐
      <ExternalMark newTab={false} />
    </Link>,
  );
  const link = screen.getByRole('link', { name: '前往店家網站點餐' });
  expect(link.querySelector('[aria-hidden="true"]')?.textContent).toBe(' ↗');
});

it('names a button that submits to another site the same way', () => {
  render(
    <button type="submit">
      搜尋學校館藏
      <ExternalMark />
    </button>,
  );
  expect(screen.getByRole('button', { name: '搜尋學校館藏（另開分頁）' })).toBeTruthy();
});

/** Every element that opens a new tab says so: with the mark, in its aria-label, or in its own words. */
it('marks every link in the web app that opens a new tab', () => {
  const src = join(process.cwd(), 'src');
  const files = (function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return walk(path);
      return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
    });
  })(src);
  const unmarked: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/target=(?:"_blank"|\{[^}]*'_blank'[^}]*\})/g)) {
      const start = source.lastIndexOf('<', match.index);
      const tag = /^<([A-Za-z][\w.]*)/.exec(source.slice(start))?.[1];
      if (!tag || tag === 'form') continue;
      const end = source.indexOf(`</${tag}>`, match.index);
      const element = source.slice(start, end);
      if (/ExternalMark|另開|新分頁/.test(element)) continue;
      if (/aria-label=\{?[`"'][^`"']*NEW_TAB_LABEL/.test(element)) continue;
      unmarked.push(`${relative(src, file)}:${source.slice(0, match.index).split('\n').length}`);
    }
  }
  expect(unmarked).toEqual([]);
});
