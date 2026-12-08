import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';

const webRoot = path.resolve(__dirname, '../..');
const fixtureRoots: string[] = [];

function readConfiguration(root: string, name: string) {
  const filename = path.join(root, name);
  const source = ts.readConfigFile(filename, ts.sys.readFile);
  expect(source.error).toBeUndefined();
  const result = ts.parseJsonConfigFileContent(source.config, ts.sys, root, undefined, filename);
  expect(result.errors).toEqual([]);
  return result;
}

function isTestInput(filename: string) {
  return /\.(?:test|spec)\.[^/]+$/.test(filename) ||
    /\/__(?:tests|mocks|fixtures)__\//.test(filename) ||
    /\/vitest\.(?:config\.mts|setup\.ts)$/.test(filename);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('keeps every current application input and compiler check in the production configuration', () => {
  const full = readConfiguration(webRoot, 'tsconfig.json');
  const build = readConfiguration(webRoot, 'tsconfig.build.json');
  const fullInputs = new Set(full.fileNames);
  const inputs = new Set(build.fileNames);
  const omitted = full.fileNames.filter((filename) => !inputs.has(filename));
  expect(omitted.length).toBeGreaterThan(0);
  expect(omitted.filter((filename) => !isTestInput(filename))).toEqual([]);
  expect(build.fileNames.filter(isTestInput)).toEqual([]);
  expect(build.fileNames.filter((filename) => !fullInputs.has(filename))).toEqual([]);
  expect({ ...build.options, configFilePath: undefined }).toEqual({ ...full.options, configFilePath: undefined });
  expect(build.projectReferences).toEqual(full.projectReferences);
  // Next generates this file during typegen/build. The fixture below also checks
  // that it is discovered as an input when present.
  expect(build.raw.include).toContain('next-env.d.ts');
  expect(inputs.has(path.join(webRoot, 'next.config.ts'))).toBe(true);
  expect(inputs.has(path.join(webRoot, 'src/app/layout.tsx'))).toBe(true);
  expect(inputs.has(path.join(webRoot, 'src/app/global-error.tsx'))).toBe(true);
  // The standalone/CI command must continue to check the complete project.
  const manifest = JSON.parse(readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
  expect(manifest.scripts.typecheck).toContain('tsc -p tsconfig.json --noEmit');
});

it.each(['production', 'development'])('selects the appropriate config in %s without ignoring build errors', async (environment) => {
  vi.stubEnv('NODE_ENV', environment);
  const { default: config } = await import('../../next.config');
  expect(config.typescript?.tsconfigPath).toBe(environment === 'production' ? 'tsconfig.build.json' : 'tsconfig.json');
  expect(config.typescript?.ignoreBuildErrors).not.toBe(true);
});

it('retains generated route types and still checks fixtures imported by application code', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'nuni-build-typecheck-'));
  fixtureRoots.push(root);
  for (const name of ['tsconfig.json', 'tsconfig.build.json']) {
    writeFileSync(path.join(root, name), readFileSync(path.join(webRoot, name)));
  }
  const files = {
    'next-env.d.ts': '',
    'vitest.config.mts': 'export {};',
    'vitest.setup.ts': 'export {};',
    'src/app/page.ts': "export { value } from '../__fixtures__/sample';",
    'src/application.mts': 'export const value = true;',
    'src/test-helper.ts': 'export const helper = true;',
    'src/__fixtures__/sample.ts': 'export const value: string = 123;',
    'src/page.test.ts': 'export const fixture = true;',
    '.next/types/validator.ts': 'export {};',
    '.next/dev/types/routes.d.ts': 'export {};',
  };
  for (const [name, source] of Object.entries(files)) {
    const filename = path.join(root, name);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, source);
  }
  const full = readConfiguration(root, 'tsconfig.json');
  expect(full.fileNames).toEqual(expect.arrayContaining([
    path.join(root, 'vitest.config.mts'), path.join(root, 'vitest.setup.ts'),
  ]));
  const config = readConfiguration(root, 'tsconfig.build.json');
  const relativeInputs = config.fileNames.map((filename) => path.relative(root, filename));
  expect(relativeInputs).toEqual(expect.arrayContaining([
    'next-env.d.ts', 'src/app/page.ts', 'src/test-helper.ts', 'src/application.mts',
    '.next/types/validator.ts', '.next/dev/types/routes.d.ts',
  ]));
  expect(relativeInputs).not.toContain('src/page.test.ts');
  expect(relativeInputs).not.toContain('src/__fixtures__/sample.ts');
  expect(relativeInputs).not.toContain('vitest.config.mts');
  expect(relativeInputs).not.toContain('vitest.setup.ts');
  // exclude controls root discovery, not transitive imports. A production
  // dependency with a bad type must still fail even if it lives under fixtures.
  const program = ts.createProgram(config.fileNames, {
    ...config.options, incremental: false, types: [], noLib: true,
  });
  expect(program.getSemanticDiagnostics().some((diagnostic) =>
    diagnostic.code === 2322 && diagnostic.file?.fileName === path.join(root, 'src/__fixtures__/sample.ts'),
  )).toBe(true);
});
