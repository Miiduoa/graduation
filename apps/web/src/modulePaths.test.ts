// @vitest-environment node
import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps extensionless TypeScript source imports unambiguous on case-insensitive filesystems', () => {
  const bySpecifier = new Map<string, string[]>();
  const files = readdirSync(new URL('.', import.meta.url), { encoding: 'utf8', recursive: true });
  for (const file of files) {
    if (!/\.tsx?$/.test(file) || /\.(?:test|spec)\.tsx?$/.test(file) || file.endsWith('.d.ts')) {
      continue;
    }
    const specifier = file.replace(/\.tsx?$/, '').toLowerCase();
    const matches = bySpecifier.get(specifier) ?? [];
    matches.push(file);
    bySpecifier.set(specifier, matches);
  }
  expect([...bySpecifier.values()].filter((matches) => matches.length > 1)).toEqual([]);
});
