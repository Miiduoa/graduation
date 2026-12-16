'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from './AuthGuard';
import { CampusServiceMenu } from './CampusServiceMenu';
import { CampusIcon } from './CampusIcon';
import { SchoolSelector } from './SchoolSelector';
import { useNuniSession } from '@/features/nuni/Session';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { useLocationHash } from '@/lib/useLocationHash';
import headerStyles from './AppHeader.module.css';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { LoginLink } from './LoginLink';
import { currentReturnPath } from '@/lib/navigation';
import { PRIMARY_DESTINATIONS, primaryNavigationSection } from '@/lib/primaryNavigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { followSamePageHashLink } from '@/lib/samePageHashLink';
import { SCHOOL_ADMIN_PATH } from '@/lib/schoolRoles';
import { observeMobileNavigationInset } from '@/lib/mobileNavigationInset';
import { isActiveTabRetap, scrollPageToTop } from '@/lib/activeTabRetap';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import { useOptionalAgentPerception } from './agentPerception/AgentPerceptionContext';
import { NavigationLinkFeedback } from './NavigationLinkFeedback';
import { TodayCampusEntry } from './TodayCampusEntry';
import { NuniDesignIcon } from './NuniDesignIcon';
import { notificationInboxPath } from '@/lib/notificationInboxNavigation';
import { notificationOwner, useNotificationBellCount } from '@/lib/notificationCenter';
import { notificationBadgeLabel } from '@campus/shared/src/notificationCenter';
import {
  WORKSPACE_LABELS,
  workspaceChoices,
  workspaceForPath,
  workspaceLinks,
} from '@/lib/desktopWorkspaces';

function closeNavigationPopovers(header: HTMLElement | null, except?: HTMLDetailsElement) {
  header
    ?.querySelectorAll<HTMLDetailsElement>('details[name="campus-navigation-popover"][open]')
    .forEach((element) => {
      if (element !== except) element.open = false;
    });
}

type HeaderProps = { onOpenAssistant?: () => void; assistantExpanded?: boolean };
type AssistantPanelState = {
  scope: string;
  /** undefined waits for the first campus; null is a confirmed all-campus selection. */
  campusId: string | null | undefined;
  open: boolean;
  focusRequest: number;
};

