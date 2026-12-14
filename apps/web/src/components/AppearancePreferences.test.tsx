import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppearancePreferences } from './AppearancePreferences';
import { appearanceBootstrap } from '@/lib/appearanceBootstrap';
import {
  defaultWebPreferences,
  resolveAccentPalette,
  webPreferencesStorageKey,
} from '@/lib/webPreferences';

let systemDark = false;
let change: (() => void) | undefined;
const remove = vi.fn();
const setPreferences = (appearance: Record<string, unknown>) =>
  localStorage.setItem(
    webPreferencesStorageKey,
    JSON.stringify({
      ...defaultWebPreferences,
      appearance: { ...defaultWebPreferences.appearance, ...appearance },
    }),
  );
beforeEach(() => {
  systemDark = false;
  change = undefined;
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-reduced-motion');
  document.documentElement.removeAttribute('data-density');
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return systemDark;
    },
    addEventListener: (_: string, listener: () => void) => {
      change = listener;
    },
    removeEventListener: remove,
  }));
});
afterEach(() => vi.unstubAllGlobals());
it('restores saved appearance on a direct entry without mounting settings', () => {
  setPreferences({ theme: 'dark', fontSize: 'large', animations: false });
  render(<AppearancePreferences />);
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.documentElement.style.getPropertyValue('--brand')).toBe('');
  expect(document.documentElement.style.getPropertyValue('--font-body-size')).toBe('1.125rem');
  expect(document.documentElement.dataset.reducedMotion).toBe('true');
});
it('updates all open pages after another tab changes or clears preferences', () => {
  render(<AppearancePreferences />);
  act(() => {
    setPreferences({ theme: 'dark', compactMode: true });
    window.dispatchEvent(new StorageEvent('storage', { key: webPreferencesStorageKey }));
  });
  expect(document.documentElement.dataset.theme).toBe('dark');
  act(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
  });
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  expect(document.documentElement.dataset.density).toBe('comfortable');
  expect(document.documentElement.style.getPropertyValue('--font-body-size')).toBe('1rem');
  expect(document.documentElement.style.getPropertyValue('--font-body-sm-size')).toBe('0.875rem');
});
it('matches the browser chrome to the chosen theme and follows later system changes', () => {
  const metas = ['light', 'dark'].map((mode) => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.media = `(prefers-color-scheme: ${mode})`;
    meta.content = '#123456';
    document.head.append(meta);
    return meta;
  });
  try {
    setPreferences({ theme: 'dark' });
    render(<AppearancePreferences />);
    for (const meta of metas) {
      expect(meta.content).toBe('#171f1b');
      expect(meta.hasAttribute('media')).toBe(false);
    }
    act(() => {
      systemDark = true;
      setPreferences({ theme: 'light' });
      window.dispatchEvent(new StorageEvent('storage', { key: webPreferencesStorageKey }));
    });
    expect(metas.every((meta) => meta.content === '#f5f6f1')).toBe(true);
    act(() => {
      setPreferences({ theme: 'system' });
      window.dispatchEvent(new StorageEvent('storage', { key: webPreferencesStorageKey }));
    });
    expect(metas.every((meta) => meta.content === '#171f1b')).toBe(true);
    act(() => {
      systemDark = false;
      change?.();
    });
    expect(metas.every((meta) => meta.content === '#f5f6f1')).toBe(true);
  } finally {
    metas.forEach((meta) => meta.remove());
  }
});
it('recalculates a custom accent when the system theme changes and releases listeners', () => {
  setPreferences({ themeColor: '#FF6B35' });
  const { unmount } = render(<AppearancePreferences />);
  const light = document.documentElement.style.getPropertyValue('--brand');
  act(() => {
    systemDark = true;
    change?.();
  });
  expect(document.documentElement.style.getPropertyValue('--brand')).not.toBe(light);
  unmount();
  expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
});
it('keeps rendering when storage access is denied', () => {
  const storage = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('denied');
    },
  });
  try {
    expect(() => new Function(appearanceBootstrap)()).not.toThrow();
    expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(false);
    expect(() => render(<AppearancePreferences />)).not.toThrow();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  } finally {
    Object.defineProperty(window, 'localStorage', storage);
  }
});
it('bootstrap applies a valid saved theme before hydration', () => {
  setPreferences({ theme: 'dark' });
  new Function(appearanceBootstrap)();
  expect(document.documentElement.dataset.theme).toBe('dark');
  document.documentElement.removeAttribute('data-theme');
  localStorage.setItem(webPreferencesStorageKey, 'not json');
  expect(() => new Function(appearanceBootstrap)()).not.toThrow();
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
});

