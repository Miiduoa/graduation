/** C02: the five personal destinations share an order across phone and desktop.
 * Route identifiers stay stable so old deep links can still be opened. */
export const PRIMARY_DESTINATIONS = [
  { id: 'today', label: '今天', webPath: '/', mobileTab: 'Today' },
  { id: 'study', label: '課務', webPath: '/classroom', mobileTab: '學習' },
  { id: 'life', label: '校園', webPath: '/life', mobileTab: '校園' },
  { id: 'connect', label: '交流', webPath: '/connect', mobileTab: '訊息' },
  { id: 'me', label: '我的', webPath: '/profile', mobileTab: '我的' },
] as const;

/** Asking nuni normally opens the shared conversation over the current page. */
export const SERVICE_DESTINATIONS = [
  { id: 'assistant', label: '助理工作區', webPath: '/ai-assistant', mobileTab: '助理' },
] as const;