function Header({ onOpenAssistant, assistantExpanded }: HeaderProps) {
  const t = useWebLanguage();
  const workspace = useOptionalAssistantWorkspace();
  const noticedCount = useOptionalAgentPerception()?.badgeCount ?? 0;
  const pathname = usePathname();
  const params = useSearchParams();
  const hash = useLocationHash();
  const { user, loading, signOutUser } = useAuth();
  const nuni = useNuniSession();
  const notificationCount = useNotificationBellCount(
    notificationOwner(nuni.session?.platformAccountId, user?.uid),
  );
  const notificationBadge = notificationBadgeLabel(notificationCount);
  const hydrated = useClientHydrated();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const header = useRef<HTMLElement>(null);
  const primaryNavigation = useRef<HTMLElement>(null);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const workspaceMenu = useRef<HTMLDetailsElement>(null);
  const accountTrigger = useRef<HTMLElement>(null);
  const [accountScope, setAccountScope] = useState<string | null>(null);
  const [assistant, setAssistant] = useState<AssistantPanelState | null>(null);
  const quickTrigger = useRef<HTMLButtonElement>(null);
  const quickPanel = useRef<HTMLElement>(null);
  const context = useCampusNavigationSearch(params);
  const campus = useCampusBrowseContext();
  const campusId = campus.status === 'loading' ? undefined : campus.schoolId;
  const scope = JSON.stringify([
    pathname,
    params?.toString(),
    hash,
    user?.uid,
    nuni.session?.context,
    nuni.session?.platformAccountId,
    nuni.pendingLogout,
    Boolean(nuni.error),
  ]);
  const panel =
    assistant?.scope === scope &&
    (assistant.campusId === undefined || assistant.campusId === campusId)
      ? assistant
      : null;
  const assistantOpen = panel?.open === true;
  if (assistant && !panel) setAssistant(null);
  else if (panel && panel.campusId === undefined && campusId !== undefined) {
    // Resolve the initial opening once without remounting its focus observer.
    // A later campus, account or page change must still discard the whole panel.
    setAssistant({ ...panel, campusId });
  }
  const navigationScope = JSON.stringify([scope, hash, context, Boolean(onOpenAssistant)]);
  const accountOpen = accountScope === navigationScope;
  if (accountScope !== null && accountScope !== navigationScope) setAccountScope(null);
  const closeAccount = () => {
    if (!accountMenu.current?.open) return;
    accountMenu.current.open = false;
    accountTrigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (assistantOpen) quickPanel.current?.focus({ preventScroll: true });
  }, [assistantOpen]);
  useLayoutEffect(() => {
    const navigation = primaryNavigation.current;
    if (navigation) return observeMobileNavigationInset(navigation);
  }, []);
  const hideAssistant = useCallback(() => {
    quickPanel.current
      ?.querySelectorAll<HTMLButtonElement>(
        '[data-voice-input][aria-pressed="true"], [data-voice-playback][aria-pressed="true"]',
      )
      .forEach((button) => button.click());
    setAssistant((current) => (current ? { ...current, open: false } : null));
  }, []);
  const closeAssistant = () => {
    hideAssistant();
    if (window.location.hash === '#campus-assistant-entry') {
      try {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${window.location.search}`,
        );
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch {
        // Closing is still available when the browser disallows History access.
      }
    }
    quickTrigger.current?.focus({ preventScroll: true });
  };
  const openAssistant = () => {
    setAssistant((current) => ({
      scope,
      campusId,
      open: true,
      focusRequest: current?.scope === scope ? current.focusRequest + 1 : 1,
    }));
  };
  useEffect(() => {
    const navigation = header.current;
    function onToggle(event: Event) {
      const element = event.target;
      if (element === accountMenu.current && element instanceof HTMLDetailsElement) {
        setAccountScope(element.open ? navigationScope : null);
      }
      if (
        element instanceof HTMLDetailsElement &&
        element.getAttribute('name') === 'campus-navigation-popover' &&
        element.open
      ) {
        closeNavigationPopovers(navigation, element);
        hideAssistant();
      }
    }
    // Native details toggle does not bubble; capture also covers keyboard/programmatic opening.
    navigation?.addEventListener('toggle', onToggle, true);
    return () => navigation?.removeEventListener('toggle', onToggle, true);
  }, [navigationScope, hideAssistant]);
  useEffect(() => {
    function dismissOutside(event: PointerEvent | FocusEvent) {
      if (!(event.target instanceof Node)) return;
      if (accountMenu.current?.open && !accountMenu.current.contains(event.target)) {
        accountMenu.current.open = false;
      }
      if (workspaceMenu.current?.open && !workspaceMenu.current.contains(event.target)) {
        workspaceMenu.current.open = false;
      }
      if (
        assistantOpen &&
        !quickPanel.current?.contains(event.target) &&
        !quickTrigger.current?.contains(event.target) &&
        !header.current?.contains(event.target)
      ) {
        // Header popovers close this panel from their toggle; dismissing on the
        // opening pointer would remount the summary and swallow the click.
        hideAssistant();
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [assistantOpen, hideAssistant]);
  useLayoutEffect(() => {
    const navigation = header.current;
    const panel = quickPanel.current;
    if (!navigation) return;
    const updateHeaderInset = () => {
      // A nonmodal panel must leave the other header destinations reachable.
      const bottom = Math.max(0, navigation.getBoundingClientRect().bottom);
      navigation.style.setProperty('--navigation-header-bottom', `${bottom}px`);
      panel?.style.setProperty('--voice-header-bottom', `${bottom}px`);
    };
    updateHeaderInset();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateHeaderInset);
    observer?.observe(navigation);
    // A notice above the header can move it without changing its own size.
    // Refresh on opening as well, so every disclosure uses the current position.
    if (navigation.parentElement) observer?.observe(navigation.parentElement);
    navigation.addEventListener('toggle', updateHeaderInset, true);
    window.addEventListener('resize', updateHeaderInset);
    window.addEventListener('scroll', updateHeaderInset, { passive: true });
    return () => {
      observer?.disconnect();
      navigation.removeEventListener('toggle', updateHeaderInset, true);
      window.removeEventListener('resize', updateHeaderInset);
      window.removeEventListener('scroll', updateHeaderInset);
    };
  }, [assistantOpen]);
  const checking = !hydrated || loading || nuni.loading;
  const activeSection = primaryNavigationSection(pathname);
  const workspaceId = workspaceForPath(pathname);
  const roleLinks = workspaceLinks(workspaceId, {
    pathname: pathname || '/',
    search: params,
    hash,
  });
  const choices = workspaceChoices({
    current: workspaceId,
    hasSchoolRole: !checking && !!nuni.session?.schoolRoles?.length,
    isPlatformOperator: !checking && !!nuni.session?.isPlatformOperator,
  });
  const onWorkspaceClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (workspaceMenu.current && isCurrentTabNavigationClick(event, event.currentTarget)) {
      workspaceMenu.current.open = false;
    }
  };
  const href = (path: string) => campusServiceHref(path, context);
  // Tapping the tab you are already on returns to the top, as native tab bars do.
  // From a deeper page the link navigates to the tab's root as usual.
  const onPrimaryTabClick = (event: React.MouseEvent<HTMLAnchorElement>, active: boolean) => {
    if (!active || !isCurrentTabNavigationClick(event, event.currentTarget)) return;
    const target = new URL(event.currentTarget.href);
    if (!isActiveTabRetap(target, window.location)) return;
    event.preventDefault();
    scrollPageToTop();
  };
  const currentPage = currentReturnPath(pathname || '/', params?.size ? `?${params}` : '', hash);
  const loginPage = ['/login', '/classroom/login', '/admin/login'].includes(pathname || '');
  const restoredReturn = useRef<string | null>(null);
  useEffect(() => {
    if (hash !== '#campus-assistant-entry') {
      restoredReturn.current = null;
      return;
    }
    if (
      workspace ||
      onOpenAssistant ||
      checking ||
      nuni.pendingLogout ||
      campus.status === 'loading'
    )
      return;
    if (restoredReturn.current === currentPage) return;
    restoredReturn.current = currentPage;
    // Resume the visible task after login, without sending a question or starting audio.
    setAssistant({ scope, campusId, open: true, focusRequest: 1 });
  }, [
    hash,
    currentPage,
    scope,
    campusId,
    checking,
    nuni.pendingLogout,
    campus.status,
    onOpenAssistant,
    workspace,
  ]);
  return (
    <>
      <header ref={header} className={headerStyles.header} data-campus-navigation="true">
        <Link href={href('/')} className={headerStyles.brand} aria-label="nuni">
          <span className={headerStyles.mark} aria-hidden>
            <NuniDesignIcon name="mark" />
          </span>
          <span className={headerStyles.wordmark}>nuni</span>
        </Link>
        <div className={headerStyles.campus}>
          {pathname !== '/bus' && !pathname?.startsWith('/bus/') ? (
            <SchoolSelector compact variant="name" />
          ) : null}
        </div>
        <div className={headerStyles.serviceSearch}>
          <CampusServiceMenu />
        </div>
        <div className={headerStyles.account}>
          <button
            ref={quickTrigger}
            type="button"
            className={headerStyles.voiceTrigger}
            aria-label={t('問 nuni', 'Ask Nuni')}
            // ui-gate: allow-helper-copy — screen readers announce the reminder count on the single assistant trigger.
            aria-description={workspace?.attentionCount ? t(`${workspace.attentionCount} 件事需留意`, `${workspace.attentionCount} assistant reminders`) : undefined}
            aria-describedby={noticedCount > 0 ? 'campus-assistant-noticed-count' : undefined}
            data-assistant-workspace-trigger={workspace ? true : undefined}
            aria-controls={
              workspace
                ? 'campus-assistant-workspace'
                : onOpenAssistant
                  ? 'today-voice-entry'
                  : 'campus-assistant-entry'
            }
            aria-expanded={
              workspace ? workspace.open : onOpenAssistant ? assistantExpanded : assistantOpen
            }
            onClick={() => {
              closeNavigationPopovers(header.current);
              if (workspace) {
                if (workspace.open) workspace.minimize();
                else workspace.openWorkspace();
              } else if (onOpenAssistant) onOpenAssistant();
              else if (assistantOpen) closeAssistant();
              else openAssistant();
            }}
          >
            <CampusIcon name="social" size={18} />
            <span>{t('問 nuni', 'Ask Nuni')}</span>
            {!!workspace?.attentionCount && <sup aria-hidden="true">{workspace.attentionCount}</sup>}
            {noticedCount > 0 && (
              <small id="campus-assistant-noticed-count" className={headerStyles.noticedCount}>
                <b aria-hidden="true">{noticedCount > 9 ? '9+' : noticedCount}</b>
                <i>助理注意到 {noticedCount} 件新的事</i>
              </small>
            )}
          </button>
          <Link
            href={href(notificationInboxPath(null))}
            className={headerStyles.notifications}
            aria-label={notificationBadge ? `通知，${notificationCount} 則未讀` : '通知'}
            aria-current={pathname === '/messages' ? 'page' : undefined}
          >
            <CampusIcon name="bell" />
            {notificationBadge && (
              <b className={headerStyles.notificationCount} aria-hidden="true">
                {notificationBadge}
              </b>
            )}
            <NavigationLinkFeedback label="通知" />
          </Link>
          {!(user || nuni.session || nuni.pendingLogout) && !checking ? (
            <Link
              href={href('/settings')}
              className={headerStyles.guestSettings}
              title={t('設定', 'Settings')}
              aria-label={t('設定', 'Settings')}
              aria-current={pathname === '/settings' ? 'page' : undefined}
            >
              <CampusIcon name="settings" size={20} />
            </Link>
          ) : null}
          {user || nuni.session || nuni.pendingLogout ? (
            <details
              ref={accountMenu}
              key={navigationScope}
              name="campus-navigation-popover"
              className={headerStyles.accountMenu}
              onKeyDown={(event) => {
                if (
                  event.key === 'Escape' &&
                  !event.nativeEvent.isComposing &&
                  event.currentTarget.open
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeAccount();
                }
              }}
            >
              <summary
                ref={accountTrigger}
                aria-controls={`${id}-account`}
                aria-label={nuni.pendingLogout || error ? '帳號，登出尚未完成' : '帳號'}
              >
                <CampusIcon name="profile" size={17} />
                <span>{t('帳號', 'Account')}</span>
                {(nuni.pendingLogout || error) && (
                  <span className={headerStyles.retryIndicator} aria-hidden />
                )}
              </summary>
              <div className={headerStyles.accountPanel} id={`${id}-account`}>
                <div className={headerStyles.accountHeading}>
                  <span>{t('帳號', 'Account')}</span>
                  <button type="button" onClick={closeAccount} aria-label="關閉帳號選單">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                </div>
                {checking && (
                  <p role="status" className={headerStyles.accountStatus}>
                    確認帳號中…
                  </p>
                )}
                {!checking && (user || nuni.session) && (
                  <Link
                    href={href('/profile')}
                    onClick={(event) => {
                      if (isCurrentTabNavigationClick(event, event.currentTarget)) {
                        if (accountMenu.current) accountMenu.current.open = false;
                      }
                    }}
                  >
                    <CampusIcon name="profile" size={18} />
                    {t('我的帳號', 'My account')}
                    <CampusIcon name="arrow" size={16} />
                  </Link>
                )}
                <Link
                  href={href('/settings')}
                  aria-current={pathname === '/settings' ? 'page' : undefined}
                  onClick={(event) => {
                    if (isCurrentTabNavigationClick(event, event.currentTarget)) {
                      if (accountMenu.current) accountMenu.current.open = false;
                    }
                  }}
                >
                  <CampusIcon name="settings" size={18} />
                  {t('設定', 'Settings')}
                  <CampusIcon name="arrow" size={16} />
                </Link>
                {!checking && !!nuni.session?.schoolRoles?.length && (
                  <Link
                    href={SCHOOL_ADMIN_PATH}
                    onClick={(event) => {
                      if (isCurrentTabNavigationClick(event, event.currentTarget)) {
                        if (accountMenu.current) accountMenu.current.open = false;
                      }
                    }}
                  >
                    <CampusIcon name="services" size={18} />
                    學校管理
                    <CampusIcon name="arrow" size={16} />
                  </Link>
                )}
                {!checking && nuni.session?.isPlatformOperator && (
                  <Link
                    href="/admin"
                    onClick={(event) => {
                      if (isCurrentTabNavigationClick(event, event.currentTarget)) {
                        if (accountMenu.current) accountMenu.current.open = false;
                      }
                    }}
                  >
                    <CampusIcon name="services" size={18} />
                    平台管理
                    <CampusIcon name="arrow" size={16} />
                  </Link>
                )}
                <button
                  type="button"
                  className={headerStyles.logout}
                  disabled={busy || checking}
                  aria-describedby={error ? `${id}-error` : undefined}
                  onClick={async () => {
                    if (busy) return;
                    setBusy(true);
                    setError('');
                    try {
                      await Promise.all([
                        ...(user ? [signOutUser()] : []),
                        ...(nuni.session || nuni.pendingLogout ? [nuni.logout()] : []),
                      ]);
                    } catch {
                      setError('登出失敗，請稍後重試。');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? '登出中…' : nuni.pendingLogout ? '重試登出' : '登出'}
                </button>
                {error && accountOpen && (
                  <p id={`${id}-error`} role="alert" className={headerStyles.accountError}>
                    {error}
                  </p>
                )}
              </div>
            </details>
          ) : checking ? (
            <span role="status">確認帳號中…</span>
          ) : !loginPage ? (
            <LoginLink
              className={headerStyles.login}
              returnPath={currentPage}
              liveReturnPath={() =>
                currentReturnPath(
                  window.location.pathname,
                  window.location.search,
                  window.location.hash,
                )
              }
            >
              {t('登入', 'Sign in')}
            </LoginLink>
          ) : null}
        </div>
        <div
          className={headerStyles.navigationRail}
          data-campus-navigation-rail
          data-workspace={workspaceId}
        >
          <details
            ref={workspaceMenu}
            key={navigationScope}
            name="campus-navigation-popover"
            className={headerStyles.workspaceSwitch}
            onKeyDown={(event) => {
              if (
                event.key === 'Escape' &&
                !event.nativeEvent.isComposing &&
                event.currentTarget.open
              ) {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus({ preventScroll: true });
              }
            }}
          >
            <summary aria-label={`切換工作空間，目前為${WORKSPACE_LABELS[workspaceId]}`}>
              <span>{WORKSPACE_LABELS[workspaceId]}</span>
              <CampusIcon name="chevron" size={16} />
            </summary>
            <ul className={headerStyles.workspaceChoices} aria-label="工作空間">
              {choices.map((choice) => (
                <li key={choice.id}>
                  <Link
                    href={choice.id === 'student' ? href(choice.href) : choice.href}
                    aria-current={choice.id === workspaceId ? 'true' : undefined}
                    onClick={onWorkspaceClick}
                  >
                    {choice.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href={href('/profile/work')}
                  aria-current={pathname === '/profile/work' ? 'page' : undefined}
                  onClick={onWorkspaceClick}
                >
                  {t('切換工作', 'Switch work')}
                </Link>
              </li>
            </ul>
          </details>
          <nav ref={primaryNavigation} aria-label="主要導覽" className={headerStyles.nav}>
            {PRIMARY_DESTINATIONS.map((destination) => (
              <Link
                key={destination.id}
                href={href(destination.href)}
                aria-current={activeSection === destination.id ? 'page' : undefined}
                onClick={(event) => onPrimaryTabClick(event, activeSection === destination.id)}
              >
                <CampusIcon name={destination.icon} />
                <span className={headerStyles.navLabel}>
                  {t(destination.label, (
                    {
                      today: 'Today',
                      study: 'Study',
                      life: 'Campus',
                      connect: 'Social',
                      me: 'Profile',
                      assistant: 'Assistant',
                    } as Record<string, string>
                  )[destination.id] ?? destination.label)}
                </span>
                <NavigationLinkFeedback label={destination.label} />
              </Link>
            ))}
          </nav>
          {/* After the primary tab bar, which owns the rail's first <nav> view-transition name. */}
          {roleLinks.length > 0 && (
            <nav
              aria-label={`${WORKSPACE_LABELS[workspaceId]}導覽`}
              className={headerStyles.roleNav}
            >
              {roleLinks.map((link) => (
                <Link
                  key={link.id}
                  href={link.href}
                  aria-current={link.current ? 'page' : undefined}
                  onClick={(event) => followSamePageHashLink(event, event.currentTarget)}
                >
                  <CampusIcon name={link.icon} size={20} />
                  <span>{link.label}</span>
                  <NavigationLinkFeedback label={link.label} />
                </Link>
              ))}
            </nav>
          )}
          <nav className={headerStyles.workspaceTools} aria-label="工作工具">
            <Link href={href('/explore')} aria-current={activeSection === 'explore' ? 'page' : undefined}>
              <CampusIcon name="search" size={20} />
              <span>探索</span>
              <NavigationLinkFeedback label="探索" />
            </Link>
            <Link href={href('/settings')} aria-current={pathname === '/settings' ? 'page' : undefined}>
              <CampusIcon name="settings" size={20} />
              <span>設定</span>
              <NavigationLinkFeedback label="設定" />
            </Link>
            <Link
              href={href('/support')}
              aria-current={pathname === '/support' ? 'page' : undefined}
            >
              <CampusIcon name="support" size={18} />
              <span>支援與回饋</span>
              <NavigationLinkFeedback label="支援與回饋" />
            </Link>
            {workspaceId !== 'student' && (
              <Link href={href('/')}>
                <CampusIcon name="profile" size={20} />
                <span>回到個人空間</span>
                <NavigationLinkFeedback label="回到個人空間" />
              </Link>
            )}
          </nav>
        </div>
      </header>
      {panel && !onOpenAssistant && !workspace && (
        <section
          key={scope}
          id="campus-assistant-entry"
          ref={quickPanel}
          role="dialog"
          aria-label="問 nuni"
          tabIndex={-1}
          hidden={!assistantOpen}
          className={headerStyles.voicePanel}
          onKeyDown={(event) => {
            if (
              event.key === 'Escape' &&
              !event.nativeEvent.isComposing &&
              !event.defaultPrevented
            ) {
              event.preventDefault();
              event.stopPropagation();
              closeAssistant();
            }
          }}
        >
          <div className={headerStyles.voicePanelHeading}>
            <h2>問 nuni</h2>
            <button type="button" onClick={closeAssistant} aria-label="關閉 nuni">
              關閉
            </button>
          </div>
          <p className={headerStyles.voiceContext}>
            <Link href={href('/ai-assistant')}>展開對話</Link>
            {' · '}
            <Link href={href('/explore')}>探索更多用法</Link>
          </p>
          <TodayCampusEntry
            active={assistantOpen}
            focusRequest={panel.focusRequest}
            returnAnchor="campus-assistant-entry"
            onNavigate={closeAssistant}
          />
        </section>
      )}
      {error && !accountOpen && (
        <p id={`${id}-error`} role="alert" className={headerStyles.error}>
          {error}
        </p>
      )}
    </>
  );
}
export function AppHeader(props: HeaderProps) {
  return (
    <Suspense
      fallback={
        <header className={headerStyles.header} data-campus-navigation="true" aria-busy="true">
          <Link href="/" className={headerStyles.brand} aria-label="nuni">
            <span className={headerStyles.mark} aria-hidden="true">
              <NuniDesignIcon name="mark" />
            </span>
            <span className={headerStyles.wordmark}>nuni</span>
          </Link>
        </header>
      }
    >
      <Header {...props} />
    </Suspense>
  );
}
