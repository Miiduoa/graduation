import { isCurrentTabNavigationClick } from './currentTabNavigation';

type HashLinkClick = Parameters<typeof isCurrentTabNavigationClick>[0] & {
  preventDefault(): void;
};

/**
 * Next follows a link that only changes the hash with history.pushState, which
 * fires no hashchange, so a page that routes by hash (the platform workbench)
 * never hears about it. Call from the link's onClick: for a same-page hash link
 * this moves the URL itself and announces the change; otherwise it does nothing.
 */
export function followSamePageHashLink(event: HashLinkClick, link: HTMLAnchorElement): boolean {
  if (!isCurrentTabNavigationClick(event, link)) return false;
  const target = new URL(link.href, window.location.href);
  const current = window.location;
  if (
    !target.hash ||
    target.origin !== current.origin ||
    target.pathname !== current.pathname ||
    target.search !== current.search
  ) {
    return false;
  }
  event.preventDefault();
  if (target.hash !== current.hash) {
    window.history.pushState(null, '', `${target.pathname}${target.search}${target.hash}`);
  }
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  return true;
}
