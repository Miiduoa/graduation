import { AssistantEnabledProvider } from '@/components/AssistantEnabledProvider';
import { FoodCounterEnabledProvider } from '@/components/FoodCounterEnabledProvider';
import { isFoodCounterEnabled } from '@/lib/foodCounter/enabled';
import { nuniEnabled } from '@/lib/nuni/server';
import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import type { Metadata, Viewport } from 'next';
import { ServiceWorkerRegistration } from '@/components/ServiceWorkerRegistration';
import { PWAInstallObserver } from '@/components/PWAInstallObserver';
import { HistoryNavigationGuard } from '@/components/HistoryNavigationGuard';
import { NavigationFocus } from '@/components/NavigationFocus';
import { AuthProvider } from '@/components/AuthGuard';
import { ToastProvider } from '@/components/ui';
import { AppearancePreferences } from '@/components/AppearancePreferences';
import { EnglishInterface } from '@/components/EnglishInterface';
import { appearanceBootstrap } from '@/lib/appearanceBootstrap';
import { themeChromeColors } from '@/lib/webPreferences';
import { CampusProviders } from '@/components/CampusProviders';
import { CookieConsentNotice } from '@/components/privacy/CookiePreferences';
import { SITE_PREVIEW_IMAGE } from '@/lib/publicPageMetadata';
import { SITE_ORIGIN } from '@/lib/publicSitemap';
import { TITLE_TEMPLATE } from '@/lib/routeTitle';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  applicationName: 'nuni',
  // A page names itself; the template adds the site. The front page keeps the default.
  title: { default: 'nuni｜課程與校園生活', template: TITLE_TEMPLATE },
  description: '課程、校園資訊與跨校交流，接續每天的學習與生活',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'nuni',
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    type: 'website',
    locale: 'zh_TW',
    siteName: 'nuni',
    title: 'nuni｜課程與校園生活',
    description: '課程、校園資訊與跨校交流，接續每天的學習與生活',
    images: [SITE_PREVIEW_IMAGE],
  },
  // The preview image is the square brand mark, so the card is the small one.
  twitter: {
    card: 'summary',
    title: 'nuni｜課程與校園生活',
    description: '課程、校園資訊與跨校交流，接續每天的學習與生活',
    images: [SITE_PREVIEW_IMAGE.url],
  },
  icons: {
    icon: [
      { url: '/icons/icon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-180x180.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: themeChromeColors.light },
    { media: '(prefers-color-scheme: dark)', color: themeChromeColors.dark },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant-TW" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceBootstrap }} />
        {/* Only what `metadata` above does not emit; the rest is declared there once. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="msapplication-TileColor" content={themeChromeColors.light} />
        <meta name="msapplication-tap-highlight" content="no" />
      </head>
      <body>
        <AppearancePreferences />
        <EnglishInterface />
        <ServiceWorkerRegistration />
        <PWAInstallObserver />
        <HistoryNavigationGuard />
        <NavigationFocus />
        <AuthProvider>
          <ToastProvider position="top-center">
            <SchoolLmsReadonlyProvider
              enabled={isSchoolLmsReadonlyEnabled()}
              integrationEnabled={isTronClassIntegrationEnabled()}
            >
              <AssistantEnabledProvider
                enabled={nuniEnabled() && process.env.CAMPUS_ASSISTANT_ENABLED === 'true'}
              >
                <FoodCounterEnabledProvider enabled={isFoodCounterEnabled()}>
                  <CampusProviders>
                    {children}
                    <CookieConsentNotice />
                  </CampusProviders>
                </FoodCounterEnabledProvider>
              </AssistantEnabledProvider>
            </SchoolLmsReadonlyProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
