import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'globals.css'), 'utf8');

describe('globals.css', () => {
  it('draws no focus ring around the programmatically focused main landmark', () => {
    expect(css).toMatch(/main\[tabindex='-1'\]:focus\s*\{[^}]*outline:\s*none/);
  });

  it('excludes disabled and aria-disabled bare buttons from the press feedback', () => {
    expect(css).toContain(
      ":where(button:not([class]):not(:disabled):not([aria-disabled='true']):active)",
    );
    expect(css).not.toContain(':where(button:not([class]):not(:disabled):active)');
  });

  it('gives bare buttons a pressed background colour with the fast transition', () => {
    expect(css).toMatch(
      /:where\(button:not\(\[class\]\)\)\s*\{[^}]*transition:\s*background-color var\(--duration-fast\)/,
    );
    expect(css).toMatch(
      /:where\(button:not\(\[class\]\):not\(:disabled\):not\(\[aria-disabled='true'\]\):active\)\s*\{[^}]*background:\s*var\(--panel2\)/,
    );
  });

  it('never scales or transforms bare buttons on press', () => {
    const rules = css.match(/:where\(\s*button:not\(\[class\]\)[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThanOrEqual(2);
    for (const rule of rules) {
      expect(rule).not.toMatch(/transform|scale\(|--spring-lift|--duration-press/);
    }
    expect(css).not.toMatch(/button:not\(\[class\]\)[^{]*:active[^{]*\{[^}]*transform/);
  });

  it('keeps the bare-button press background and drops its transition under prefers-reduced-motion', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  html {'));
    // The pressed background lives in the unconditional rule, so it still applies;
    // the blanket rule below zeroes the colour transition.
    expect(block).toMatch(/\*::after\s*\{[^}]*transition-duration:\s*0s\s*!important/);
    expect(block).not.toMatch(/button:not\(\[class\]\)[^{]*\{[^}]*transform/);
  });

  it("drops the bare-button transition under :root[data-reduced-motion='true']", () => {
    expect(css).toMatch(
      /:root\[data-reduced-motion='true'\] \*,[^{]*:root\[data-reduced-motion='true'\] \*::after\s*\{[^}]*transition-duration:\s*0s\s*!important/,
    );
  });
});
