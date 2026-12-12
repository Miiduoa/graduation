import { AssistantEnabledProvider } from '@/components/AssistantEnabledProvider';
import { nuniEnabled } from '@/lib/nuni/server';
import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import type { Metadata, Viewport } from 'next';
import { ServiceWorkerRegistration } from '@/components/ServiceWorkerRegistration';
import { PWAInstallObserver } from '@/components/PWAInstallObserver';
import { AuthProvider } from '@/components/AuthGuard';
import { ToastProvider } from '@/components/ui';
import { AppearancePreferences } from '@/components/AppearancePreferences';
import { appearanceBootstrap } from '@/lib/appearanceBootstrap';
import { themeChromeColors } from '@/lib/webPreferences';
import { CampusProviders } from '@/components/CampusProviders';
import { CookieConsentNotice } from '@/components/privacy/CookiePreferences';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  applicationName: 'nuni',
  title: 'nuni｜課程與校園生活',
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
  },
  twitter: {
    card: 'summary_large_image',
    title: 'nuni',
    description: '課程、待辦與校園資訊',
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
        <link rel="apple-touch-icon" href="/icons/icon-180x180.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="nuni" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-TileColor" content={themeChromeColors.light} />
        <meta name="msapplication-tap-highlight" content="no" />
      </head>
      <body>
        <AppearancePreferences />
        <ServiceWorkerRegistration />
        <PWAInstallObserver />
        <CookieConsentNotice />
        <AuthProvider>
          <ToastProvider position="top-center">
            <SchoolLmsReadonlyProvider
              enabled={isSchoolLmsReadonlyEnabled()}
              integrationEnabled={isTronClassIntegrationEnabled()}
            >
              <AssistantEnabledProvider
                enabled={nuniEnabled() && process.env.CAMPUS_ASSISTANT_ENABLED === 'true'}
              >
                <CampusProviders>
                  {children}
                  <CookieConsentNotice />
                </CampusProviders>
              </AssistantEnabledProvider>
            </SchoolLmsReadonlyProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
