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
const LOAD_ATTEMPTS = 5;
const LOAD_RETRY_MS = 20;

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

type LoadedSnapshot =
  | { kind: 'value'; loaded: AccessibilitySettings }
  | { kind: 'empty' }
  | { kind: 'unavailable'; error: unknown };

async function readAccessibilitySnapshot(): Promise<LoadedSnapshot> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    if (stored == null || stored === '') return { kind: 'empty' };
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind: 'unavailable', error: new Error('invalid accessibility snapshot') };
    }
    return {
      kind: 'value',
      loaded: { ...DEFAULT_SETTINGS, ...(parsed as Partial<AccessibilitySettings>) },
    };
  } catch (error) {
    return { kind: 'unavailable', error };
  }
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
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const hydrate = (loaded: AccessibilitySettings) => {
      const pending = pendingPatchesRef.current;
      pendingPatchesRef.current = {};
      const hadReset = resetBeforeHydrateRef.current;
      resetBeforeHydrateRef.current = false;
      const base = hadReset ? DEFAULT_SETTINGS : loaded;
      const merged = { ...base, ...pending };
      hydratedRef.current = true;
      applySettings(merged, Object.keys(pending).length > 0 || hadReset);
    };

    const attemptLoad = (remaining: number) => {
      void (async () => {
        const snapshot = await readAccessibilitySnapshot();
        if (cancelled) return;
        if (snapshot.kind === 'value') {
          hydrate(snapshot.loaded);
          return;
        }
        if (snapshot.kind === 'empty') {
          hydrate(DEFAULT_SETTINGS);
          return;
        }
        console.warn('[accessibility] Failed to load settings:', snapshot.error);
        if (remaining <= 1) return;
        retryTimer = setTimeout(() => attemptLoad(remaining - 1), LOAD_RETRY_MS);
      })();
    };

    attemptLoad(LOAD_ATTEMPTS);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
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
