'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { currentReturnPath } from '@/lib/navigation';
import { useLocationHash } from '@/lib/useLocationHash';
import { createTronClassBindingConsent, type TronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';
import { isTronClassActorRevoked, keepsTronClassConnectEntry } from '@campus/shared/src/tronClassIntegration';
import {
  compareTronClassHomework,
  tronClassCourseLabel,
  tronClassCourseMeta,
  tronClassCourseStatusLabel,
  tronClassHomeworkState,
  type TronClassHomeworkState,
} from '@campus/shared/src/tronClassWorkspacePresentation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { TronClassScheduleList } from '@/components/timetable/TronClassScheduleList';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import {
  createTronClassClient,
  safeTronClassHref,
  tronClassUploadKey,
  tronClassErrorMessage,
  TronClassRequestError,
  type TronClassClient,
  type TronClassIdentity,
} from '@/lib/tronClassIntegrationClient';
import type {
  TronClassConnection,
  TronClassCourseIndex,
  TronClassHomeworkItem,
  TronClassSnapshot,
} from '@/lib/tronClassIntegrationTypes';
import { tronClassCourseTabs, tronClassTabLabels, type TronClassCourseTab } from '@campus/shared/src/tronClassWorkspacePresentation';
import { TronClassCourseGrades } from './TronClassCourseGrades';
import { TronClassExams } from './TronClassExams';
import { TronClassAssignment } from './TronClassAssignment';
import { SourceLink, tronClassTime } from './TronClassSource';
import { TronClassMaterialDownload } from './TronClassMaterialDownload';
import { TronClassAgentAccess } from './TronClassAgentAccess';
import { createTronClassAgentClient } from '@/lib/tronClassAgentClient';
import {
  captureTronClassSnapshotGuard,
  invalidateTronClassSnapshot,
  notifyTronClassConnectionSettled,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  subscribeTronClassSnapshotInvalidation,
  type TronClassSnapshotScope,
} from '@/lib/tronClassSnapshotContinuity';
import { sameTronClassDraftScope, type TronClassLocalDraft } from './tronClassLocalDraft';
import { schoolCourseHref, type SchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './tronclass.module.css';

type SchoolDraft = { studentKey: string; draft: TronClassLocalDraft };
const MAX_LOCAL_DRAFTS = 5;
type HomeworkFilter = 'all' | TronClassHomeworkState;
const homeworkFilters: { value: HomeworkFilter; label: string }[] = [
  { value: 'all', label: '全部作業' },
  { value: 'pending', label: '待繳交' },
  { value: 'overdue', label: '已過截止' },
  { value: 'unknown', label: '狀態待確認' },
  { value: 'submitted', label: '已繳交' },
];

function verifiedStudentKey(connection: TronClassConnection | null): string | null {
  return connection?.connected && typeof connection.studentKey === 'string' &&
    /^[a-f0-9]{64}$/.test(connection.studentKey) ? connection.studentKey : null;
}

export function TronClassWorkspace({ googleManagementEnabled = false }: { googleManagementEnabled?: boolean }) {
  return (
    <SiteShell title="TronClass" schoolName="靜宜大學">
      <TronClassWorkspaceContent standalone googleManagementEnabled={googleManagementEnabled} />
    </SiteShell>
  );
}

export function TronClassWorkspaceContent({ standalone = false, googleManagementEnabled = false, destination }: {
  standalone?: boolean;
  googleManagementEnabled?: boolean;
  destination?: SchoolCourseDestination;
}) {
  const params = useSearchParams();
  const hash = useLocationHash();
  const courseworkPath = currentReturnPath(destination ? `/classroom/school/${destination.courseId}` : standalone ? '/tronclass' : '/classroom',
    params?.toString() || (standalone ? 'campus=pu' : ''), hash);
  const [bindingConsent] = useState(createTronClassBindingConsent);
  const platform = useOptionalNuniSession();
  const firebase = useAuth();
  const platformSession = platform?.session;
  const platformAccountId = platformSession?.platformAccountId ?? null;
  const platformContext = platformSession?.context ?? null;
  const firebaseOwner = platformSession ? null : firebase.user?.uid ?? null;
  const latestFirebaseUser = useRef(firebase.user);
  useLayoutEffect(() => { latestFirebaseUser.current = firebase.user; }, [firebase.user]);
  const identity = useMemo<TronClassIdentity | null>(() => {
    if (platformAccountId !== null && platformContext !== null)
      return { kind: 'platform', context: platformContext };
    if (firebaseOwner) return { kind: 'firebase', getIdToken: async () => {
      const user = latestFirebaseUser.current;
      if (!user || user.uid !== firebaseOwner)
        throw new TronClassRequestError('SESSION_CHANGED', '登入帳號已變更，請重新開啟此頁面。', 409);
      return user.getIdToken();
    } };
    return null;
  }, [platformAccountId, platformContext, firebaseOwner]);
  const platformBlocked =
    !!platform && (platform.loading || !!platform.error || platform.pendingLogout);
  const loading = platform?.loading || (!platformSession && firebase.loading);
  const owner = platformSession
    ? `platform:${platformSession.platformAccountId}`
    : firebase.user
      ? `firebase:${firebase.user.uid}`
      : null;
  const workspaceKey = platformSession ? `${owner}:${platformSession.context}` : owner;
  const snapshotScope = useMemo<TronClassSnapshotScope | null>(() =>
    platformAccountId !== null && platformContext !== null
      ? { kind: 'platform', accountId: platformAccountId, context: platformContext, schoolId: 'pu' }
      : firebaseOwner ? { kind: 'firebase', uid: firebaseOwner, schoolId: 'pu' } : null,
  [platformAccountId, platformContext, firebaseOwner]);
  const ready =
    (platformContext !== null || !!firebaseOwner) && !!owner && !platformBlocked && !loading &&
    (platformSession || !firebase.error);
  // A platform refresh retains its previously verified account/context while
  // loading. Keep only that identity's page-memory drafts, not the private UI or
  // its active requests. Error, logout or a different key destroys the boundary.
  const retainDuringPlatformRefresh = !!platformSession && platform?.loading &&
    !platform.error && !platform.pendingLogout;

  return (
    <div className={styles.workspace}>
      {(standalone || (ready && platformSession && googleManagementEnabled)) && (
        <nav className={styles.workspaceLinks} aria-label="課程與帳號">
          {standalone && <Link className={styles.back} href="/classroom">返回課程空間</Link>}
          {ready && platformSession && googleManagementEnabled && (
            <Link className={styles.back} href={`/auth/platform/link/google?${new URLSearchParams({ returnUrl: courseworkPath })}`}>
              綁定 Google 帳號
            </Link>
          )}
        </nav>
      )}
      {!ready && (
        <section className={styles.panel}>
          {loading ? (
            <p role="status">正在確認登入狀態…</p>
          ) : (
            <>
              <h2>連接你的學校課程</h2>
              <p>
                {platform?.pendingLogout
                  ? '請先完成登出，再登入要連接課程的帳號。'
                  : platform?.error || '登入後即可查看自己的課程、作業、公告與教材。'}
              </p>
              <div className={styles.actions}>
                <Link className="btn primary" href={`/login?${new URLSearchParams({ campus: 'pu', returnUrl: courseworkPath })}`}>
                  登入 nuni
                </Link>
                {platform?.error && (
                  <button className="btn" onClick={() => void platform.refresh()}>
                    重新確認登入
                  </button>
                )}
                {platform?.pendingLogout && (
                  <button className="btn" onClick={() => void platform.logout()}>
                    完成登出
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {(ready || retainDuringPlatformRefresh) && (
        <AccountDraftRetention key={workspaceKey} identity={identity!} owner={owner!} active={!!ready}
          bindingConsent={bindingConsent} snapshotScope={snapshotScope!} destination={destination} />
      )}
    </div>
  );
}

function AccountDraftRetention({ identity, owner, active, bindingConsent, snapshotScope, destination }: {
  identity: TronClassIdentity; owner: string; active: boolean; bindingConsent: TronClassBindingConsent;
  snapshotScope: TronClassSnapshotScope;
  destination?: SchoolCourseDestination;
}) {
  const [recoveryDrafts, setRecoveryDrafts] = useState<SchoolDraft[]>([]);
  // No hidden editor/DOM remains during verification. Remounting the account
  // requires a fresh school status; recovery still requires the same studentKey
  // and a fresh prepare before the retained text or File handles become visible.
  return active ? <AccountWorkspace identity={identity} owner={owner}
    recoveryDrafts={recoveryDrafts} setRecoveryDrafts={setRecoveryDrafts} bindingConsent={bindingConsent}
    snapshotScope={snapshotScope} destination={destination} /> : null;
}

function AccountWorkspace({ identity, owner, recoveryDrafts, setRecoveryDrafts, bindingConsent, snapshotScope, destination }: {
  identity: TronClassIdentity;
  owner: string;
  recoveryDrafts: SchoolDraft[];
  setRecoveryDrafts: Dispatch<SetStateAction<SchoolDraft[]>>;
  bindingConsent: TronClassBindingConsent;
  snapshotScope: TronClassSnapshotScope;
  destination?: SchoolCourseDestination;
}) {
  const client = useMemo(() => createTronClassClient(identity), [identity]);
  const agentClient = useMemo(() => createTronClassAgentClient(identity), [identity]);
  const [connection, setConnection] = useState<TronClassConnection | null>(null);
  const [historyRevision, setHistoryRevision] = useState<string | null>(null);
  const coursePeriod = connection?.revision && historyRevision === connection.revision ? 'ended' : undefined;
  const [loading, setLoading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [awaitingBindingConsent, setAwaitingBindingConsent] = useState(false);
  const [error, setError] = useState('');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [editing, setEditing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const draftScope = useRef<{ studentKey: string; revision: string } | null>(null);
  const alive = useRef(true);
  const lock = useRef(false);
  const connectionRequest = useRef(0);
  const connectController = useRef<AbortController | null>(null);
  // A canceled request or rejected transport response does not establish whether
  // the server committed a replacement. Keep only non-secret form context.
  const connectRecovery = useRef<{ account: string; revision: string | null; message: string } | null>(null);
  const acceptConnection = useCallback((value: TronClassConnection) => {
    // A fresh, current status can revoke shared reads. Passive cache lookups
    // cannot do this, since their connection object may belong to an old request.
    if (!value.connected || (value.expiresAt !== null && Date.parse(value.expiresAt) <= Date.now())) {
      invalidateTronClassSnapshot(snapshotScope);
    }
    const studentKey = verifiedStudentKey(value);
    draftScope.current = studentKey && value.revision ? { studentKey, revision: value.revision } : null;
    if (value.connected || !value.account) {
      setRecoveryDrafts((drafts) => studentKey ? drafts.filter((draft) => draft.studentKey === studentKey) : []);
    }
    if (value.connected) bindingConsent.accept(owner, value.revision, value.account);
    setAwaitingBindingConsent(false);
    setConnection(value);
  }, [bindingConsent, owner, setRecoveryDrafts, snapshotScope]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // An unresolved replacement of the same school account must not pause
      // the workspace. Status compares accounts before consent is paused.
      connectController.current?.abort();
      connectController.current = null;
      lock.current = false;
      draftScope.current = null;
    };
  }, [client, bindingConsent, owner]);
  useEffect(() => {
    let current = true;
    const request = ++connectionRequest.current;
    const controller = new AbortController();
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    void client.status(controller.signal).then(
      (value) => {
        if (!current || request !== connectionRequest.current || !snapshotCurrent()) return;
        setBusy(false);
        const recovery = connectRecovery.current;
        // On a first connection there may be no previously accepted revision.
        // A status read must not silently authorize a different school account.
        if (recovery && value.connected &&
          value.account?.trim().toLowerCase() !== recovery.account.toLowerCase()) {
          bindingConsent.changed(owner, recovery.revision, value.account);
        }
        const pause = value.connected && !bindingConsent.permits(owner, value.revision, value.account);
        if (pause) {
          invalidateTronClassSnapshot(snapshotScope);
          setAwaitingBindingConsent(true);
          setConnection(value);
        } else acceptConnection(value);
        connectRecovery.current = null;
        setEditing(!value.connected);
        setAccount(value.account ?? recovery?.account ?? '');
        setError(pause ? 'TronClass 連接已變更。請確認目前的學校帳號，再繼續讀取課程。' :
          recovery && value.connected && value.revision === recovery.revision
            ? '原有連接仍存在；這次更新未確認，請先核對目前的學校帳號。'
            : !value.connected && recovery
              ? recovery.message
              : !value.connected && value.account ? 'TronClass 登入已失效，請重新連接後繼續。' : '');
        setLoading(false);
      },
      (reason) => {
        if (!current || request !== connectionRequest.current || !snapshotCurrent()) return;
        invalidateTronClassSnapshot(snapshotScope);
        setBusy(false);
        setError(connectRecovery.current
          ? '尚未確認這次連接是否成功。請先重新確認連接，不需要再次輸入密碼。'
          : tronClassErrorMessage(reason));
        setLoading(false);
      },
    );
    return () => {
      current = false;
      controller.abort();
    };
  }, [client, epoch, acceptConnection, bindingConsent, owner, snapshotScope]);

  useEffect(() => subscribeTronClassSnapshotInvalidation(snapshotScope, source => {
    ++connectionRequest.current;
    connectController.current?.abort();
    connectController.current = null;
    lock.current = false;
    draftScope.current = null;
    setPassword('');
    setBusy(false);
    setSubmissionBusy(false);
    setConnection(null);
    setDisconnecting(false);
    setAwaitingBindingConsent(false);
    setLoading(source === 'remote');
    setError(source === 'remote' ? '' : '課務連接已更新，請重新確認後再讀取。');
    if (source === 'remote') setEpoch(value => value + 1);
  }), [snapshotScope]);

  useEffect(() => {
    if (!connection?.connected || !connection.expiresAt) return;
    const expiresAt = Date.parse(connection.expiresAt);
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
        return;
      }
      invalidateTronClassSnapshot(snapshotScope);
      setConnection({ ...connection, connected: false });
      setEditing(true);
      setError('TronClass 登入已失效，請重新連接後繼續。');
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [connection, snapshotScope]);

  function suspendDraft() {
    // Keep page-memory drafts sealed until the same school identity is verified.
    draftScope.current = null;
  }

  function retainDraft(revision: string, studentKey: string | null, draft: TronClassLocalDraft | null,
    courseId: number, homeworkId: number) {
    const current = draftScope.current;
    if (!alive.current || !studentKey || !current ||
      current.revision !== revision || current.studentKey !== studentKey) return;
    setRecoveryDrafts((values) => {
      const otherDrafts = values.filter((value) => value.studentKey === studentKey &&
        !sameTronClassDraftScope(value.draft, courseId, homeworkId));
      if (!draft) return otherDrafts;
      // The list stops opening a sixth new editor; never evict an existing draft.
      if (otherDrafts.length >= MAX_LOCAL_DRAFTS) return values;
      return [...otherDrafts, { studentKey, draft }];
    });
  }

  function reloadStatus(sourceRevision?: string | null, reason?: unknown) {
    invalidateTronClassSnapshot(snapshotScope);
    ++connectionRequest.current;
    suspendDraft();
    setPassword('');
    setDisconnecting(false);
    if (reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_BINDING_CHANGED')
      bindingConsent.changed(owner, sourceRevision ?? null, connection?.account);
    if (reason instanceof TronClassRequestError && keepsTronClassConnectEntry(reason.code)) {
      // Keep compare-and-set revision and the account/password form. School
      // session expiry and nuni session codes are not a binding wipe.
      setConnection((value) => value ? { ...value, connected: false } : value);
      setEditing(true);
      setLoading(false);
      setError(reason.code === 'TRONCLASS_RECONNECT_REQUIRED'
        ? 'TronClass 登入已失效，請重新連接後繼續。'
        : tronClassErrorMessage(reason));
      return;
    }
    setConnection(null);
    setLoading(true);
    setError('');
    setEpoch((value) => value + 1);
  }

  function onWorkspaceConnectionChanged(reason?: unknown) {
    // A refresh from a revision-scoped view can discover a replacement binding.
    // Keep that status separate from accepting it for coursework and Agent access.
    reloadStatus(connection?.revision, reason);
  }

  async function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || submissionBusy || !account.trim() || !password || !connection) return;
    lock.current = true;
    const request = ++connectionRequest.current;
    const controller = new AbortController();
    connectController.current = controller;
    const expectedRevision = connection.revision;
    const suppliedAccount = account.trim();
    invalidateTronClassSnapshot(snapshotScope);
    connectRecovery.current = { account: suppliedAccount, revision: expectedRevision,
      message: '連接尚未完成。請核對學校帳號後再試一次。' };
    bindingConsent.accept(owner, expectedRevision, suppliedAccount);
    setBusy(true);
    setError('');
    const suppliedPassword = password;
    setPassword('');
    suspendDraft();
    // Retire old reads, downloads and grants before starting a replacement login.
    setConnection({ ...connection, connected: false });
    try {
      const value = await client.connect(suppliedAccount, suppliedPassword, expectedRevision, controller.signal);
      if (!alive.current || controller.signal.aborted || request !== connectionRequest.current) return;
      connectRecovery.current = null;
      acceptConnection(value);
      setAccount(value.account ?? '');
      setEditing(!value.connected);
      setDisconnecting(false);
    } catch (reason) {
      if (!alive.current || controller.signal.aborted || request !== connectionRequest.current) return;
      if (reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_BINDING_CHANGED') {
        reloadStatus(expectedRevision, reason);
      } else if (reason instanceof TronClassRequestError &&
        ['TRONCLASS_INVALID_CREDENTIALS', 'TRONCLASS_INVALID_INPUT'].includes(reason.code)) {
        // Explicit pre-commit rejection: retain the existing reconnect form.
        connectRecovery.current = null;
        setError(tronClassErrorMessage(reason));
      } else {
        // Timeout, network failure, malformed success and generic server errors
        // may follow a committed binding. Never offer another write with its
        // obsolete CAS revision before reading the authoritative status.
        connectRecovery.current = { account: suppliedAccount, revision: expectedRevision, message: tronClassErrorMessage(reason) };
        reloadStatus();
      }
    } finally {
      notifyTronClassConnectionSettled(snapshotScope);
      // A late response from a canceled attempt must not unlock a newer one.
      if (connectController.current === controller) {
        connectController.current = null;
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  function cancelConnect() {
    const controller = connectController.current;
    if (!controller) return;
    connectController.current = null;
    ++connectionRequest.current;
    controller.abort();
    lock.current = false;
    setBusy(false);
    // Cancellation cannot reverse a binding committed just before the abort.
    // Read its current revision before allowing another login or showing data.
    reloadStatus();
    notifyTronClassConnectionSettled(snapshotScope);
  }

  async function disconnect() {
    if (lock.current || submissionBusy || !connection) return;
    lock.current = true;
    setBusy(true);
    setError('');
    // Explicit unlink also discards local work even if the request later fails.
    invalidateTronClassSnapshot(snapshotScope);
    const request = ++connectionRequest.current;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    draftScope.current = null;
    setRecoveryDrafts([]);
    setConnection({ ...connection, connected: false });
    try {
      const value = await client.disconnect(connection.revision);
      if (!alive.current || request !== connectionRequest.current || !snapshotCurrent()) return;
      bindingConsent.accept(owner, value.revision, value.account);
      acceptConnection(value);
      setAccount('');
      setPassword('');
      setEditing(true);
      setDisconnecting(false);
    } catch (reason) {
      if (alive.current && request === connectionRequest.current && snapshotCurrent()) {
        lock.current = false;
        setBusy(false);
        reloadStatus(connection.revision, reason instanceof TronClassRequestError &&
          reason.code === 'TRONCLASS_BINDING_CHANGED' ? reason : undefined);
        setError(tronClassErrorMessage(reason));
      }
    } finally {
      notifyTronClassConnectionSettled(snapshotScope);
      if (request === connectionRequest.current) {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  const compactConnection = !!destination && connection?.connected && !awaitingBindingConsent &&
    !loading && !editing && !disconnecting && !error;
  const ConnectionPanel = compactConnection ? 'details' : 'section';

  return (
    <div className={styles.stack}>
      <ConnectionPanel className={`${styles.panel} ${styles.connectionPanel}`} aria-labelledby="tronclass-connection-heading">
        {compactConnection && <summary>學校帳號</summary>}
        <div className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>學校連接</p>
            <h2 id="tronclass-connection-heading">靜宜大學・玩課雲</h2>
            {connection?.connected && (
              <p className={styles.muted}>
                {connection.userName ? `${connection.userName} · ` : ''}
                {connection.account}
              </p>
            )}
          </div>
          {connection?.connected && <span className={styles.connected}>已連接</span>}
        </div>
        {loading && <p role="status">正在確認 TronClass 連接…</p>}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {recoveryDrafts.length > 0 && !connection?.connected && <div className={styles.notice} role="status">
          <p>本頁暫時保留了作業文字與附件。重新連接同一個學校帳號後，可以回到剛才的作業。</p>
          <p>關閉或重新整理頁面會清除保留的草稿。</p>
          <button className={styles.textButton} onClick={() => setRecoveryDrafts([])}>
            清除保留的草稿
          </button>
        </div>}
        {!loading && !connection && (
          <button className="btn" onClick={() => reloadStatus()}>
            重新確認連接
          </button>
        )}
        {awaitingBindingConsent && connection?.connected && !editing && !disconnecting && (
          <button className="btn" onClick={() => {
            acceptConnection(connection);
            setError('');
          }}>
            繼續讀取目前帳號的課程
          </button>
        )}
        {connection && editing && (
          <form onSubmit={(event) => void connect(event)} className={styles.form}>
            <p className={styles.muted}>{identity.kind === 'platform'
              ? `這筆連接會儲存在目前的 ${ACCOUNT_TERMS.platformAccount}。下次請用同一個 ${ACCOUNT_TERMS.platformAccount}登入。`
              : '這筆連接會儲存在目前登入網頁的帳號。下次請用同一個帳號和登入方式。'}</p>
            <fieldset disabled={busy || submissionBusy}>
              <div className={styles.credentials}>
                <label htmlFor="tronclass-account">
                  學校帳號
                  <input
                    id="tronclass-account"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={120}
                    required
                    value={account}
                    onChange={(event) => setAccount(event.target.value)}
                  />
                </label>
                <label htmlFor="tronclass-password">
                  學校密碼
                  <input
                    id="tronclass-password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={512}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
              </div>
              <div className={styles.actions}>
                <button className="btn primary" type="submit">
                  {busy ? '連接中…' : connection.connected ? '更新連接' : '連接 TronClass'}
                </button>
                {connection.connected && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setPassword('');
                    }}
                  >
                    取消
                  </button>
                )}
              </div>
            </fieldset>
            {busy && (
              <div className={styles.actions}>
                <p role="status" className={styles.muted}>
                  正在登入學校平台，這可能需要一點時間。
                </p>
                <button className="btn" type="button" onClick={cancelConnect}>
                  取消連接
                </button>
              </div>
            )}
          </form>
        )}
        {connection?.connected && !editing && !disconnecting && (
          <div className={styles.actions}>
            <button
              className="btn"
              disabled={busy || submissionBusy}
              onClick={() => {
                setEditing(true);
                setError('');
              }}
            >
              重新連接／更換帳號
            </button>
            <button
              className={styles.textButton}
              disabled={busy || submissionBusy}
              onClick={() => setDisconnecting(true)}
            >
              解除連接
            </button>
          </div>
        )}
        {disconnecting && (
          <div className={styles.notice}>
            <p>解除後會停止同步，已繳交的作業仍會留在 TronClass。</p>
            <div className={styles.actions}>
              <button
                className="btn"
                disabled={busy || submissionBusy}
                onClick={() => void disconnect()}
              >
                {busy ? '處理中…' : '確認解除連接'}
              </button>
              <button
                className={styles.textButton}
                disabled={busy}
                onClick={() => setDisconnecting(false)}
              >
                保留連接
              </button>
            </div>
          </div>
        )}
      </ConnectionPanel>
      {connection?.connected && connection.revision && !awaitingBindingConsent && (
        <>
          {!destination && <div className={styles.tabs} role="group" aria-label="課程期間">
            <button type="button" className={coursePeriod ? '' : styles.tabActive} aria-pressed={!coursePeriod}
              disabled={busy || submissionBusy} onClick={() => setHistoryRevision(null)}>目前課程</button>
            <button type="button" className={coursePeriod ? styles.tabActive : ''} aria-pressed={!!coursePeriod}
              disabled={busy || submissionBusy} onClick={() => setHistoryRevision(connection.revision)}>歷年課程</button>
          </div>}
          <ConnectedWorkspace
            key={`${connection.revision}:${coursePeriod ?? 'current'}`}
            client={client}
            coursePeriod={coursePeriod}
            revision={connection.revision}
            owner={owner}
            connection={connection}
            snapshotScope={snapshotScope}
            destination={destination}
            onConnectionChanged={onWorkspaceConnectionChanged}
            onSubmissionBusy={setSubmissionBusy}
            recoveryDrafts={recoveryDrafts.filter((value) => value.studentKey === verifiedStudentKey(connection))
              .map((value) => value.draft)}
            onDiscardDraft={(courseId, homeworkId) =>
              retainDraft(connection.revision!, verifiedStudentKey(connection), null, courseId, homeworkId)}
            onDraftChange={(draft, courseId, homeworkId) =>
              retainDraft(connection.revision!, verifiedStudentKey(connection), draft, courseId, homeworkId)}
          />
        </>
      )}
      {connection?.connected && connection.revision && !awaitingBindingConsent && (
        <details className={styles.agentSettings}>
          <summary>助理的課程存取設定</summary>
          <TronClassAgentAccess key={`agent:${connection.revision}`} client={agentClient}
            revision={connection.revision} onConnectionChanged={onWorkspaceConnectionChanged} />
        </details>
      )}
    </div>
  );
}

function ConnectedWorkspace({
  client,
  coursePeriod,
  revision,
  owner,
  connection,
  snapshotScope,
  onConnectionChanged,
  onSubmissionBusy,
  recoveryDrafts,
  onDiscardDraft,
  onDraftChange,
  destination,
}: {
  client: TronClassClient;
  coursePeriod?: 'ended';
  revision: string;
  owner: string;
  connection: TronClassConnection;
  snapshotScope: TronClassSnapshotScope;
  onConnectionChanged: (reason?: unknown) => void;
  onSubmissionBusy: (busy: boolean) => void;
  recoveryDrafts: TronClassLocalDraft[];
  onDiscardDraft: (courseId: number, homeworkId: number) => void;
  onDraftChange: (draft: TronClassLocalDraft | null, courseId: number, homeworkId: number) => void;
  destination?: SchoolCourseDestination;
}) {
  const loginRevision = useOptionalNuniSession()?.session?.courseworkRevision;
  const campusOverview = !destination && !coursePeriod && loginRevision === revision && snapshotScope.kind === 'platform';
  const [snapshot, setSnapshot] = useState<TronClassSnapshot | null>(() =>
    destination || coursePeriod ? null : readTronClassSnapshot(snapshotScope, connection, campusOverview));
  const [courseIndex, setCourseIndex] = useState<TronClassCourseIndex | null>(null);
  const [indexError, setIndexError] = useState('');
  const [directoryNotice, setDirectoryNotice] = useState('');
  const [indexLoading, setIndexLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [draftError, setDraftError] = useState('');
  const [course, setCourse] = useState(destination ? String(destination.courseId) : 'all');
  const [tab, setTab] = useState<TronClassCourseTab>(destination?.tab ?? 'homework');
  const pendingDestination = useRef(destination);
  const [query, setQuery] = useState('');
  const [courseQuery, setCourseQuery] = useState('');
  const [semester, setSemester] = useState('all');
  const [now, setNow] = useState(Date.now);
  const [homeworkFilter, setHomeworkFilter] = useState<HomeworkFilter>('all');
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const [selected, setSelected] = useState<TronClassHomeworkItem | null>(null);
  const [selectedDraft, setSelectedDraft] = useState<TronClassLocalDraft | undefined>();
  const alive = useRef(true);
  const generation = useRef(0);
  const indexGeneration = useRef(0);
  const directorySequence = useRef(0);
  const acceptedDirectorySequence = useRef(0);
  const syncController = useRef<AbortController | null>(null);
  const indexController = useRef<AbortController | null>(null);
  const courseHeading = useRef<HTMLHeadingElement | null>(null);
  const focusCourseHeading = useRef(false);
  const currentConnectionChanged = useRef(onConnectionChanged);
  useEffect(() => {
    currentConnectionChanged.current = onConnectionChanged;
  }, [onConnectionChanged]);

  async function sync(scope = course, replace = false) {
    if (coursePeriod && scope === 'all') return;
    const request = ++generation.current;
    const directoryOrder = ++directorySequence.current;
    syncController.current?.abort();
    const controller = new AbortController();
    syncController.current = controller;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    setLoading(true);
    setSyncError('');
    setDirectoryNotice('');
    if (replace) setSnapshot(null);
    const fullOverview = campusOverview && scope === 'all';
    try {
      let value = await client.sync(scope === 'all' ? undefined : Number(scope), controller.signal, courseIndex?.revision ?? snapshot?.revision ?? revision, fullOverview, coursePeriod);
      if (!alive.current || request !== generation.current || !snapshotCurrent()) return;
      if (value.revision !== revision) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        setSnapshot(null);
        currentConnectionChanged.current();
        return;
      }
      const requested = pendingDestination.current;
      if (requested && scope === String(requested.courseId) &&
        !value.courses.some(item => item.id === requested.courseId)) {
        setSnapshot(null);
        setSelected(null);
        setSelectedDraft(undefined);
        setDirectoryNotice('目前無法存取這門課程，請回到我的課程重新確認。');
        return;
      }
      if (scope === 'all') {
        // A backend cache or another mounted reader may finish out of order.
        // Keep this page on the same newest display version as the other views.
        const remembered = readTronClassSnapshot(snapshotScope, connection);
        if (remembered && (Date.parse(remembered.fetchedAt) > Date.parse(value.fetchedAt) ||
          (!fullOverview && remembered.fetchedAt === value.fetchedAt))) {
          value = remembered;
          if (fullOverview && !readTronClassSnapshot(snapshotScope, connection, true)) {
            value = { ...remembered, partial: true };
            setDirectoryNotice('目前顯示較新的作業資料。公告、教材與其他活動尚待更新。');
          }
        } else publishTronClassSnapshot(snapshotScope, revision, value, fullOverview ? 'overview' : 'all');
      } else if (!coursePeriod) invalidateTronClassSnapshot(snapshotScope);
      setSnapshot(value);
      if (requested && scope === String(requested.courseId)) {
        pendingDestination.current = undefined;
        if (requested.homeworkId) {
          const item = value.homework.find(row => row.courseId === requested.courseId && row.id === requested.homeworkId);
          const role = value.courses.find(row => row.id === requested.courseId)?.courseRole;
          if (!item) setDirectoryNotice('這次未取得指定作業，請重新讀取這門課。');
          else if (role !== 'student') setDirectoryNotice('目前無法確認這份作業的個人繳交權限。');
          else openHomework(item);
        }
      }
      if (directoryOrder >= acceptedDirectorySequence.current) {
        acceptedDirectorySequence.current = directoryOrder;
        const errors = value.errors.filter((issue) => issue.area === 'courses' && issue.courseId === null)
          .map((issue) => ({ courseId: null, area: 'courses' as const, message: issue.message }));
        setCourseIndex({ kind: 'course-index', revision: value.revision, fetchedAt: value.fetchedAt,
          courses: value.courses, errors, partial: errors.length > 0 });
        setIndexError('');
      }
    } catch (reason) {
      if (!alive.current || request !== generation.current || !snapshotCurrent()) return;
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        ++indexGeneration.current;
        syncController.current?.abort();
        indexController.current?.abort();
        setSnapshot(null);
        setSelected(null);
        setSelectedDraft(undefined);
        currentConnectionChanged.current(reason);
      } else {
        setSyncError(tronClassErrorMessage(reason));
      }
    } finally {
      if (alive.current && request === generation.current) setLoading(false);
    }
  }

  async function loadCourseIndex() {
    const request = ++indexGeneration.current;
    const directoryOrder = ++directorySequence.current;
    indexController.current?.abort();
    const controller = new AbortController();
    indexController.current = controller;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    setIndexLoading(true);
    setIndexError('');
    setDirectoryNotice('');
    try {
      const value = await client.courses(controller.signal, courseIndex?.revision ?? snapshot?.revision ?? revision, coursePeriod);
      if (!alive.current || request !== indexGeneration.current || !snapshotCurrent()) return;
      if (value.revision !== revision) { currentConnectionChanged.current(); return; }
      if (directoryOrder >= acceptedDirectorySequence.current) {
        acceptedDirectorySequence.current = directoryOrder;
        // A native course starts with its own verified index and targeted read.
        // A newer overview in another page must not leave this destination empty.
        const retained = [snapshot, coursePeriod || destination ? null : readTronClassSnapshot(snapshotScope, connection)]
          .filter((item): item is TronClassSnapshot => item !== null);
        // An older directory cannot revoke membership confirmed by a newer
        // coursework read. Partial coverage cannot establish removal either.
        if (retained.some((item) => Date.parse(item.fetchedAt) > Date.parse(value.fetchedAt))) return;
        if (!value.partial && value.errors.length === 0) {
          const availableCourses = new Set(value.courses.map((item) => item.id));
          const removed = destination
            ? !availableCourses.has(destination.courseId)
            : retained.some((item) => item.courses.some((entry) => !availableCourses.has(entry.id)));
          if (removed) {
            ++generation.current;
            syncController.current?.abort();
            if (!coursePeriod) invalidateTronClassSnapshot(snapshotScope);
            setSnapshot(null);
            setSelected(null);
            setSelectedDraft(undefined);
            setCourse(destination ? String(destination.courseId) : 'all');
            setQuery('');
            setCourseQuery('');
            setSemester('all');
            setHomeworkFilter('all');
            setTab('homework');
            setLoading(false);
            setSyncError('');
            setDraftError('');
            focusCourseHeading.current = true;
            setDirectoryNotice(destination
              ? '目前無法存取這門課程，請回到我的課程重新確認。'
              : '課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。');
          }
        }
        setCourseIndex(value);
        const requested = pendingDestination.current;
        if (requested) {
          const target = value.courses.find(item => item.id === requested.courseId);
          if (!target) {
            setDirectoryNotice(value.partial ? '課程清單尚未完整取得，請重新讀取。' : '目前無法存取這門課程，請回到我的課程重新確認。');
          } else {
            setCourse(String(requested.courseId));
            setTab(requested.tab === 'grades' && target.courseRole !== 'student' ? 'homework' : requested.tab);
            void sync(String(requested.courseId), true);
          }
        }
      }
    } catch (reason) {
      if (!alive.current || request !== indexGeneration.current || !snapshotCurrent()) return;
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        ++indexGeneration.current;
        syncController.current?.abort();
        indexController.current?.abort();
        setSnapshot(null);
        setSelected(null);
        setSelectedDraft(undefined);
        currentConnectionChanged.current(reason);
      } else if (directoryOrder >= acceptedDirectorySequence.current) setIndexError(tronClassErrorMessage(reason));
    } finally {
      if (alive.current && request === indexGeneration.current) setIndexLoading(false);
    }
  }

  useEffect(() => {
    alive.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a verified binding starts a course directory read
    void loadCourseIndex();
    if (campusOverview) void sync('all');
    return () => {
      alive.current = false;
      syncController.current?.abort();
      indexController.current?.abort();
    };
    // The enclosing key is the verified account/binding revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, revision, campusOverview, coursePeriod]);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, []);

  const courses = courseIndex?.courses ?? snapshot?.courses ?? [];
  const selectedCourse = courses.find((item) => String(item.id) === course);
  const CourseHeading = destination ? 'h1' : 'h2';
  const showingDirectory = course === 'all' && !snapshot && !loading;
  const showCourseList = showingDirectory || (campusOverview && course === 'all');
  const semesters = [...new Set(courses.map((item) => item.semester).filter((value): value is string => !!value))];
  const directoryCourses = courses.filter((item) =>
    (semester === 'all' || item.semester === semester) &&
    `${item.name} ${tronClassCourseMeta(item)}`.toLocaleLowerCase().includes(courseQuery.trim().toLocaleLowerCase()));
  useLayoutEffect(() => {
    if (focusCourseHeading.current) {
      courseHeading.current?.focus();
      focusCourseHeading.current = false;
    }
  }, [course, showingDirectory]);
  const includes = (item: { courseId: number | null; title: string; courseName: string }) =>
    (course === 'all' || String(item.courseId) === course) &&
    `${item.title} ${item.courseName}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  const matchingHomework = snapshot?.homework.filter(includes) ?? [];
  const homeworkCounts: Record<HomeworkFilter, number> = { all: matchingHomework.length, pending: 0, overdue: 0, unknown: 0, submitted: 0 };
  for (const item of matchingHomework) homeworkCounts[tronClassHomeworkState(item, now)]++;
  const homework = matchingHomework
    .filter((item) => homeworkFilter === 'all' || tronClassHomeworkState(item, now) === homeworkFilter)
    .sort((left, right) => compareTronClassHomework(left, right, now));
  const announcements = snapshot?.announcements.filter(includes) ?? [];
  const materials = snapshot?.materials.filter(includes) ?? [];
  const activities = snapshot?.otherActivities?.filter(item => (course === 'all' || String(item.courseId) === course) &&
    item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const feedTab = tab === 'homework' || tab === 'announcements' || tab === 'materials';
  const count =
    tab === 'homework'
      ? homework.length
      : tab === 'announcements'
        ? announcements.length
        : materials.length;
  function selectCourse(value: string) {
    if (submissionBusy) return;
    setDraftError('');
    focusCourseHeading.current = true;
    setSelected(null);
    setSelectedDraft(undefined);
    setQuery('');
    setHomeworkFilter('all');
    setTab('homework');
    setNow(Date.now());
    setCourse(value);
    if (value !== 'all' || campusOverview) {
      void sync(value, true);
      return;
    }
    // Explicit return to the directory retires a pending single-course read.
    ++generation.current;
    syncController.current?.abort();
    setSnapshot(null);
    setLoading(false);
    setSyncError('');
    setTab('homework');
    if (coursePeriod) void loadCourseIndex();
  }

  function openHomework(item: TronClassHomeworkItem) {
    if (submissionBusy || coursePeriod) return;
    const draft = recoveryDrafts.find((value) => sameTronClassDraftScope(value, item.courseId, item.id));
    if (!draft && recoveryDrafts.length >= MAX_LOCAL_DRAFTS) {
      setDraftError(`本頁已保留 ${MAX_LOCAL_DRAFTS} 份草稿。請先繼續或清除其中一份，再開啟其他作業。`);
      return;
    }
    setDraftError('');
    setSelectedDraft(draft);
    setSelected(item);
  }

  return (
    <>
      {campusOverview && courses.length > 0 && <section className={styles.panel} aria-label="TronClass 課表">
        <h2>TronClass 課表</h2><TronClassScheduleList courses={courses} />
      </section>}
      <section className={styles.panel} aria-labelledby="tronclass-courses-heading">
        <div className={styles.heading}>
          <div>
            {!destination && <p className={styles.eyebrow}>靜宜大學・玩課雲</p>}
            <CourseHeading ref={courseHeading} id="tronclass-courses-heading" tabIndex={-1}>
              {course !== 'all' ? selectedCourse?.name ?? '課程內容' : coursePeriod ? '歷年課程' : snapshot || loading ? '跨課程作業' : '我的課程'}
            </CourseHeading>
            {!destination && selectedCourse && <p className={styles.courseMeta}>{tronClassCourseMeta(selectedCourse)}</p>}
            <p className={styles.muted}>
              {courseIndex || snapshot
                ? `更新於 ${tronClassTime(courseIndex?.fetchedAt ?? snapshot!.fetchedAt)}`
                : indexLoading ? '正在讀取課程清單…' : '尚未取得課程清單。'}
            </p>
            {snapshot && <p className={styles.sourceStamp}>
              課務資料讀取於 {tronClassTime(snapshot.fetchedAt)}{snapshot.partial ? ' · 部分資料待確認' : ' · 本次範圍已讀取'}
            </p>}
          </div>
          <div className={styles.directoryActions}>
            {!destination && !showCourseList && <button className="btn" disabled={submissionBusy} onClick={() => selectCourse('all')}>
              返回課程清單
            </button>}
            <button className={styles.textButton} disabled={indexLoading || submissionBusy} onClick={() => {
              setCourseQuery('');
              setSemester('all');
              void loadCourseIndex();
            }}>
              重新讀取課程清單
            </button>
          </div>
        </div>
        {syncError && (
          <p className={styles.error} role="alert">
            {syncError}
          </p>
        )}
        {draftError && (
          <p className={styles.error} role="alert">
            {draftError}
          </p>
        )}
        {syncError && snapshot && <p className={styles.notice} role="status">
          這次讀取未完成，以下保留上次取得的資料。請依上方讀取時間核對，或重新讀取。
        </p>}
        {indexError && <div className={styles.notice}>
          <p role="alert">課程清單：{indexError}</p>
        </div>}
        {directoryNotice && <p className={styles.notice} role="status">{directoryNotice}</p>}
        {courseIndex?.partial && <p className={styles.notice} role="status">
          課程清單不完整，可重新讀取課程清單。
        </p>}
        {loading && <p role="status" className={styles.muted}>
          {course === 'all' ? '正在讀取跨課程作業…' : '正在讀取這門課的作業、公告與教材…'}
        </p>}
        {!indexLoading && courseIndex && !courseIndex.partial && !courses.length && (
          <p className={styles.empty}>玩課雲目前沒有提供課程。</p>
        )}
        {!coursePeriod && showingDirectory && courses.length > 0 && <p className={styles.muted}>
          先選課程，再查看作業、公告與教材。跨課程作業會另外整理。
        </p>}
        {snapshot?.partial && (
          <div className={styles.notice} role="status">
            <p>部分資料尚未更新，已取得的內容仍可查看。</p>
            <ul>
              {snapshot.errors.map((item, index) => (
                <li key={`${item.area}:${item.courseId}:${index}`}>{item.message}</li>
              ))}
            </ul>
          </div>
        )}
        {!coursePeriod && recoveryDrafts.length > 0 && !selected && <div className={styles.notice}>
          <h3>本頁保留的作業草稿</h3>
          <p>文字與附件會保留到離開或重新整理本頁；繳交結果請開啟作業查證。最多保留 {MAX_LOCAL_DRAFTS} 份。</p>
          {recoveryDrafts.map((draft) => {
            const recoveryHomework = snapshot?.revision === revision && (course === 'all' || course === String(draft.courseId))
              ? snapshot.homework.find((item) => sameTronClassDraftScope(draft, item.courseId, item.id)) : undefined;
            const draftCourse = courses.find((item) => item.id === draft.courseId);
            return <div key={`${draft.courseId}:${draft.homeworkId}`}>
              <p>{recoveryHomework
                ? `「${recoveryHomework.title}」的文字與附件已保留。`
                : snapshot && course === String(draft.courseId) ? '這次未取得原作業。你可以重新讀取這門課。'
                  : draftCourse ? `請選擇「${draftCourse.name}」並讀取原作業，才能恢復草稿。`
                  : '請重新讀取課程清單，取得原課程與作業後即可恢復草稿。'}</p>
              <div className={styles.actions}>
                <button className="btn" disabled={loading || !recoveryHomework}
                  onClick={() => { if (recoveryHomework) openHomework(recoveryHomework); }}>
                  {recoveryDrafts.length === 1 ? '繼續編輯保留的草稿' : `繼續編輯 ${recoveryHomework?.title ?? '待確認的作業'}`}
                </button>
                <button className={styles.textButton} onClick={() => onDiscardDraft(draft.courseId, draft.homeworkId)}>
                  {recoveryDrafts.length === 1 ? '清除保留的草稿' : `清除 ${recoveryHomework?.title ?? '待確認的作業'} 的草稿`}
                </button>
              </div>
            </div>;
          })}
        </div>}
        {courses.length > 0 && (
          <>
            <div className={styles.filters}>
              {!destination && <label htmlFor="tronclass-course">
                課程
                <select
                  id="tronclass-course"
                  value={course}
                  disabled={submissionBusy}
                  onChange={(event) => selectCourse(event.target.value)}
                >
                  <option value="all">{coursePeriod ? '歷年課程清單' : '課程清單／跨課程作業'}</option>
                  {courses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {tronClassCourseLabel(item)}
                    </option>
                  ))}
                </select>
              </label>}
              {(!coursePeriod || course !== 'all') && <button className="btn" disabled={loading || submissionBusy} onClick={() => {
                if (course === 'all') {
                  setTab('homework');
                  setCourseQuery('');
                  setSemester('all');
                }
                setNow(Date.now());
                void sync();
              }}>
                {course === 'all' ? campusOverview ? '更新課務' : '讀取跨課程作業' : '重新讀取這門課'}
              </button>}
              {snapshot && tab !== 'grades' && <label htmlFor="tronclass-search">
                搜尋
                <input
                  id="tronclass-search"
                  type="search"
                  placeholder={`搜尋${tronClassTabLabels[tab]}名稱`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>}
            </div>
            {!coursePeriod && showingDirectory && semesters.length > 1 && <p className={styles.sortHint}>
              跨課程作業總覽包含所有已讀取學期，不受下方課程篩選影響。
            </p>}
            {showCourseList && <div className={styles.directory}>
              <div className={styles.filters}>
                <label htmlFor="tronclass-course-search">
                  尋找課程
                  <input id="tronclass-course-search" type="search" placeholder="課名、課號或老師"
                    value={courseQuery} onChange={(event) => setCourseQuery(event.target.value)} />
                </label>
                {semesters.length > 1 && <label htmlFor="tronclass-semester">
                  學期
                  <select id="tronclass-semester" value={semester} onChange={(event) => setSemester(event.target.value)}>
                    <option value="all">所有已讀取學期</option>
                    {semesters.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>}
              </div>
              <p className={styles.resultCount} aria-live="polite">{directoryCourses.length} 門符合條件的課程</p>
              {directoryCourses.length === 0 && <div className={styles.empty}>
                <p>沒有符合條件的課程。</p>
                <button className="btn" onClick={() => { setCourseQuery(''); setSemester('all'); }}>清除課程篩選</button>
              </div>}
              <ul className={styles.courseDirectory} aria-label="課程清單">
                {directoryCourses.map((item) => <li key={item.id}>
                  <button className={styles.courseCard} disabled={submissionBusy}
                    onClick={() => selectCourse(String(item.id))} aria-label={`開啟 ${tronClassCourseLabel(item)}`}>
                    <span className={styles.courseCardTop}>
                      <strong>{item.name}</strong>
                      {tronClassCourseStatusLabel(item.status) && <span className={styles.state}>{tronClassCourseStatusLabel(item.status)}</span>}
                    </span>
                    <span className={styles.courseMeta}>{tronClassCourseMeta(item) || `課程 ${item.id}`}</span>
                    <span className={styles.courseCardAction}>查看作業、公告與教材 <span aria-hidden="true">→</span></span>
                  </button>
                </li>)}
              </ul>
            </div>}
            {(course !== 'all' || snapshot) && <div className={styles.tabs} role="group" aria-label="課程資料類型">
              {tronClassCourseTabs(!!selectedCourse, campusOverview, selectedCourse?.courseRole === 'student').map((value) => destination ? (
                <Link key={value} className={tab === value ? styles.tabActive : ''}
                  href={schoolCourseHref(destination.courseId, { tab: value })}
                  aria-current={tab === value ? 'page' : undefined}
                  aria-disabled={submissionBusy || undefined}
                  onClick={event => { if (submissionBusy) event.preventDefault(); }}>
                  {tronClassTabLabels[value]}
                </Link>
              ) : (
                <button
                  key={value}
                  className={tab === value ? styles.tabActive : ''}
                  aria-pressed={tab === value}
                  onClick={() => { setTab(value); setQuery(''); }}
                >
                  {tronClassTabLabels[value]}
                </button>
              ))}
            </div>}
            {!campusOverview && course === 'all' && snapshot && <p className={styles.sortHint}>公告與教材請進入個別課程查看。</p>}
          </>
        )}
        {snapshot && (
          <>
            {tab === 'homework' && <>
              <div className={styles.homeworkFilters} role="group" aria-label="作業繳交狀態">
                {homeworkFilters.map(({ value, label }) => (
                  <button key={value} aria-pressed={homeworkFilter === value}
                    aria-label={`${label}，${homeworkCounts[value]} 份`}
                    onClick={() => setHomeworkFilter(value)}>
                    {label} <span aria-hidden="true">{homeworkCounts[value]}</span>
                  </button>
                ))}
              </div>
            </>}
            {feedTab && (!campusOverview && course === 'all' && tab !== 'homework' ? (
              <p className={styles.empty}>
                請先選擇一門課程，查看該課程的{tab === 'announcements' ? '公告' : '教材'}。
              </p>
            ) : (
              <>
                {query && <div aria-live="polite" className={styles.resultCount}>
                  {count} 筆符合搜尋條件
                </div>}
                {count === 0 && !loading && (
                  <p className={styles.empty}>
                    {snapshot.partial
                      ? '這次沒有取得符合條件的資料，可重新同步或到 TronClass 查看。'
                      : '目前沒有符合條件的資料。'}
                  </p>
                )}
              </>
            ))}
            {tab === 'activities' && (selectedCourse || campusOverview) && (
              activities?.length ? <ul className={styles.list} aria-label="其他活動">
                {activities.map(item => <li key={`${item.courseId}:${item.id}`}><SourceLink href={item.href}>{item.title}</SourceLink></li>)}
              </ul> : <p className={styles.empty}>{activities ? '沒有符合條件的活動。' : '目前無法取得其他活動。'}</p>
            )}
            {tab === 'homework' && (
              <ul className={styles.list} aria-label="作業清單">
                {homework.map((item) => (
                  <li className={styles.homeworkRow} key={`${item.courseId}:${item.id}`}>
                    <div className={styles.itemContent}>
                      <p className={styles.eyebrow}>{item.courseName}</p>
                      <h3>{item.title}</h3>
                      <p className={styles.muted}>
                        {item.deadline
                          ? `${tronClassTime(item.deadline)} 截止`
                          : item.deadlineLabel || '未提供截止時間'}
                      </p>
                    </div>
                    <div className={styles.rowActions}>
                      <span className={item.submitted === true ? styles.submitted : styles.state}>
                        {item.submitted === true
                          ? 'TronClass 已繳交'
                          : item.submitted === false
                            ? tronClassHomeworkState(item, now) === 'overdue' ? '已過截止・未繳交' : '待繳交'
                            : '狀態待確認'}
                      </span>
                      {coursePeriod ? <SourceLink href={item.href}>查看原作業</SourceLink> : <button
                        id={`tronclass-homework-${item.courseId}-${item.id}`}
                        className="btn"
                        disabled={submissionBusy || loading}
                        onClick={() => openHomework(item)}
                      >
                        {item.submitted ? '查看作業' : '準備作業'}
                      </button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {(campusOverview || course !== 'all') && tab === 'announcements' && (
              <ul className={styles.list}>
                {announcements.map((item) => (
                  <li key={`${item.courseId}:${item.id}`}>
                    <article className={styles.contentRow}>
                      <p className={styles.eyebrow}>
                        {item.courseName || '學校公告'}
                        {item.publishedAt ? ` · ${tronClassTime(item.publishedAt)}` : ''}
                      </p>
                      <h3>{item.title}</h3>
                      <p className={styles.bodyText}>{item.content}</p>
                      <SourceLink href={item.href}>查看原始公告</SourceLink>
                    </article>
                  </li>
                ))}
              </ul>
            )}
            {(campusOverview || course !== 'all') && tab === 'materials' && (
              <ul className={styles.list}>
                {materials.map((item) => (
                  <li key={`${item.courseId}:${item.id}`}>
                    <article className={styles.contentRow}>
                      <p className={styles.eyebrow}>{item.courseName}</p>
                      <h3>{item.title}</h3>
                      {item.content && <p className={styles.bodyText}>{item.content}</p>}
                      {item.files.length > 0 && (
                        <ul className={styles.fileLinks}>
                          {item.files.map((file, index) => (
                            <li key={`${file.name}:${index}`}>
                              {!coursePeriod && file.allowDownload &&
                              tronClassUploadKey(file.downloadHref) &&
                              item.courseId &&
                              typeof item.id === 'number' ? (
                                <TronClassMaterialDownload
                                  key={`${revision}:${item.courseId}:${item.id}:${tronClassUploadKey(file.downloadHref)}`}
                                  client={client}
                                  revision={revision}
                                  courseId={item.courseId}
                                  activityId={item.id}
                                  uploadKey={tronClassUploadKey(file.downloadHref)!}
                                  name={file.name}
                                  onConnectionChanged={onConnectionChanged}
                                />
                              ) : file.allowDownload && safeTronClassHref(file.downloadHref) ? (
                                <SourceLink href={file.downloadHref}>
                                  在 TronClass 下載 {file.name}
                                </SourceLink>
                              ) : (
                                <span>
                                  {file.name}
                                  {!file.allowDownload ? ' · 僅供線上閱覽' : ''}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      <SourceLink href={item.href}>開啟原始教材</SourceLink>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      {selectedCourse && tab === 'exams' && (
        <TronClassExams client={client} courseId={selectedCourse.id} revision={revision} coursePeriod={coursePeriod}
          courseRole={selectedCourse.courseRole} query={query} onConnectionChanged={onConnectionChanged} />
      )}
      {selectedCourse && tab === 'grades' && (
        <TronClassCourseGrades client={client} courseId={selectedCourse.id} revision={revision} coursePeriod={coursePeriod}
          courseRole={selectedCourse.courseRole} onConnectionChanged={onConnectionChanged} />
      )}
      {!coursePeriod && selected && (
        <TronClassAssignment
          key={`${revision}:${selected.courseId}:${selected.id}`}
          client={client}
          revision={revision}
          owner={owner}
          homework={selected}
          initialDraft={selectedDraft}
          onDraftChange={(draft) => onDraftChange(draft, selected.courseId, selected.id)}
          onClose={() => {
            const returnTarget = document.getElementById(`tronclass-homework-${selected.courseId}-${selected.id}`)
              ?? document.getElementById('tronclass-courses-heading');
            returnTarget?.focus();
            setSelected(null);
            setSelectedDraft(undefined);
          }}
          onBusy={(value) => {
            setSubmissionBusy(value);
            onSubmissionBusy(value);
          }}
          onConnectionChanged={onConnectionChanged}
          onSubmitted={() => {
            invalidateTronClassSnapshot(snapshotScope);
            // An overview request started before the confirmation can contain
            // the old "not submitted" state. Retire it before updating the list;
            // an explicit later sync may still return a newer school status.
            ++generation.current;
            setLoading(false);
            setSnapshot((value) =>
              value
                ? {
                    ...value,
                    homework: value.homework.map((item) =>
                      item.id === selected.id && item.courseId === selected.courseId
                        ? { ...item, submitted: true }
                        : item,
                    ),
                  }
                : value,
            );
          }}
        />
      )}
    </>
  );
}
