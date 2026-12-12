export type ThemePreference = 'system' | 'light' | 'dark';
export type FontSizePreference = 'small' | 'medium' | 'large';
export type LanguagePreference = 'zh-TW' | 'en-US';

export type WebGeneralPreferences = {
  autoSync: boolean;
  language: LanguagePreference;
};

export type WebAppearancePreferences = {
  theme: ThemePreference;
  fontSize: FontSizePreference;
  themeColor: string;
  compactMode: boolean;
  animations: boolean;
};

export type WebPrivacyPreferences = {
  showProfile: boolean;
  showActivity: boolean;
  analytics: boolean;
};

export type StoredWebPreferences = {
  general: WebGeneralPreferences;
  appearance: WebAppearancePreferences;
  privacy: WebPrivacyPreferences;
};

export const webPreferencesStorageKey = 'campus-web-preferences';
export const defaultThemeColor = '#314D40';

/** Browser chrome matches the page background: theme-color meta, manifest and offline page. */
export const themeChromeColors = { light: '#f7f8f4', dark: '#171f1b' } as const;

export const defaultWebPreferences: StoredWebPreferences = {
  general: {
    autoSync: true,
    language: 'zh-TW',
  },
  appearance: {
    theme: 'system',
    fontSize: 'medium',
    themeColor: defaultThemeColor,
    compactMode: false,
    animations: true,
  },
  privacy: {
    showProfile: true,
    showActivity: false,
    analytics: false,
  },
};

/** Default body/secondary text is 16/14px at a 16px root; retain the saved size steps. */
export const fontScaleMap: Record<
  FontSizePreference,
  {
    body: string;
    bodySm: string;
    h1: string;
    h2: string;
    h3: string;
    label: string;
    labelSm: string;
  }
