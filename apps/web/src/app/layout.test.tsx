import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import RootLayout, { metadata, viewport } from './layout';

vi.mock('@/components/CampusProviders', () => ({
  CampusProviders: ({ children }: { children: ReactNode }) => (
    <div data-provider="campus-platform">{children}</div>
  ),
}));
vi.mock('@/components/ServiceWorkerRegistration', () => ({
  ServiceWorkerRegistration: () => null,
}));
vi.mock('@/components/AppearancePreferences', () => ({ AppearancePreferences: () => null }));
vi.mock('@/components/AuthGuard', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="campus-auth">{children}</div>
  ),
}));
vi.mock('@/components/ui', () => ({
  ToastProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="toast">{children}</div>
  ),
}));
vi.mock('@/features/nuni/NuniApp', () => ({
  NuniApp: () => {
    throw new Error('A course integration must not replace the full application');
  },
}));

afterEach(() => vi.unstubAllEnvs());

it('matches the browser chrome color to the page background in both themes', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <main>內容</main>
    </RootLayout>,
  );
  const document = new DOMParser().parseFromString(html, 'text/html');
  expect(
    document.querySelector('meta[name="msapplication-TileColor"]')?.getAttribute('content'),
  ).toBe('#f5f6f1');
  expect(viewport.themeColor).toEqual([
    { media: '(prefers-color-scheme: light)', color: '#f5f6f1' },
    { media: '(prefers-color-scheme: dark)', color: '#171f1b' },
  ]);
});

it('publishes nuni apple web app title without Campus One', () => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
  const html = renderToStaticMarkup(
    <RootLayout>
      <main>內容</main>
    </RootLayout>,
  );
  expect(metadata.appleWebApp).toMatchObject({ title: 'nuni' });
  expect(html).not.toMatch(/Campus One/i);
});

it('declares each head tag once, in metadata, and leaves the site name to the template', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <main>內容</main>
    </RootLayout>,
  );
  for (const repeated of ['apple-touch-icon', 'apple-mobile-web-app-title', 'apple-mobile-web-app-status-bar-style']) {
    expect(html, repeated).not.toContain(repeated);
  }
  expect(html).not.toContain('name="mobile-web-app-capable"');
  expect(metadata.title).toEqual({ default: 'nuni｜課程與校園生活', template: '%s｜nuni' });
  expect(String(metadata.metadataBase)).toBe('https://nuni.tw/');
  expect(metadata.twitter).toMatchObject({ card: 'summary' });
});

it.each(['nuni', 'firebase', ''])(
  'keeps original route children and nuni providers with NUNI_CLASSROOM_ENABLED=true and CAMPUS_BACKEND=%s',
  (backend) => {
    vi.stubEnv('CAMPUS_BACKEND', backend);
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
    const html = renderToStaticMarkup(
      <RootLayout>
        <main data-route="existing-campus-service">原有校園服務</main>
      </RootLayout>,
    );
    const document = new DOMParser().parseFromString(html, 'text/html');
    const child = document.querySelector('[data-route="existing-campus-service"]');
    expect(child?.textContent).toBe('原有校園服務');
    expect(child?.closest('[data-provider="toast"]')).toBeTruthy();
    expect(child?.closest('[data-provider="campus-platform"]')).toBeTruthy();
    expect(child?.closest('[data-provider="campus-auth"]')).toBeTruthy();
    expect(document.documentElement.lang).toBe('zh-Hant-TW');
  },
);
