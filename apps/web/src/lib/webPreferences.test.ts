import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  accentPaletteSource,
  applyWebAppearancePreferences,
  defaultThemeColor,
  defaultWebPreferences,
  resolveStoredWebPreferences,
  colorContrast,
  resolveAccentPalette,
  themeChromeColors,
} from './webPreferences';

describe('webPreferences', () => {
  it('keeps analytics off even when an old default-true record is restored', () => {
    expect(defaultWebPreferences.privacy.analytics).toBe(false);
    expect(resolveStoredWebPreferences({ privacy: { analytics: true } }).privacy.analytics).toBe(false);
  });
  it('falls back to defaults when stored values are invalid', () => {
    expect(
      resolveStoredWebPreferences({
        general: {
          autoSync: 'yes',
          language: 'jp',
        },
        appearance: {
          theme: 'night',
          fontSize: 'x-large',
          themeColor: 'blue',
          compactMode: '1',
          animations: null,
        },
        privacy: {
          analytics: 'enabled',
        },
      }),
    ).toEqual(defaultWebPreferences);
  });

  it('applies appearance preferences to the document root', () => {
    applyWebAppearancePreferences(document, {
      theme: 'dark',
      fontSize: 'large',
      themeColor: '#FF6B35',
      compactMode: true,
      animations: false,
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');
    expect(document.documentElement.getAttribute('data-reduced-motion')).toBe('true');
    const palette = resolveAccentPalette('#FF6B35', true);
    expect(document.documentElement.style.getPropertyValue('--brand')).toBe(palette.brand);
    expect(document.documentElement.style.getPropertyValue('--brand2')).toBe(
      palette.brand2,
    );
    expect(document.documentElement.style.getPropertyValue('--font-h1-size')).toBe('1.625rem');
    expect(document.documentElement.style.getPropertyValue('--font-body-size')).toBe('1.125rem');
  });

  it.each([
    {
      fontSize: 'small' as const,
      body: '0.9375rem',
      bodySm: '0.8125rem',
      h1: '1.375rem',
      h2: '1.125rem',
      h3: '1rem',
      label: '0.8125rem',
      labelSm: '0.625rem',
    },
    {
      fontSize: 'medium' as const,
      body: '1rem',
      bodySm: '0.875rem',
      h1: '1.5rem',
      h2: '1.25rem',
      h3: '1.0625rem',
      label: '0.875rem',
      labelSm: '0.6875rem',
    },
    {
      fontSize: 'large' as const,
      body: '1.125rem',
      bodySm: '1rem',
      h1: '1.625rem',
      h2: '1.375rem',
      h3: '1.1875rem',
      label: '0.9375rem',
      labelSm: '0.75rem',
    },
    {
      fontSize: 'xlarge' as const,
      body: '1.25rem',
      bodySm: '1.125rem',
      h1: '1.75rem',
      h2: '1.5rem',
      h3: '1.3125rem',
      label: '1.0625rem',
      labelSm: '0.8125rem',
    },
  ])(
    'writes rem font tokens for $fontSize preserving the saved size steps',
    ({ fontSize, body, bodySm, h1, h2, h3, label, labelSm }) => {
      applyWebAppearancePreferences(document, {
        ...defaultWebPreferences.appearance,
        fontSize,
      });

      const root = document.documentElement.style;
      expect(root.getPropertyValue('--font-body-size')).toBe(body);
      expect(root.getPropertyValue('--font-body-sm-size')).toBe(bodySm);
      expect(root.getPropertyValue('--font-h1-size')).toBe(h1);
      expect(root.getPropertyValue('--font-h2-size')).toBe(h2);
      expect(root.getPropertyValue('--font-h3-size')).toBe(h3);
      expect(root.getPropertyValue('--font-label-size')).toBe(label);
      expect(root.getPropertyValue('--font-label-sm-size')).toBe(labelSm);
    },
  );

  it('resets to system theme when requested', () => {
    document.documentElement.setAttribute('data-theme', 'dark');

    applyWebAppearancePreferences(document, {
      ...defaultWebPreferences.appearance,
      theme: 'system',
      themeColor: defaultThemeColor,
    });

    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('accent readability', () => {
  it('keeps custom link and button text readable in both themes', () => {
    for (const dark of [false, true]) {
      for (const color of [
        '#000000',
        '#FFFFFF',
        '#007AFF',
        '#386146',
        '#8B631E',
        '#FF6B35',
        '#BF5AF2',
        '#983F32',
        '#32ADE6',
      ]) {
        const { brand, brand2, onBrand } = resolveAccentPalette(color, dark);
        for (const background of dark ? ['#000000', '#111111', '#232323'] : ['#FFFFFF']) {
          expect(colorContrast(brand, background)).toBeGreaterThanOrEqual(4.5);
        }
        expect(colorContrast(brand, onBrand)).toBeGreaterThanOrEqual(4.5);
        expect(colorContrast(brand2, onBrand)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it('tints the page with a custom accent while text stays readable on every surface', () => {
    for (const dark of [false, true]) {
      const text = dark ? '#F2F0E8' : '#202124';
      for (const color of ['#41646A', '#8B631E', '#983F32', '#665770', '#FFD60A', '#32ADE6', '#000000', '#FFFFFF']) {
        const palette = resolveAccentPalette(color, dark);
        const surfaces = [palette.bg, palette.bgSoft, palette.panel, palette.panel2, palette.surface];
        for (const surface of surfaces) {
          expect(colorContrast(text, surface), `${color} text`).toBeGreaterThanOrEqual(7);
          expect(colorContrast(palette.muted, surface), `${color} muted`).toBeGreaterThanOrEqual(4.5);
          expect(colorContrast(palette.brand, surface), `${color} accent`).toBeGreaterThanOrEqual(4.5);
        }
        expect(colorContrast(palette.brand, palette.accentSoft)).toBeGreaterThanOrEqual(4.5);
      }
      // The page visibly changes: the background moves away from the shared tone.
      const red = resolveAccentPalette('#983F32', dark).bg;
      const blue = resolveAccentPalette('#41646A', dark).bg;
      expect(red).not.toBe(blue);
      expect(red).not.toBe(dark ? '#18191A' : '#F6F6F4');
    }
  });

  it('marks the page while a custom accent is active and writes every tinted tone', () => {
    applyWebAppearancePreferences(document, {
      ...defaultWebPreferences.appearance,
      themeColor: '#983F32',
    });
    const root = document.documentElement;
    expect(root.dataset.accent).toBe('custom');
    for (const token of ['--bg', '--bg-soft', '--panel', '--surface', '--border', '--accent-soft'])
      expect(root.style.getPropertyValue(token)).toMatch(/^#[0-9A-F]{6}$/);
    applyWebAppearancePreferences(document, defaultWebPreferences.appearance);
    expect(root.hasAttribute('data-accent')).toBe(false);
    expect(root.style.getPropertyValue('--bg')).toBe('');
  });

  it('restores the shared palette after resetting a custom accent', () => {
    applyWebAppearancePreferences(document, {
      ...defaultWebPreferences.appearance,
      themeColor: '#FF6B35',
    });
    applyWebAppearancePreferences(document, defaultWebPreferences.appearance);
    for (const token of ['--brand', '--brand2', '--on-brand'])
      expect(document.documentElement.style.getPropertyValue(token)).toBe('');
  });
});

describe('first paint', () => {
  it('computes the same custom accent before hydration as after', () => {
    const prePaint = new Function('return ' + accentPaletteSource)() as (
      color: string,
      dark: boolean,
    ) => ReturnType<typeof resolveAccentPalette>;
    for (const dark of [false, true]) {
      for (const color of [
        '#000000',
        '#FFFFFF',
        '#007AFF',
        '#386146',
        '#8B631E',
        '#FF6B35',
        '#BF5AF2',
        '#983F32',
        '#32ADE6',
        '#FFD60A',
        '#0A0A0A',
      ]) {
        expect(prePaint(color, dark)).toEqual(resolveAccentPalette(color, dark));
      }
    }
  });

  it('keeps the browser chrome, install manifest and offline page on the page background', () => {
    expect(themeChromeColors).toEqual({ light: '#ffffff', dark: '#111214' });
    const publicDir = path.join(process.cwd(), 'public');
    const manifest = JSON.parse(readFileSync(path.join(publicDir, 'manifest.json'), 'utf8')) as {
      background_color: string;
      theme_color: string;
    };
    expect(manifest.background_color).toBe(themeChromeColors.light);
    expect(manifest.theme_color).toBe(themeChromeColors.light);
    const offline = readFileSync(path.join(publicDir, 'offline.html'), 'utf8');
    expect(offline).toContain(`<meta name="theme-color" content="${themeChromeColors.light}" />`);
    expect(offline).toContain(`dark ? '${themeChromeColors.dark}' : '${themeChromeColors.light}'`);
    expect(offline).toContain(
      `--bg: var(--light, ${themeChromeColors.light}) var(--dark, ${themeChromeColors.dark});`,
    );
    const css = readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toContain(
      `--bg: light-dark(${themeChromeColors.light}, ${themeChromeColors.dark});`,
    );
  });

  it('points theme-color at the page background for the active theme', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.media = '(prefers-color-scheme: light)';
    document.head.append(meta);
    try {
      applyWebAppearancePreferences(document, {
        ...defaultWebPreferences.appearance,
        theme: 'light',
      });
      expect(meta.content).toBe(themeChromeColors.light);
      applyWebAppearancePreferences(document, {
        ...defaultWebPreferences.appearance,
        theme: 'dark',
      });
      expect(meta.content).toBe(themeChromeColors.dark);
    } finally {
      meta.remove();
    }
  });
});
