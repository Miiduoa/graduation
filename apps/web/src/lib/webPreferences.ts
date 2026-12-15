export type ThemePreference = 'system' | 'light' | 'dark';
export type FontSizePreference = 'small' | 'medium' | 'large' | 'xlarge';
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
export const themeChromeColors = { light: '#ffffff', dark: '#111214' } as const;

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
  xlarge: {
    body: '1.25rem', // 20px
    bodySm: '1.125rem', // 18px
    h1: '1.75rem', // 28px
    h2: '1.5rem', // 24px
    h3: '1.3125rem', // 21px
    label: '1.0625rem', // 17px
    labelSm: '0.8125rem', // 13px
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
  return value === 'small' || value === 'medium' || value === 'large' || value === 'xlarge'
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

function relativeLuminance(color: string): number {
  const { r, g, b } = hexToRgb(color);
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function colorContrast(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Page tones a custom accent tints, as [token, light base, dark base, light
 * weight, dark weight]. The bases are neutral versions of the nuni tones (the
 * shared ones lean green and would cancel other hues); the weight is how far
 * each moves toward the chosen color, so a pick shows on the page background,
 * the header and rail, panels, cards and borders, not only on buttons.
 */
export const accentTones = [
  ['bg', '#F6F6F4', '#18191A', 0.1, 0.2],
  ['bgSoft', '#EFEFEC', '#1E1F21', 0.16, 0.26],
  ['panel', '#EFEFEC', '#1A1B1C', 0.16, 0.22],
  ['panel2', '#E6E6E2', '#252628', 0.2, 0.28],
  ['surface', '#FFFFFF', '#222325', 0.04, 0.14],
  ['border', '#DDDDD8', '#37383A', 0.3, 0.4],
] as const;

/** CSS custom properties a custom accent writes inline, in writing order. */
export const accentTokens = [
  ['--brand', 'brand'],
  ['--brand2', 'brand2'],
  ['--on-brand', 'onBrand'],
  ['--accent-soft', 'accentSoft'],
  ['--bg', 'bg'],
  ['--bg-soft', 'bgSoft'],
  ['--panel', 'panel'],
  ['--panel2', 'panel2'],
  ['--surface', 'surface'],
  ['--border', 'border'],
  ['--muted', 'muted'],
] as const;

export type AccentPalette = Record<(typeof accentTokens)[number][1], string>;

/**
 * The same calculation as resolveAccentPalette, as a self-contained ES5
 * function for the pre-paint bootstrap script. Expects a normalized `#RRGGBB`.
 * webPreferences.test.ts keeps both versions in step.
 */
export const accentPaletteSource = `function (color, dark) {
  var tones = ${JSON.stringify(accentTones)};
  function rgb(hex) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
  function hex(channels) {
    return ('#' + channels.map(function (value) {
      var text = Math.max(0, Math.min(255, Math.round(value))).toString(16);
      return text.length < 2 ? '0' + text : text;
    }).join('')).toUpperCase();
  }
  function mix(base, toward, weight) {
    var a = rgb(base), b = rgb(toward);
    return hex(a.map(function (channel, index) { return channel + (b[index] - channel) * weight; }));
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
  var tint = color;
  for (var dim = 1; dark && luminance(tint) > 0.2 && dim <= 100; dim++) tint = mix(color, '#000000', dim / 100);
  var palette = {};
  tones.forEach(function (tone) { palette[tone[0]] = mix(dark ? tone[2] : tone[1], tint, dark ? tone[4] : tone[3]); });
  var backgrounds = [dark ? '#232323' : '#FFFFFF', palette.bg, palette.bgSoft, palette.panel, palette.panel2, palette.surface];
  var softBase = dark ? '#222325' : '#FFFFFF';
  var softWeight = dark ? 0.24 : 0.16;
  var target = dark ? 255 : 0;
  var source = rgb(color);
  var brand = color;
  function readable(value) {
    var soft = mix(softBase, value, softWeight);
    return backgrounds.concat(soft).every(function (background) { return contrast(value, background) >= 4.5; });
  }
  function toward(step) { return hex(source.map(function (channel) { return channel + ((target - channel) * step) / 100; })); }
  for (var step = 1; !readable(brand) && step <= 100; step++) brand = toward(step);
  var onBrand = contrast(brand, '#0B140E') >= contrast(brand, '#FFFFFF') ? '#0B140E' : '#FFFFFF';
  var secondary = hex(rgb(brand).map(function (channel) { return channel + (255 - channel) * 0.32; }));
  palette.brand = brand;
  palette.brand2 = contrast(secondary, onBrand) >= 4.5 ? secondary : brand;
  palette.onBrand = onBrand;
  palette.accentSoft = mix(softBase, brand, softWeight);
  var muted = dark ? '#B3B4AA' : '#52615A';
  var text = dark ? '#F2F0E8' : '#202124';
  var greyed = muted;
  function legible(value) { return backgrounds.concat(palette.accentSoft).every(function (background) { return contrast(value, background) >= 4.5; }); }
  for (var shade = 1; !legible(greyed) && shade <= 100; shade++) greyed = mix(muted, text, shade / 100);
  palette.muted = greyed;
  return palette;
}`;

function mixToward(base: string, toward: string, weight: number): string {
  const a = hexToRgb(base);
  const b = hexToRgb(toward);
  const mix = (from: number, to: number) => from + (to - from) * weight;
  return `#${toHex(mix(a.r, b.r))}${toHex(mix(a.g, b.g))}${toHex(mix(a.b, b.b))}`.toUpperCase();
}

// An accent is also used for text links and titles. Keep it readable on every
// tinted surface and choose its button foreground independently from the
// selected color scheme.
export function resolveAccentPalette(color: string, dark: boolean): AccentPalette {
  const source = normalizeHexColor(color);
  // On a dark page a very bright pick is dimmed (same hue) before it tints the
  // surfaces, so body text keeps its contrast.
  let tint = source;
  for (let dim = 1; dark && relativeLuminance(tint) > 0.2 && dim <= 100; dim++) {
    tint = mixToward(source, '#000000', dim / 100);
  }
  const tones = Object.fromEntries(
    accentTones.map(([name, light, darkBase, lightWeight, darkWeight]) => [
      name,
      mixToward(dark ? darkBase : light, tint, dark ? darkWeight : lightWeight),
    ]),
  ) as Record<(typeof accentTones)[number][0], string>;
  const backgrounds = [
    dark ? '#232323' : '#FFFFFF',
    tones.bg,
    tones.bgSoft,
    tones.panel,
    tones.panel2,
    tones.surface,
  ];
  const softBase = dark ? '#222325' : '#FFFFFF';
  const softWeight = dark ? 0.24 : 0.16;
  const readable = (value: string) =>
    [...backgrounds, mixToward(softBase, value, softWeight)].every(
      (background) => colorContrast(value, background) >= 4.5,
    );
  const rgb = hexToRgb(source);
  let brand = source;
  for (let step = 1; !readable(brand) && step <= 100; step++) {
    const mix = (channel: number) => channel + (((dark ? 255 : 0) - channel) * step) / 100;
    brand = `#${toHex(mix(rgb.r))}${toHex(mix(rgb.g))}${toHex(mix(rgb.b))}`.toUpperCase();
  }
  const onBrand =
    colorContrast(brand, '#0B140E') >= colorContrast(brand, '#FFFFFF') ? '#0B140E' : '#FFFFFF';
  const secondary = deriveSecondaryThemeColor(brand);
  const accentSoft = mixToward(softBase, brand, softWeight);
  // Grey secondary text moves toward the body text until it reads on every tone.
  const mutedBase = dark ? '#B3B4AA' : '#52615A';
  const text = dark ? '#F2F0E8' : '#202124';
  const legible = (value: string) =>
    [...backgrounds, accentSoft].every((background) => colorContrast(value, background) >= 4.5);
  let muted = mutedBase;
  for (let shade = 1; !legible(muted) && shade <= 100; shade++) muted = mixToward(mutedBase, text, shade / 100);
  return {
    ...tones,
    brand,
    brand2: colorContrast(secondary, onBrand) >= 4.5 ? secondary : brand,
    onBrand,
    accentSoft,
    muted,
  };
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

export function applyBrowserThemeColor(
  doc: Partial<Pick<Document, 'querySelectorAll'>>,
  dark: boolean,
) {
  const color = dark ? themeChromeColors.dark : themeChromeColors.light;
  doc.querySelectorAll?.('meta[name="theme-color"]').forEach((meta) => {
    if (meta.getAttribute('content') !== color) meta.setAttribute('content', color);
    if (meta.hasAttribute('media')) meta.removeAttribute('media');
  });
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
  root.setAttribute('data-font-size', appearance.fontSize);
  root.setAttribute('data-reduced-motion', appearance.animations ? 'false' : 'true');
  if (themeColor === defaultThemeColor) {
    // Let the shared light/dark stylesheet own the nuni palette.
    for (const [token] of accentTokens) root.style.removeProperty(token);
    root.removeAttribute('data-accent');
  } else {
    const palette = resolveAccentPalette(themeColor, dark);
    for (const [token, key] of accentTokens) root.style.setProperty(token, palette[key]);
    root.setAttribute('data-accent', 'custom');
  }
  root.style.setProperty('--font-body-size', fontScale.body);
  root.style.setProperty('--font-body-sm-size', fontScale.bodySm);
  root.style.setProperty('--font-h1-size', fontScale.h1);
  root.style.setProperty('--font-h2-size', fontScale.h2);
  root.style.setProperty('--font-h3-size', fontScale.h3);
  root.style.setProperty('--font-label-size', fontScale.label);
  root.style.setProperty('--font-label-sm-size', fontScale.labelSm);
  applyBrowserThemeColor(doc, dark);
}
