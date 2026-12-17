'use client';

import { useWebLanguage } from '@/lib/useWebLanguage';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import {
  PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS,
  PLATFORM_ASSISTANT_PERMISSION_KEYS,
  createDefaultPlatformAssistantPermissions,
  parsePlatformAssistantPermissionState,
  togglePlatformAssistantPermission,
  type PlatformAssistantPermissionState,
  type PlatformAssistantPermissions,
} from '@campus/shared/src/platformAssistantPermissions';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { SaveBar, saveStateOf } from './SaveBar';
import styles from './settings.module.css';

const ACCOUNT = ACCOUNT_TERMS.platformAccount;

const permissionCopy = {
  createPersonalEvent: {
    label: 'Add personal calendar events',
    description: 'Nuni can prepare study sessions and events. Confirm each event before adding it.',
  },
  prepareFoodOrder: {
    label: 'Prepare food order drafts',
    description: 'Nuni can prepare a draft order. Review it before placing the order.',
  },
  submitAssignment: {
    label: 'Submit course assignments',
    description: 'Nuni can submit your text to a nuni course. Confirm the course, assignment and full text each time.',
  },
  submitTronClassHomework: {
    label: 'Submit TronClass homework',
    description: 'Nuni can submit the text homework you prepared in its TronClass card. Confirm the course, homework and full text each time. Exams, quizzes, surveys and roll-call are never done for you.',
  },
} satisfies Record<keyof PlatformAssistantPermissions, { label: string; description: string }>;

const CHANGE_KEY = 'nuni.platform.assistant-permissions-changed';

function samePermissions(a: PlatformAssistantPermissions, b: PlatformAssistantPermissions) {
  return PLATFORM_ASSISTANT_PERMISSION_KEYS.every(key => a[key] === b[key]);
}

type PendingDraft = { revision: number; permissions: PlatformAssistantPermissions };

type PermissionKey = keyof PlatformAssistantPermissions;

// The server proves nothing was written when the database does not have a
// grant's column yet (migrations 287 and 289). Those grants stay closed here.
const NOT_READY: Record<string, PermissionKey[]> = {
  ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY: ['submitAssignment', 'submitTronClassHomework'],
  ASSISTANT_TRONCLASS_PERMISSION_NOT_READY: ['submitTronClassHomework'],
};

// Settings unmounts a section when another one opens. An unsaved draft
// outlives the editor for this page, and comes back only while the server
// still holds the revision it was made from.
const pendingDrafts = new Map<string, PendingDraft>();
const draftListeners = new Set<() => void>();

function setPendingDraft(key: string, draft: PendingDraft | null) {
  if (draft) pendingDrafts.set(key, draft);
  else if (!pendingDrafts.delete(key)) return;
  draftListeners.forEach((listener) => listener());
}

function subscribeDrafts(listener: () => void) {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

function draftScope(auth: ReturnType<typeof useNuniSession>) {
  return !auth.loading && !auth.pendingLogout && !auth.error && auth.session
    ? `${auth.session.platformAccountId}:${auth.session.context}`
    : '';
}

/** Whether the signed-in Google account has assistant-permission changes that are not saved. */
async function withPermissionTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('permission request timeout')), 10000); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
export function usePlatformAssistantDraftPending(): boolean {
  const scope = draftScope(useNuniSession());
  return useSyncExternalStore(
    subscribeDrafts,
    () => scope !== '' && pendingDrafts.has(scope),
    () => false,
  );
}

/** Tests start from a page without unsaved drafts. */
export function clearPlatformAssistantDrafts() {
  pendingDrafts.clear();
  draftListeners.forEach((listener) => listener());
}

export function PlatformAssistantPermissions({ returnUrl = '/settings?section=assistant' }: { returnUrl?: string }) {
  const t = useWebLanguage();
  const auth = useNuniSession();
  const scope = draftScope(auth);
  const currentScope = useRef(scope);
  useLayoutEffect(() => {
    currentScope.current = scope;
  }, [scope]);
  const isCurrent = useCallback(() => currentScope.current === scope, [scope]);
  if (auth.loading) return <p role="status">正在確認 {ACCOUNT}…</p>;
  if (auth.pendingLogout || auth.error) {
    return (
      <div className={styles.notice} role="alert">
        <p>
          {auth.pendingLogout
            ? `${ACCOUNT}登出尚未完成，暫時無法變更權限。`
            : `目前無法確認 ${ACCOUNT}，請重新連線後再試。`}
        </p>
        <button
          type="button"
          className="btn"
          onClick={() => void (auth.pendingLogout ? auth.logout() : auth.refresh())}
        >
          {auth.pendingLogout ? `重試登出 ${ACCOUNT}` : `重新確認 ${ACCOUNT}`}
        </button>
      </div>
    );
  }
  if (!auth.session) {
    return (
      <div className={styles.notice}>
        <h3>{t('登入後設定助理權限', 'Sign in to manage assistant permissions')}</h3>
        <p>{t(`登入 ${ACCOUNT}後，即可選擇允許助理代辦的項目。`, 'Choose which tasks Nuni may prepare after you sign in.')}</p>
        <Link className="btn primary" href={loginHref(returnUrl)}>
          {t('前往登入', 'Sign in')}
        </Link>
      </div>
    );
  }
  return (
    <PlatformAssistantPermissionsEditor
      key={scope}
      draftKey={scope}
      accountId={auth.session.platformAccountId}
      context={auth.session.context}
      isCurrent={isCurrent}
    />
  );
}

