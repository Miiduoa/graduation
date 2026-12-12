import type { Metadata } from 'next';

/** The square brand mark, shown beside a shared link. */
export const SITE_PREVIEW_IMAGE = { url: '/icons/icon-512x512.png', width: 512, height: 512, alt: 'nuni' };

/**
 * Metadata for a page anyone can open without signing in. Its link preview and its
 * preferred address describe that page rather than the front page.
 */
export function publicPageMetadata(page: { title: string; description: string; path: string }): Metadata {
  const preview = { title: `${page.title}｜nuni`, description: page.description };
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      type: 'website',
      locale: 'zh_TW',
      siteName: 'nuni',
      url: page.path,
      images: [SITE_PREVIEW_IMAGE],
      ...preview,
    },
    twitter: { card: 'summary', images: [SITE_PREVIEW_IMAGE.url], ...preview },
  };
}