it.each([
  { fontSize: 'small', body: '0.9375rem', secondary: '0.8125rem' },
  { fontSize: 'medium', body: '1rem', secondary: '0.875rem' },
  { fontSize: 'large', body: '1.125rem', secondary: '1rem' },
  { fontSize: 'xlarge', body: '1.25rem', secondary: '1.125rem' },
  { fontSize: 'invalid', body: '1rem', secondary: '0.875rem' },
])(
  'keeps $fontSize text stable from first paint through hydration',
  ({ fontSize, body, secondary }) => {
    setPreferences({ fontSize });
    new Function(appearanceBootstrap)();
    const root = document.documentElement.style;
    expect(root.getPropertyValue('--font-body-size')).toBe(body);
    expect(root.getPropertyValue('--font-body-sm-size')).toBe(secondary);
    const beforeHydration = root.cssText;
    render(<AppearancePreferences />);
    expect(root.cssText).toBe(beforeHydration);
  },
);

it.each([
  { label: 'a light system theme', theme: 'system', systemDark: false },
  { label: 'a dark system theme', theme: 'system', systemDark: true },
  { label: 'an explicit dark theme', theme: 'dark', systemDark: false },
  { label: 'an explicit light theme', theme: 'light', systemDark: true },
])(
  'paints a custom accent before hydration with $label and keeps it stable',
  ({ theme, systemDark: dark }) => {
    systemDark = dark;
    setPreferences({ theme, themeColor: '#ff6b35', fontSize: 'large' });
    new Function(appearanceBootstrap)();
    const root = document.documentElement.style;
    const usesDark = theme === 'dark' || (theme === 'system' && dark);
    const palette = resolveAccentPalette('#FF6B35', usesDark);
    expect(root.getPropertyValue('--brand')).toBe(palette.brand);
    expect(root.getPropertyValue('--brand2')).toBe(palette.brand2);
    expect(root.getPropertyValue('--on-brand')).toBe(palette.onBrand);
    const beforeHydration = root.cssText;
    render(<AppearancePreferences />);
    expect(root.cssText).toBe(beforeHydration);
  },
);

it('leaves the shared palette alone before hydration for the default or an invalid accent', () => {
  for (const themeColor of [defaultWebPreferences.appearance.themeColor, 'blue', '#12345', 42]) {
    document.documentElement.removeAttribute('style');
    setPreferences({ themeColor });
    new Function(appearanceBootstrap)();
    for (const token of ['--brand', '--brand2', '--on-brand'])
      expect(document.documentElement.style.getPropertyValue(token)).toBe('');
  }
});

it('restores compact density before hydration', () => {
  setPreferences({ compactMode: true });
  new Function(appearanceBootstrap)();
  expect(document.documentElement.dataset.density).toBe('compact');
  render(<AppearancePreferences />);
  expect(document.documentElement.dataset.density).toBe('compact');
});

it('restores disabled animations before hydration and keeps the setting after mounting', () => {
  setPreferences({ animations: false });
  new Function(appearanceBootstrap)();
  expect(document.documentElement.dataset.reducedMotion).toBe('true');
  render(<AppearancePreferences />);
  expect(document.documentElement.dataset.reducedMotion).toBe('true');
});

it.each([true, 'false', null])(
  'normalizes the saved animation setting %s before hydration',
  (animations) => {
    setPreferences({ animations });
    new Function(appearanceBootstrap)();
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
    render(<AppearancePreferences />);
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
  },
);