function PlatformAssistantPermissionsEditor({
  draftKey,
  accountId,
  context,
  isCurrent,
}: {
  draftKey: string;
  accountId: string;
  context: string;
  isCurrent: () => boolean;
}) {
  const t = useWebLanguage();
  const actionLabel = (row: typeof PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS[number]) =>
    t(row.label, permissionCopy[row.key].label);
  const [snapshot, setSnapshot] = useState<PlatformAssistantPermissionState | null>(null);
  const [draft, setDraft] = useState(createDefaultPlatformAssistantPermissions);
  const [busy, setBusy] = useState<'load' | 'save' | null>('load');
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [notReady, setNotReady] = useState<PermissionKey[]>([]);
  const mounted = useRef(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const current = useCallback(() => mounted.current && isCurrent(), [isCurrent]);
  const invalidateRequests = useCallback(() => {
    ++generation.current;
    lock.current = false;
  }, []);
  const checked = useCallback(
    (raw: unknown) => {
      const state = parsePlatformAssistantPermissionState(raw);
      if (state.accountId !== accountId) throw new Error('Permission account changed');
      return state;
    },
    [accountId],
  );

  const load = useCallback(async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    const run = ++generation.current;
    try {
      const next = checked(await withPermissionTimeout(browserRequest('assistant-permissions/v3', context)));
      if (!current() || run !== generation.current) return;
      const pending = pendingDrafts.get(draftKey);
      const restore =
        pending?.revision === next.revision &&
        !samePermissions(pending.permissions, next.permissions);
      setSnapshot(next);
      // A returned OFF value alone does not mean the previously missing field now exists.
      setNotReady(keys => keys.filter(key => next.permissions[key] !== true));
      setDraft(restore ? pending.permissions : next.permissions);
      if (!restore) setPendingDraft(draftKey, null);
      setNeedsReload(false);
      setUnconfirmed(false);
    } catch {
      if (current() && run === generation.current) {
        setSnapshot(null);
        setDraft(createDefaultPlatformAssistantPermissions());
        setNeedsReload(true);
        setMessage('暫時無法讀取助理權限。請重新讀取後再調整。');
      }
    } finally {
      if (run === generation.current) {
        lock.current = false;
        if (current()) setBusy(null);
      }
    }
  }, [checked, context, current, draftKey]);

  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    const changed = (event: StorageEvent) => {
      if (event.key !== CHANGE_KEY || !current()) return;
      invalidateRequests();
      setBusy(null);
      setNeedsReload(true);
      setSaved(false);
      setMessage('權限已在另一個分頁更新。請重新讀取最新設定後再調整。');
    };
    window.addEventListener('storage', changed);
    return () => {
      mounted.current = false;
      invalidateRequests();
      window.removeEventListener('storage', changed);
    };
  }, [load, current, invalidateRequests]);

  const reload = () => {
    if (lock.current || !current()) return;
    setBusy('load');
    setMessage('');
    setSaved(false);
    void load();
  };

  const dirty = snapshot !== null && !samePermissions(draft, snapshot.permissions);
  const save = async () => {
    if (!snapshot || !dirty || needsReload || lock.current || !current()) return;
    lock.current = true;
    const run = ++generation.current;
    const expected = { ...draft };
    setBusy('save');
    setMessage('');
    setSaved(false);
    try {
      const next = checked(
        await withPermissionTimeout(browserRequest('assistant-permissions/v3', context, {
          expectedRevision: snapshot.revision,
          permissions: expected,
        })),
      );
      if (!current() || run !== generation.current) return;
      if (next.revision !== snapshot.revision + 1 || !samePermissions(next.permissions, expected))
        throw new Error('Permission save was not confirmed');
      if (notReady.length) {
        const readBack = checked(await withPermissionTimeout(browserRequest('assistant-permissions/v3', context)));
        if (!current() || run !== generation.current) return;
        if (readBack.revision !== next.revision || !samePermissions(readBack.permissions, next.permissions))
          throw new Error('Permission save could not be read back');
      }
      setSnapshot(next);
      setDraft(next.permissions);
      setPendingDraft(draftKey, null);
      setSaved(true);
      try {
        localStorage.setItem(CHANGE_KEY, crypto.randomUUID());
      } catch {
        /* The server receipt is authoritative. */
      }
    } catch (error) {
      if (!current() || run !== generation.current) return;
      const closed = error instanceof NuniError ? NOT_READY[error.code] : undefined;
      if (closed) {
        // Nothing was saved. Keep the other changes so they can be saved again.
        const next = { ...expected };
        for (const key of closed) next[key] = false;
        const keys = [...new Set([...notReady, ...closed])];
        setNotReady(keys);
        setDraft(next);
        const changed = !samePermissions(next, snapshot.permissions);
        setPendingDraft(draftKey, changed ? { revision: snapshot.revision, permissions: next } : null);
        const names = PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS.filter((row) => keys.includes(row.key))
          .map((row) => `「${row.label}」`)
          .join('和');
        setMessage(
          `${names}還沒開放，這次沒有儲存任何變更。` +
            (changed ? '其他項目可以再按一次儲存。' : ''),
        );
        return;
      }
      // The result is unknown: after re-reading, show what the server holds.
      setPendingDraft(draftKey, null);
      setNeedsReload(true);
      setUnconfirmed(true);
      setMessage(
        error instanceof NuniError && error.status === 409
          ? '帳號或權限已變更，這次設定尚未確認。請重新讀取後再調整。'
          : '尚未確認權限已儲存。請重新讀取最新設定後再試。',
      );
    } finally {
      if (run === generation.current) {
        lock.current = false;
        if (current()) setBusy(null);
      }
    }
  };

  const disabled = busy !== null || !snapshot || needsReload;
  return (
    <section className={styles.stack} aria-label={`${ACCOUNT}的助理權限`}>
      <div className={styles.sectionHeading}>
        <h3 className={styles.groupHeading}>{ACCOUNT}的代辦動作</h3>
      </div>
      <div className={styles.group}>
        {PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS.map((row) => (
          <div className={styles.row} key={row.key}>
            <div className={styles.rowText}>
              <h3>{actionLabel(row)}</h3>
              {notReady.includes(row.key) && <p>{t('尚未開放', 'Not available yet')}</p>}
              <p className={styles.srOnly} id={`platform-permission-${row.key}`}>{t(row.description, permissionCopy[row.key].description)}</p>
            </div>
            <button
              type="button"
              className={styles.toggle}
              role="switch"
              aria-label={actionLabel(row)}
              aria-describedby={`platform-permission-${row.key}`}
              aria-checked={snapshot !== null && draft[row.key]}
              disabled={disabled || notReady.includes(row.key)}
              onClick={() => {
                if (!snapshot) return;
                const next = togglePlatformAssistantPermission(draft, row.key, !draft[row.key]);
                setDraft(next);
                setSaved(false);
                setPendingDraft(
                  draftKey,
                  samePermissions(next, snapshot.permissions)
                    ? null
                    : { revision: snapshot.revision, permissions: next },
                );
              }}
            >
              <span />
            </button>
          </div>
        ))}
      </div>
      {busy === 'load' && <p role="status">正在讀取助理權限…</p>}
      {message && (
        <div className={styles.notice} role="alert">
          <p>{message}</p>
          <button type="button" className="btn" disabled={busy !== null} onClick={reload}>
            重新讀取權限
          </button>
        </div>
      )}
      {/* 上方警示提供重新讀取；這個列只回報儲存狀態。 */}
      <SaveBar
        id="platform-assistant-save-status"
        state={saveStateOf({ saving: busy === 'save', unconfirmed, dirty, saved })}
        idleText={`儲存到目前登入的 ${ACCOUNT}。`}
        detail="請重新讀取後檢查，不會自動重送。"
      >
        <button
          type="button"
          className="btn primary"
          aria-describedby="platform-assistant-save-status"
          disabled={disabled || !dirty}
          onClick={() => void save()}
        >
          {busy === 'save' ? t('儲存中…', 'Saving…') : t(`儲存 ${ACCOUNT}的助理權限`, 'Save permissions')}
        </button>
      </SaveBar>
      <p className={styles.description}>
        關閉只影響助理代辦，不會關閉 AI 對話或一般服務。
      </p>
    </section>
  );
}
