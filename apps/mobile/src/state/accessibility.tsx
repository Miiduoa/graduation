import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setUserTextScale } from '../ui/theme';

export type TextSize = 'small' | 'medium' | 'large' | 'xlarge';
export type ContrastMode = 'normal' | 'high';
export type ColorBlindMode = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';

export type AccessibilitySettings = {
  textSize: TextSize;
  contrastMode: ContrastMode;
  reduceMotion: boolean;
  boldText: boolean;
  hapticFeedback: boolean;
  screenReaderHints: boolean;
  autoReadAnnouncements: boolean;
  colorBlindMode: ColorBlindMode;
};

const STORAGE_KEY = '@accessibility_settings';

const DEFAULT_SETTINGS: AccessibilitySettings = {
  textSize: 'medium',
  contrastMode: 'normal',
  reduceMotion: false,
  boldText: false,
  hapticFeedback: true,
  screenReaderHints: true,
  autoReadAnnouncements: false,
  colorBlindMode: 'none',
};

export const TEXT_SCALE_MAP: Record<TextSize, number> = {
  small: 0.85,
  medium: 1,
  large: 1.2,
  xlarge: 1.5,
};

type AccessibilityContextValue = {
  settings: AccessibilitySettings;
  textScale: number;
  isHighContrast: boolean;
  isReduceMotion: boolean;
  isBoldText: boolean;
  updateSetting: <K extends keyof AccessibilitySettings>(
    key: K,
    value: AccessibilitySettings[K],
  ) => void;
  resetToDefaults: () => void;
};

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

function persistSettings(settings: AccessibilitySettings): void {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settings)).catch((e) => {
    console.warn('[accessibility] Failed to save settings:', e);
  });
}

export function AccessibilityProvider(props: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AccessibilitySettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  const hydratedRef = useRef(false);
  const pendingPatchesRef = useRef<Partial<AccessibilitySettings>>({});
  const resetBeforeHydrateRef = useRef(false);

  settingsRef.current = settings;

  const applySettings = useCallback((next: AccessibilitySettings, persist: boolean) => {
    settingsRef.current = next;
    setSettings(next);
    if (persist) persistSettings(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loaded = DEFAULT_SETTINGS;
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (cancelled) return;
        if (stored) {
          loaded = { ...DEFAULT_SETTINGS, ...JSON.parse(stored) };
        }
      } catch (e) {
        console.warn('[accessibility] Failed to load settings:', e);
        if (cancelled) return;
      }
      const pending = pendingPatchesRef.current;
      pendingPatchesRef.current = {};
      const hadReset = resetBeforeHydrateRef.current;
      resetBeforeHydrateRef.current = false;
      const base = hadReset ? DEFAULT_SETTINGS : loaded;
      const merged = { ...base, ...pending };
      hydratedRef.current = true;
      applySettings(merged, Object.keys(pending).length > 0 || hadReset);
    })();
    return () => {
      cancelled = true;
    };
  }, [applySettings]);

  const updateSetting = useCallback(
    <K extends keyof AccessibilitySettings>(key: K, value: AccessibilitySettings[K]) => {
      if (!hydratedRef.current) {
        pendingPatchesRef.current = { ...pendingPatchesRef.current, [key]: value };
        applySettings({ ...settingsRef.current, [key]: value }, false);
        return;
      }
      applySettings({ ...settingsRef.current, [key]: value }, true);
    },
    [applySettings],
  );

  const resetToDefaults = useCallback(() => {
    if (!hydratedRef.current) {
      resetBeforeHydrateRef.current = true;
      pendingPatchesRef.current = {};
      applySettings(DEFAULT_SETTINGS, false);
      return;
    }
    applySettings(DEFAULT_SETTINGS, true);
  }, [applySettings]);

  useEffect(() => {
    setUserTextScale(TEXT_SCALE_MAP[settings.textSize] ?? 1);
  }, [settings.textSize]);

  useEffect(() => {
    return () => {
      setUserTextScale(1);
    };
  }, []);

  const value = useMemo<AccessibilityContextValue>(
    () => ({
      settings,
      textScale: TEXT_SCALE_MAP[settings.textSize],
      isHighContrast: settings.contrastMode === 'high',
      isReduceMotion: settings.reduceMotion,
      isBoldText: settings.boldText,
      updateSetting,
      resetToDefaults,
    }),
    [settings, updateSetting, resetToDefaults],
  );

  return (
    <AccessibilityContext.Provider value={value}>{props.children}</AccessibilityContext.Provider>
  );
}

export function useAccessibility() {
  const ctx = useContext(AccessibilityContext);
  if (!ctx) throw new Error('useAccessibility must be used within AccessibilityProvider');
  return ctx;
}

/** Shared chrome also runs in previews that omit this provider. */
export function useOptionalAccessibility() {
  return useContext(AccessibilityContext);
}

export function useTextScale(): number {
  return useAccessibility().textScale;
}
