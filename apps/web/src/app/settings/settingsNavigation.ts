/** 'home' is the Figma M37 overview at /settings with no section parameter. */
export type SettingsSection =
  | 'home'
  | 'general'
  | 'notifications'
  | 'assistant'
  | 'platform'
  | 'appearance'
  | 'privacy'
  | 'account';

const sections = new Set<SettingsSection>([
  'home',
  'general',
  'notifications',
  'assistant',
  'platform',
  'appearance',
  'privacy',
  'account',
]);
const sectionChangeEvent = 'campus-settings-section-change';

export function validSettingsSection(value: string | null | undefined): SettingsSection {
  return sections.has(value as SettingsSection) ? (value as SettingsSection) : 'home';
}

export function currentSettingsSection(): SettingsSection {
  return validSettingsSection(new URLSearchParams(window.location.search).get('section'));
}

export function subscribeSettingsSection(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  window.addEventListener(sectionChangeEvent, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(sectionChangeEvent, onChange);
  };
}

/** Same-document section switch; `hash` (e.g. '#agent-memory-settings') replaces the current one. */
export function navigateSettingsSection(section: SettingsSection, hash?: string) {
  const url = new URL(window.location.href);
  if (section === 'home') url.searchParams.delete('section');
  else url.searchParams.set('section', section);
  if (hash !== undefined) url.hash = hash;
  const destination = `${url.pathname}${url.search}${url.hash}`;
  if (destination === `${window.location.pathname}${window.location.search}${window.location.hash}`)
    return;
  window.history.pushState(null, '', destination);
  window.dispatchEvent(new Event(sectionChangeEvent));
  if (hash !== undefined) window.dispatchEvent(new HashChangeEvent('hashchange'));
}
