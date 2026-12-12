'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ServiceLink } from '@/components/services/ServiceWorkspace';
import {
  COOKIE_PREFERENCES_OPEN_EVENT,
  cookieConsentSnapshot,
  openCookiePreferences,
  parseCookieConsent,
  resetCookieChoice,
  saveNecessaryCookieChoice,
  subscribeCookieConsent,
} from '@/lib/cookieConsent';
import styles from './cookiePreferences.module.css';

// Delay the notice until hydration without a setState-in-effect render.
const serverSnapshot = () => undefined;
function useCookieChoice() {
  return useSyncExternalStore(subscribeCookieConsent, cookieConsentSnapshot, serverSnapshot);
}

function isAvailableFocusTarget(element: Element | null): element is HTMLElement {
  if (
    !(element instanceof HTMLElement) ||
    !element.isConnected ||
    element === document.body ||
    element === document.documentElement ||
    element.matches(':disabled') ||
    element.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])')
  )
    return false;
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.contentVisibility === 'hidden' ||
      style.opacity === '0'
    )
      return false;
  }
  return true;
}

export function CookiePreferencesButton({
  className,
  children = 'Cookie 設定',
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className ?? styles.linkButton}
      onClick={(event) => {
        event.currentTarget.focus();
        openCookiePreferences();
      }}
    >
      {children}
    </button>
  );
}

export function CookiePreferences({ showPolicyLink = true }: { showPolicyLink?: boolean }) {
  const snapshot = useCookieChoice();
  const consent = parseCookieConsent(snapshot ?? null);
  const titleId = useId();
  const [notice, setNotice] = useState('');

  function save() {
    const { persisted } = saveNecessaryCookieChoice();
    setNotice(
      persisted
        ? '已儲存：僅使用必要項目，分析與廣告保持關閉。'
        : '本次瀏覽已套用。瀏覽器未允許儲存設定，下次開啟可能再次顯示提醒。',
    );
  }

  function reset() {
    const persisted = resetCookieChoice();
    setNotice(
      persisted
        ? '已重設告知紀錄。分析與廣告仍關閉。'
        : '本次瀏覽已重設；瀏覽器未允許更新儲存紀錄。分析與廣告仍關閉。',
    );
  }

  return (
    <div className={styles.preferences}>
      <section className={styles.card} aria-labelledby={titleId}>
        <h2 id={titleId}>目前使用項目</h2>
        <dl className={styles.categories}>
          <div>
            <dt>必要項目</dt>
            <dd>使用中</dd>
          </div>
          <div>
            <dt>使用分析</dt>
            <dd>未使用</dd>
          </div>
          <div>
            <dt>廣告追蹤</dt>
            <dd>未使用</dd>
          </div>
        </dl>
        <Button type="button" variant="primary" fullWidth onClick={save}>
          僅使用必要項目
        </Button>
      </section>
      <section className={styles.card} aria-label="儲存紀錄">
        <h2>儲存紀錄</h2>
        <p>{consent ? '這台瀏覽器已儲存告知紀錄。' : '這台瀏覽器尚未儲存告知紀錄。'}</p>
        <Button type="button" variant="outline" fullWidth onClick={reset}>
          重設選擇
        </Button>
        {showPolicyLink && <ServiceLink href="/cookies/policy">完整 Cookie 政策</ServiceLink>}
      </section>
      <p className={styles.feedback} role="status">
        {notice}
      </p>
    </div>
  );
}

/** One host in RootLayout; policy and footer controls can reopen it anywhere. */
export function CookieConsentNotice() {
  const snapshot = useCookieChoice();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const wasOpen = useRef(false);
  const focusedBannerSave = useRef(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(COOKIE_PREFERENCES_OPEN_EVENT, show);
    return () => window.removeEventListener(COOKIE_PREFERENCES_OPEN_EVENT, show);
  }, []);
  useEffect(() => {
    const justClosed = wasOpen.current && !open;
    wasOpen.current = open;
    const justSaved = focusedBannerSave.current && typeof snapshot === 'string';
    if (justSaved) focusedBannerSave.current = false;
    // Modal has already restored a surviving trigger in its layout cleanup.
    // A direct save can also remove the focused banner button. Only these user
    // actions may restore lost focus; background storage updates never move it.
    if (
      (!justClosed && !justSaved) ||
      document.querySelector('dialog[open]') ||
      isAvailableFocusTarget(document.activeElement)
    )
      return;
    const main = Array.from(
      document.querySelectorAll<HTMLElement>('main[tabindex], [role="main"][tabindex]'),
    ).find(isAvailableFocusTarget);
    main?.focus({ preventScroll: true });
  }, [open, snapshot]);

  function save(event: MouseEvent<HTMLButtonElement>) {
    focusedBannerSave.current = document.activeElement === event.currentTarget;
    const { persisted } = saveNecessaryCookieChoice();
    setNotice(
      persisted ? '已選擇僅使用必要項目。' : '本次瀏覽僅使用必要項目；瀏覽器未允許保存設定。',
    );
  }

  return (
    <>
      {snapshot === null && (
        <aside className={styles.banner} aria-label="Cookie 與裝置儲存">
          <div>
            <h2>Cookie 與裝置儲存</h2>
            <p>
              網站目前僅使用登入、安全與功能所需的儲存；分析和廣告追蹤未啟用。
              <a href="/cookies/policy">閱讀 Cookie 政策</a>
            </p>
          </div>
          <div className={styles.actions}>
            <Button type="button" variant="primary" onClick={save}>
              僅使用必要項目
            </Button>
            <CookiePreferencesButton className={styles.actionButton} />
          </div>
        </aside>
      )}
      <span className={styles.srOnly} role="status">
        {notice}
      </span>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Cookie 設定" size="md">
        <CookiePreferences showPolicyLink={false} />
        <a className={styles.policyLink} href="/cookies/policy" onClick={() => setOpen(false)}>
          閱讀完整 Cookie 政策
        </a>
      </Modal>
    </>
  );
}
