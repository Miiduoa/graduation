import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { segmentTitle, TITLE_TEMPLATE } from '@/lib/routeTitle';

const app = join(process.cwd(), 'src/app');

/** Old addresses that only send the visitor on; they never show a page of their own. */
const REDIRECT_ONLY = new Set([
  'academics',
  'admin/students',
  'assistant',
  'auth/platform/class-workspace/[workspaceId]',
  'hub',
  'join',
  'learning',
  'me',
  'shops',
  'staff',
  'today',
  'today-v2',
]);

function filesNamed(name: string, dir: string = app): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesNamed(name, path);
    return entry.name === name ? [path] : [];
  });
}

const TITLE = /export const metadata[^=]*=[^;]*?\btitle: (segmentTitle\()?'([^']+)'/;

function ownTitle(file: string): string | null {
  if (!existsSync(file)) return null;
  return TITLE.exec(readFileSync(file, 'utf8'))?.[2] ?? null;
}

/** The title Next.js resolves: the page's own, else the nearest layout below the root. */
function titleOf(page: string): string | null {
  const own = ownTitle(page);
  if (own) return own;
  for (let dir = dirname(page); dir !== app; dir = dirname(dir)) {
    const inherited = ownTitle(join(dir, 'layout.tsx'));
    if (inherited) return inherited;
  }
  return null;
}

const routes = filesNamed('page.tsx').map((page) => ({ page, route: relative(app, dirname(page)) }));

it('names every page in the browser tab, in history and to a screen reader', () => {
  const untitled = routes
    .filter(({ route }) => route !== '' && !REDIRECT_ONLY.has(route))
    .filter(({ page }) => titleOf(page) === null)
    .map(({ route }) => route);
  expect(untitled).toEqual([]);
  expect(ownTitle(join(app, 'not-found.tsx'))).toBe('找不到這個頁面');
});

it('leaves the site name to the root template', () => {
  expect(TITLE_TEMPLATE).toBe('%s｜nuni');
  expect(readFileSync(join(app, 'layout.tsx'), 'utf8')).toContain(
    "title: { default: 'nuni｜課程與校園生活', template: TITLE_TEMPLATE }",
  );
  const named = routes
    .map(({ page, route }) => ({ route, title: titleOf(page) }))
    .filter(({ title }) => title !== null && /nuni|[|｜·]/.test(title))
    .map(({ route, title }) => `${route}: ${title}`);
  expect(named).toEqual([]);
});

it('hands the template on from every layout, so a nested page keeps the site name', () => {
  expect(segmentTitle('餐廳')).toEqual({ default: '餐廳', template: TITLE_TEMPLATE });
  const plain = filesNamed('layout.tsx')
    .filter((layout) => dirname(layout) !== app)
    .filter((layout) => {
      const match = TITLE.exec(readFileSync(layout, 'utf8'));
      return match !== null && match[1] === undefined;
    })
    .map((layout) => relative(app, layout));
  expect(plain).toEqual([]);
});

it('exempts only addresses that redirect and draw nothing', () => {
  for (const route of REDIRECT_ONLY) {
    const source = readFileSync(join(app, route, 'page.tsx'), 'utf8');
    expect(source, route).toMatch(/\bredirect\(/);
    expect(source, route).not.toMatch(/return\s*\(?\s*</);
  }
});
