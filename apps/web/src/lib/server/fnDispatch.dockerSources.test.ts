// @vitest-environment node
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const backendRoot = join(root, 'backend/functions');
const generatedRoot = join(backendRoot, 'generated/shared');
const imports = /\b(?:from\s+|(?:import|require)\s*\(\s*|import\s+)(['"])([^'"]+)\1/g;

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function copiedBackendSources(recipe: string): string[] {
  return [...read(`deploy/web/${recipe}`).matchAll(/^COPY\s+(.+)$/gm)].flatMap((match) => {
    const parts = match[1].trim().split(/\s+/);
    return parts.slice(0, -1).filter((part) => part.startsWith('backend/functions') && part.endsWith('.js'));
  });
}

function dockerignoreBackendFiles(recipe: string): string[] {
  return read(`deploy/web/${recipe}.dockerignore`)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('!backend/functions/') && line.endsWith('.js'))
    .map((line) => line.slice(1));
}

function webImportedBackendFiles(): string[] {
  const pending: string[] = [];
  const checked = new Set<string>();
  const found = new Set<string>();

  function checkImports(file: string) {
    for (const match of read(file).matchAll(imports)) {
      const specifier = match[2];
      if (!specifier.startsWith('.')) continue;
      const target = resolve(root, dirname(file), specifier);
      if (!target.startsWith(`${backendRoot}${sep}`)) continue;
      if (target.startsWith(`${generatedRoot}${sep}`)) {
        const sharedSource = relative(generatedRoot, target).replace(/\.js$/, '') + '.ts';
        expect(existsSync(join(root, 'packages/shared/src', sharedSource))).toBe(true);
        continue;
      }
      const dependency = relative(root, createRequire(join(root, file)).resolve(specifier))
        .split(sep)
        .join('/');
      found.add(dependency);
      if (!checked.has(dependency)) pending.push(dependency);
    }
  }

  function scan(directory: string) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory() && !['node_modules', '.next', '__tests__', '__mocks__'].includes(entry.name)) {
        scan(file);
      } else if (
        entry.isFile() &&
        /\.[cm]?[jt]sx?$/.test(entry.name) &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
      ) {
        checkImports(file);
      }
    }
  }

  scan('apps/web/src');
  while (pending.length) {
    const file = pending.pop()!;
    if (checked.has(file)) continue;
    checked.add(file);
    checkImports(file);
  }
  return [...found].sort();
}

it('Docker nuni-web recipes copy every backend/functions file the web app imports', () => {
  const imported = webImportedBackendFiles();
  expect(imported).toEqual(expect.arrayContaining([
    'backend/functions/courseVerification.js',
    'backend/functions/teacherAppeals.js',
    'backend/functions/accountLifecycle.js',
    'backend/functions/tronClassSchoolSession.js',
  ]));
  for (const recipe of ['Dockerfile', 'Dockerfile.nuni']) {
    const copied = copiedBackendSources(recipe);
    const allowed = dockerignoreBackendFiles(recipe);
    for (const file of imported) {
      expect(copied, `${recipe} COPY missing ${file}`).toContain(file);
      expect(allowed, `${recipe}.dockerignore missing ${file}`).toContain(file);
    }
  }
});
