import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { publicPageMetadata, SITE_PREVIEW_IMAGE } from './publicPageMetadata';
import { PUBLIC_SITEMAP_PATHS } from './publicSitemap';

it('describes a public page by its own title, address and link preview', () => {
  const metadata = publicPageMetadata({
    title: '隱私政策',
    description: 'nuni 隱私政策',
    path: '/privacy',
  });
  expect(metadata.title).toBe('隱私政策');
  expect(metadata.description).toBe('nuni 隱私政策');
  expect(metadata.alternates).toEqual({ canonical: '/privacy' });
  expect(metadata.openGraph).toMatchObject({
    title: '隱私政策｜nuni',
    description: 'nuni 隱私政策',
    url: '/privacy',
    siteName: 'nuni',
    images: [SITE_PREVIEW_IMAGE],
  });
  expect(metadata.twitter).toMatchObject({
    card: 'summary',
    title: '隱私政策｜nuni',
    description: 'nuni 隱私政策',
    images: [SITE_PREVIEW_IMAGE.url],
  });
});

it('gives every page in the sitemap the address the sitemap lists', () => {
  for (const path of PUBLIC_SITEMAP_PATHS.filter((entry) => entry !== '/')) {
    const source = readFileSync(join(process.cwd(), 'src/app', path, 'page.tsx'), 'utf8');
    expect(source, path).toContain(`path: '${path}'`);
  }
});

it('points the link preview at an image the site serves', () => {
  expect(existsSync(join(process.cwd(), 'public', SITE_PREVIEW_IMAGE.url))).toBe(true);
});
