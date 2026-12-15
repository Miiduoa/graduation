import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'globals.css'), 'utf8');

describe('globals.css', () => {
  it('draws no focus ring around the programmatically focused main landmark', () => {
    expect(css).toMatch(/main\[tabindex='-1'\]:focus\s*\{[^}]*outline:\s*none/);
  });

  it('does not scale aria-disabled bare buttons on press', () => {
    expect(css).toContain(
      ":where(button:not([class]):not(:disabled):not([aria-disabled='true']):active)",
    );
    expect(css).not.toContain(':where(button:not([class]):not(:disabled):active)');
  });

  it('gives bare buttons a pressed background under prefers-reduced-motion', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  html {'));
    expect(block).toMatch(
      /:where\(button:not\(\[class\]\):not\(:disabled\):not\(\[aria-disabled='true'\]\):active\)\s*\{[^}]*background:\s*var\(--panel2\)/,
    );
  });

  it("gives bare buttons a pressed background under :root[data-reduced-motion='true']", () => {
    expect(css).toMatch(
      /:where\(\s*:root\[data-reduced-motion='true'\]\s*button:not\(\[class\]\):not\(:disabled\):not\(\[aria-disabled='true'\]\):active\s*\)\s*\{[^}]*background:\s*var\(--panel2\)/,
    );
  });
});
