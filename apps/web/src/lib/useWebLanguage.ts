'use client';

import { useSyncExternalStore } from 'react';
import { readStoredWebPreferences } from './webPreferences';

export const languageChanged = 'campus-web-language';
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  window.addEventListener(languageChanged, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(languageChanged, notify);
  };
}
function englishSelected() {
  try {
    return readStoredWebPreferences(window.localStorage).general.language === 'en-US';
  } catch {
    return false;
  }
}

export function useWebLanguage() {
  const english = useSyncExternalStore(subscribe, englishSelected, () => false);
  return english ? englishCopy : chineseCopy;
}

const englishCopy = (_chinese: string, english: string) => english;
const chineseCopy = (chinese: string, _english: string) => chinese;
