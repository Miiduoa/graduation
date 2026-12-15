import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  const source = readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('history navigation styles', () => {
  const css = read('../app/globals.css');

  it('makes every page view-transition pseudo-element instant after popstate', () => {
    for (const part of ['group', 'old', 'new']) {
      const pattern = new RegExp(
        `:root\\[data-history-navigation='true'\\]::view-transition-${part}\\(\\*\\)`,
      );
      expect(css).toMatch(pattern);
    }
    expect(css).toMatch(
      /:root\[data-history-navigation='true'\]::view-transition-new\(\*\)\s*\{[^}]*animation-duration:\s*0s\s*!important/,
    );
  });

  it('keeps the reduced-motion view-transition rules', () => {
    expect(css).toMatch(
      /:root\[data-reduced-motion='true'\]::view-transition-group\(\*\)/,
    );
  });
});

describe('scroll containment', () => {
  const css = read('../app/globals.css');

  it('contains horizontal scroll rows and dialogs', () => {
    expect(css).toMatch(/\[data-scroll-row\]\s*\{[^}]*overscroll-behavior-x:\s*contain/);
    expect(css).toMatch(/dialog,[^{]*\[role='dialog'\][^{]*\{[^}]*overscroll-behavior:\s*contain/);
  });

  it('contains the shared table scroller', () => {
    expect(read('./ui/Kit.module.css')).toMatch(
      /\.tableWrap\s*\{[^}]*overscroll-behavior-x:\s*contain/,
    );
  });

  it('never disables page overscroll, which would remove pull-to-reload in standalone mode', () => {
    expect(css).not.toMatch(/overscroll-behavior[^;]*:\s*none/);
  });
});

describe('offline banner motion', () => {
  const css = read('./SystemNotice.module.css');

  it('fades in and honours both reduced-motion switches', () => {
    expect(css).toMatch(/\.offline\s*\{[^}]*animation:\s*offlineIn/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.offline\s*\{\s*animation:\s*none/,
    );
    expect(css).toMatch(
      /:global\(:root\[data-reduced-motion='true'\]\) \.offline\s*\{\s*animation:\s*none/,
    );
  });
});

describe('skeleton appearance', () => {
  it('delays the placeholder so quick loads do not flash it', () => {
    expect(read('./ui/Skeleton.module.css')).toMatch(
      /\.skeleton\s*\{[^}]*animation:\s*appear\s+var\(--duration-fast\)/,
    );
  });
});