> = {
  small: {
    body: '0.9375rem', // 15px
    bodySm: '0.8125rem', // 13px
    h1: '1.375rem', // 22px
    h2: '1.125rem', // 18px
    h3: '1rem', // 16px
    label: '0.8125rem', // 13px
    labelSm: '0.625rem', // 10px
  },
  medium: {
    body: '1rem', // 16px
    bodySm: '0.875rem', // 14px
    h1: '1.5rem', // 24px
    h2: '1.25rem', // 20px
    h3: '1.0625rem', // 17px
    label: '0.875rem', // 14px
    labelSm: '0.6875rem', // 11px
  },
  large: {
    body: '1.125rem', // 18px
    bodySm: '1rem', // 16px
    h1: '1.625rem', // 26px
    h2: '1.375rem', // 22px
    h3: '1.1875rem', // 19px
    label: '0.9375rem', // 15px
    labelSm: '0.75rem', // 12px
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTheme(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : defaultWebPreferences.appearance.theme;
}

function normalizeFontSize(value: unknown): FontSizePreference {
  return value === 'small' || value === 'medium' || value === 'large'
    ? value
    : defaultWebPreferences.appearance.fontSize;
}

function normalizeLanguage(value: unknown): LanguagePreference {
  return value === 'en-US' || value === 'zh-TW' ? value : defaultWebPreferences.general.language;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeHexColor(value: unknown): string {
  if (typeof value !== 'string') {
    return defaultThemeColor;
  }

  const normalized = value.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(normalized)) {
    return normalized;
  }

  return defaultThemeColor;
}

function hexToRgb(color: string): { r: number; g: number; b: number } {
  const normalized = normalizeHexColor(color).slice(1);
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

function mixHex(color: string, weight: number): string {
  const { r, g, b } = hexToRgb(color);
  const mix = (channel: number) => channel + (255 - channel) * weight;
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`.toUpperCase();
}

export function deriveSecondaryThemeColor(color: string): string {
  return mixHex(color, 0.32);
}

function luminance(color: string): number {
  const { r, g, b } = hexToRgb(color);
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function colorContrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * The same calculation as resolveAccentPalette, as a self-contained ES5
 * function for the pre-paint bootstrap script. Expects a normalized `#RRGGBB`.
 * webPreferences.test.ts keeps both versions in step.
 */
export const accentPaletteSource = `function (color, dark) {
  function rgb(hex) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
  function hex(channels) {
    return ('#' + channels.map(function (value) {
      var text = Math.max(0, Math.min(255, Math.round(value))).toString(16);
      return text.length < 2 ? '0' + text : text;
    }).join('')).toUpperCase();
  }
  function luminance(value) {
    var c = rgb(value).map(function (channel) {
      var v = channel / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(first, second) {
    var a = luminance(first), b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }
  var background = dark ? '#232323' : '#FFFFFF';
  var target = dark ? 255 : 0;
  var source = rgb(color);
  var brand = color;
  function toward(step) { return hex(source.map(function (channel) { return channel + ((target - channel) * step) / 100; })); }
  for (var step = 1; contrast(brand, background) < 4.5 && step <= 100; step++) brand = toward(step);
  var onBrand = contrast(brand, '#0B140E') >= contrast(brand, '#FFFFFF') ? '#0B140E' : '#FFFFFF';
  var secondary = hex(rgb(brand).map(function (channel) { return channel + (255 - channel) * 0.32; }));
  return { brand: brand, brand2: contrast(secondary, onBrand) >= 4.5 ? secondary : brand, onBrand: onBrand };
}`;

// An accent is also used for text links. Keep it readable on the page and
// choose its button foreground independently from the selected color scheme.
export function resolveAccentPalette(color: string, dark: boolean) {
  const background = dark ? '#232323' : '#FFFFFF';
  const source = hexToRgb(color);
  let brand = normalizeHexColor(color);
  for (let step = 1; colorContrast(brand, background) < 4.5 && step <= 100; step++) {
    const mix = (channel: number) => channel + (((dark ? 255 : 0) - channel) * step) / 100;
    brand = `#${toHex(mix(source.r))}${toHex(mix(source.g))}${toHex(mix(source.b))}`.toUpperCase();
  }
  const onBrand =
    colorContrast(brand, '#0B140E') >= colorContrast(brand, '#FFFFFF') ? '#0B140E' : '#FFFFFF';
  const secondary = deriveSecondaryThemeColor(brand);
  const brand2 = colorContrast(secondary, onBrand) >= 4.5 ? secondary : brand;
  return { brand, brand2, onBrand };
}

export function resolveStoredWebPreferences(value: unknown): StoredWebPreferences {
  const input = isRecord(value) ? value : {};
  const general = isRecord(input.general) ? input.general : {};
  const appearance = isRecord(input.appearance) ? input.appearance : {};
  const privacy = isRecord(input.privacy) ? input.privacy : {};

  return {
    general: {
      autoSync: normalizeBoolean(general.autoSync, defaultWebPreferences.general.autoSync),
      language: normalizeLanguage(general.language),
    },
    appearance: {
      theme: normalizeTheme(appearance.theme),
      fontSize: normalizeFontSize(appearance.fontSize),
      themeColor: normalizeHexColor(appearance.themeColor),
      compactMode: normalizeBoolean(
        appearance.compactMode,
        defaultWebPreferences.appearance.compactMode,
      ),
      animations: normalizeBoolean(
        appearance.animations,
        defaultWebPreferences.appearance.animations,
      ),
    },
    privacy: {
      showProfile: normalizeBoolean(privacy.showProfile, defaultWebPreferences.privacy.showProfile),
      showActivity: normalizeBoolean(
        privacy.showActivity,
        defaultWebPreferences.privacy.showActivity,
      ),
      // The website has no analytics provider. A legacy default-true preference
      // is not evidence of consent and must not enable a future integration.
      analytics: false,
    },
  };
}

export function readStoredWebPreferences(storage?: Pick<Storage, 'getItem'>): StoredWebPreferences {
  if (!storage) {
    return defaultWebPreferences;
  }

  try {
    const raw = storage.getItem(webPreferencesStorageKey);
    if (!raw) {
      return defaultWebPreferences;
    }

    return resolveStoredWebPreferences(JSON.parse(raw) as unknown);
  } catch {
    return defaultWebPreferences;
  }
}

export function writeStoredWebPreferences(
  storage: Pick<Storage, 'setItem'> | undefined,
  prefs: StoredWebPreferences,
) {
  if (!storage) {
    return;
  }

  storage.setItem(webPreferencesStorageKey, JSON.stringify(prefs));
}

export function applyWebAppearancePreferences(
  doc: Pick<Document, 'documentElement'> & Partial<Pick<Document, 'querySelectorAll'>>,
  appearance: WebAppearancePreferences,
  systemDark = typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-color-scheme: dark)').matches,
) {
  const root = doc.documentElement;
  const themeColor = normalizeHexColor(appearance.themeColor);
  const fontScale = fontScaleMap[appearance.fontSize];
  const dark = appearance.theme === 'dark' || (appearance.theme === 'system' && systemDark);

  if (appearance.theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', appearance.theme);
  }

  root.setAttribute('data-density', appearance.compactMode ? 'compact' : 'comfortable');
  root.setAttribute('data-reduced-motion', appearance.animations ? 'false' : 'true');
  if (themeColor === defaultThemeColor) {
    // Let the shared light/dark stylesheet own the nuni palette.
    for (const token of ['--brand', '--brand2', '--on-brand']) root.style.removeProperty(token);
  } else {
    const palette = resolveAccentPalette(themeColor, dark);
    root.style.setProperty('--brand', palette.brand);
    root.style.setProperty('--brand2', palette.brand2);
    root.style.setProperty('--on-brand', palette.onBrand);
  }
  root.style.setProperty('--font-body-size', fontScale.body);
  root.style.setProperty('--font-body-sm-size', fontScale.bodySm);
  root.style.setProperty('--font-h1-size', fontScale.h1);
  root.style.setProperty('--font-h2-size', fontScale.h2);
  root.style.setProperty('--font-h3-size', fontScale.h3);
  root.style.setProperty('--font-label-size', fontScale.label);
  root.style.setProperty('--font-label-sm-size', fontScale.labelSm);
  doc.querySelectorAll?.('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', dark ? themeChromeColors.dark : themeChromeColors.light);
    meta.removeAttribute('media');
  });
}
