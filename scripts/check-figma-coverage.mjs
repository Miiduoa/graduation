#!/usr/bin/env node
/**
 * Static design/source inventory guard. Passing this check does not validate
 * pixels, interactions, a backend capability, a device, or a deployed build.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultMatrix = 'docs/design/figma-page-coverage-20261212.json';

function walkFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(child) : [child];
  });
}

function relativeFile(root, filename) {
  return path.relative(root, filename).split(path.sep).join('/');
}

function routeForPage(filename) {
  const route = filename.replace(/^apps\/web\/src\/app/, '').replace(/\/page\.tsx$/, '');
  return route || '/';
}

function uniqueEntries(entries, key, label, problems) {
  const seen = new Set();
  for (const item of entries) {
    if (!item[key] || seen.has(item[key])) problems.push(`${label}: missing or duplicate ${key}: ${item[key]}`);
    seen.add(item[key]);
  }
  return seen;
}

function sameSet(actual, recorded, label, problems) {
  for (const entry of actual) if (!recorded.has(entry)) problems.push(`${label}: missing from inventory: ${entry}`);
  for (const entry of recorded) if (!actual.has(entry)) problems.push(`${label}: inventory entry no longer exists: ${entry}`);
}

export function checkFigmaCoverage(matrix, root = repositoryRoot) {
  const problems = [];
  if (matrix.schemaVersion !== 1) problems.push('Unsupported matrix schema version');
  const frames = matrix.frames ?? [];
  const routes = matrix.webRoutes ?? [];
  const native = matrix.nativeCanonicalRoutes ?? [];
  const frameCodes = uniqueEntries(frames, 'code', 'Figma frames', problems);
  uniqueEntries(frames, 'nodeId', 'Figma frames', problems);
  const routeNames = uniqueEntries(routes, 'route', 'Web routes', problems);
  uniqueEntries(routes, 'sourceFile', 'Web routes', problems);
  const nativeNames = uniqueEntries(native, 'route', 'Native canonical routes', problems);
  const nativeRouteNames = new Set([
    ...nativeNames,
    ...(matrix.nativeLiteralScreenRegistrations ?? []).map((entry) => entry.name),
  ]);
  const sourcePaths = new Set();
  const frameManifest = matrix.source?.productFrameManifest ?? [];
  const manifestCodes = uniqueEntries(frameManifest, 'code', 'Live Figma metadata manifest', problems);
  sameSet(manifestCodes, frameCodes, 'Live Figma metadata manifest', problems);
  const manifestByCode = new Map(frameManifest.map((entry) => [entry.code, entry]));

  for (const frame of frames) {
    const original = manifestByCode.get(frame.code);
    for (const key of ['nodeId', 'name', 'pageId']) {
      if (original?.[key] !== frame[key]) problems.push(`Live Figma metadata ${key} mismatch: ${frame.code}`);
    }
    if (!/^[MND]\d{2,3}$/.test(frame.code)) problems.push(`Invalid design code: ${frame.code}`);
    if (!/^\d+:\d+$/.test(frame.nodeId)) problems.push(`Invalid Figma node: ${frame.code}`);
    if (!frame.figmaUrl?.endsWith(`?node-id=${frame.nodeId?.replace(':', '-')}`)) {
      problems.push(`Figma URL does not match the recorded node: ${frame.code}`);
    }
    if (!matrix.families?.[frame.family]) problems.push(`Unmapped family: ${frame.code}`);
    if (!frame.sourceFiles?.length && !frame.knownCapabilityGap?.trim()) {
      problems.push(`No source or explicit capability gap: ${frame.code}`);
    }
    if (!frame.nextWork?.trim()) problems.push(`No concrete follow-up recorded: ${frame.code}`);
    if (frame.evidenceLevel !== 'static-source-mapping') problems.push(`Invalid evidence level: ${frame.code}`);
    for (const acceptance of ['visualAcceptance', 'interactionAcceptance', 'productionAcceptance']) {
      if (frame[acceptance] !== 'unverified') {
        problems.push(`This static baseline cannot claim ${acceptance}: ${frame.code}`);
      }
    }
    if (frame.proposal !== frame.name.includes('部分操作提案')) {
      problems.push(`Proposal marker does not match Figma frame: ${frame.code}`);
    }
    for (const source of frame.sourceFiles ?? []) sourcePaths.add(source);
    for (const route of frame.webRoutes ?? []) if (!routeNames.has(route)) problems.push(`Frame references an unlisted Web route: ${frame.code} -> ${route}`);
    for (const route of frame.nativeRoutes ?? []) if (!nativeRouteNames.has(route)) problems.push(`Frame references an unlisted native route: ${frame.code} -> ${route}`);
  }

  for (const source of sourcePaths) {
    const fullPath = path.resolve(root, source);
    if (!fullPath.startsWith(`${path.resolve(root)}${path.sep}`) || !existsSync(fullPath)) {
      problems.push(`Missing or unsafe source path: ${source}`);
    }
  }

  const actualPages = walkFiles(path.join(root, 'apps/web/src/app'))
    .filter((filename) => path.basename(filename) === 'page.tsx')
    .map((filename) => relativeFile(root, filename));
  sameSet(new Set(actualPages.map(routeForPage)), routeNames, 'Web routes', problems);
  sameSet(new Set(actualPages), new Set(routes.map((route) => route.sourceFile)), 'Web route files', problems);
  for (const route of routes) {
    if (routeForPage(route.sourceFile) !== route.route) problems.push(`Web route/file mismatch: ${route.route}`);
    const matching = new Set(frames.filter((frame) => frame.webRoutes?.includes(route.route)).map((frame) => frame.code));
    sameSet(matching, new Set(route.designCodes), `Web design references ${route.route}`, problems);
    if (!route.designCodes.length && route.coverage !== 'existing-route-no-dedicated-frame') {
      problems.push(`Unmapped route needs an explicit design gap: ${route.route}`);
    }
    if (!route.nextWork?.trim()) problems.push(`Route has no follow-up: ${route.route}`);
  }

  const registry = readFileSync(path.join(root, 'apps/mobile/src/utils/routeRegistry.ts'), 'utf8');
  const registryBody = registry.split('export const ROUTE_TO_TAB:')[1]?.split('= {')[1]?.split('\n};')[0];
  if (!registryBody) problems.push('Cannot resolve the native ROUTE_TO_TAB registry');
  const actualNative = new Map([...String(registryBody).matchAll(/^\s*([\p{L}\p{N}_$]+)\s*:\s*['"]([^'"]+)['"],/gmu)]
    .map((match) => [match[1], match[2]]));
  sameSet(new Set(actualNative.keys()), nativeNames, 'Native canonical routes', problems);
  for (const entry of native) {
    if (actualNative.get(entry.route) !== entry.canonicalTab) problems.push(`Native tab mismatch: ${entry.route}`);
    for (const code of entry.designCodes) if (!frameCodes.has(code)) problems.push(`Native route references an unknown frame: ${entry.route} -> ${code}`);
    const matching = new Set(frames.filter((frame) => frame.nativeRoutes?.includes(entry.route)).map((frame) => frame.code));
    sameSet(matching, new Set(entry.designCodes), `Native design references ${entry.route}`, problems);
    if (!entry.designCodes.length && entry.coverage !== 'existing-route-no-dedicated-frame') {
      problems.push(`Native route needs an explicit design gap: ${entry.route}`);
    }
  }

  const counts = {
    totalFrames: frames.length,
    mobileWebFrames: frames.filter((frame) => frame.code.startsWith('M')).length,
    nativeFrames: frames.filter((frame) => frame.code.startsWith('N')).length,
    desktopFrames: frames.filter((frame) => frame.code.startsWith('D')).length,
    proposalFrames: frames.filter((frame) => frame.proposal).length,
    webRoutes: routes.length,
    webRoutesWithFlowMapping: routes.filter((route) => route.designCodes.length > 0).length,
    webRoutesWithoutDedicatedFrame: routes.filter((route) => route.designCodes.length === 0).length,
    nativeCanonicalRoutes: native.length,
  };
  for (const [name, count] of Object.entries(counts)) {
    if (matrix.summary?.[name] !== count) problems.push(`Stale summary ${name}: expected ${count}`);
  }
  return { ok: problems.length === 0, evidence: 'static mapping only', counts, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const matrixPath = path.resolve(repositoryRoot, process.argv[2] ?? defaultMatrix);
    const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
    const result = checkFigmaCoverage(matrix);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
