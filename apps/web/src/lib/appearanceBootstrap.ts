import { accentPaletteSource, accentTokens, defaultThemeColor, fontScaleMap } from './webPreferences';

// Restore theme, density, accent, font size and motion before the first paint.
// Inline styles are written in the same order as applyWebAppearancePreferences
// (accent, then type scale) so hydration leaves root.style.cssText unchanged.
export const appearanceBootstrap = `(function () {
  try {
    var preferences = JSON.parse(localStorage.getItem('campus-web-preferences') || 'null');
    var appearance = preferences && preferences.appearance;
    var root = document.documentElement;
    var theme = appearance && appearance.theme;
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    root.setAttribute('data-reduced-motion', appearance && appearance.animations === false ? 'true' : 'false');
    if (appearance && typeof appearance.compactMode === 'boolean') {
      root.setAttribute('data-density', appearance.compactMode ? 'compact' : 'comfortable');
    }
    var accent = appearance && typeof appearance.themeColor === 'string' ? appearance.themeColor.trim().toUpperCase() : '';
    if (/^#[0-9A-F]{6}$/.test(accent) && accent !== ${JSON.stringify(defaultThemeColor)}) {
      var dark = theme === 'dark' || (theme !== 'light' && !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));
      var palette = (${accentPaletteSource})(accent, dark);
      ${JSON.stringify(accentTokens)}.forEach(function (token) { root.style.setProperty(token[0], palette[token[1]]); });
      root.setAttribute('data-accent', 'custom');
    }
    var fontSize = appearance && appearance.fontSize;
    var scale = ${JSON.stringify(fontScaleMap)}[fontSize === 'small' || fontSize === 'large' || fontSize === 'xlarge' ? fontSize : 'medium'];
    root.setAttribute('data-font-size', fontSize === 'small' || fontSize === 'large' || fontSize === 'xlarge' ? fontSize : 'medium');
    var tokens = { body: '--font-body-size', bodySm: '--font-body-sm-size', h1: '--font-h1-size', h2: '--font-h2-size', h3: '--font-h3-size', label: '--font-label-size', labelSm: '--font-label-sm-size' };
    Object.keys(tokens).forEach(function (name) { root.style.setProperty(tokens[name], scale[name]); });
  } catch (error) {}
})();`;
