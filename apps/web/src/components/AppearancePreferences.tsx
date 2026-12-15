'use client';

import { useWebLanguage } from '@/lib/useWebLanguage';
import { useEffect } from 'react';
import {
  applyBrowserThemeColor,
  applyWebAppearancePreferences,
  defaultWebPreferences,
  readStoredWebPreferences,
  webPreferencesStorageKey,
} from '@/lib/webPreferences';

export function AppearancePreferences() {
  const t = useWebLanguage();
  useEffect(() => { document.documentElement.lang = t('zh-Hant-TW', 'en'); }, [t]);
  useEffect(() => {
    const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
    const applyStored = () => {
      let preferences = defaultWebPreferences;
      try {
        preferences = readStoredWebPreferences(window.localStorage);
      } catch {
        // Storage can be unavailable in a restricted browser session.
      }
      applyWebAppearancePreferences(document, preferences.appearance, systemTheme.matches);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === webPreferencesStorageKey) applyStored();
    };
    applyStored();
    // Client navigation can replace viewport metadata while this layout stays mounted.
    const themeMetaSelector = 'meta[name="theme-color"]';
    const themeMetadata = new MutationObserver((records) => {
      const changed = records.some((record) => record.type === 'attributes'
        ? record.target instanceof Element && record.target.matches(themeMetaSelector)
        : Array.from(record.addedNodes).some((node) => node instanceof Element && (
          node.matches(themeMetaSelector) || node.querySelector(themeMetaSelector)
        )));
      if (!changed) return;
      // Follow the displayed theme without resetting a current appearance preview.
      const theme = document.documentElement.dataset.theme;
      applyBrowserThemeColor(document, theme === 'dark' || (theme !== 'light' && systemTheme.matches));
    });
    themeMetadata.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['content', 'media', 'name'],
    });
    window.addEventListener('storage', onStorage);
    systemTheme.addEventListener('change', applyStored);
    return () => {
      themeMetadata.disconnect();
      window.removeEventListener('storage', onStorage);
      systemTheme.removeEventListener('change', applyStored);
    };
  }, []);
  return null;
}
