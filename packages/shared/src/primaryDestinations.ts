/** Shared user-facing destinations; mobile route identifiers stay stable for existing links. */
export const PRIMARY_DESTINATIONS = [
  { id: 'today', label: '今天', webPath: '/', mobileTab: 'Today' },
  { id: 'assistant', label: '助理', webPath: '/ai-assistant', mobileTab: '助理' },
  { id: 'study', label: '課務', webPath: '/classroom', mobileTab: '學習' },
  { id: 'me', label: '我的', webPath: '/profile', mobileTab: '我的' },
] as const;

/** Existing services remain addressable; moving an entry never removes its route. */
export const SERVICE_DESTINATIONS = [
  { id: 'life', label: '探索', webPath: '/explore', mobileTab: '校園' },
  { id: 'connect', label: '交流', webPath: '/connect', mobileTab: '訊息' },
] as const;
