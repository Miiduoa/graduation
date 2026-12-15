'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { NuniError } from '@campus/shared/src/nuni';
import { merchantWorkspaceStateLabel, type NuniMerchantWorkspace } from '@campus/shared/src/nuniMerchant';
import {
  isMerchantWorkspaceOperational,
} from '@campus/shared/src/merchantJourney';
import { getMerchantOpeningPlan, type MerchantOpeningStageId } from '@campus/shared/src/merchantOpening';
import {
  createMerchantOperations,
  type NuniMerchantWorkspaceDetail,
  type NuniMerchantSettingsInput,
} from '@campus/shared/src/nuniMerchantOperations';
import { browserRequest } from '@/features/nuni/Session';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { SummaryList } from '@/components/ui/Summary';
import { StatusView } from '@/components/ui/StatusView';
import { WriteConfirmPanel } from '@/components/writeFlow/WriteFlow';
import { WRITE_FLOW_COPY, writeFlowFailedTitle } from '@campus/shared/src/writeFlow';
import {
  MERCHANT_AVAILABILITY_COPY,
  MERCHANT_BLOCKED_TITLE,
  merchantAvailabilityConfirmed,
  merchantPrerequisiteRows,
  type MerchantAvailabilityChange,
} from '@campus/shared/src/merchantAvailabilityFlow';
import styles from './MerchantWorkspace.module.css';
import { MerchantOrderDesk } from './MerchantOrderDesk';
import { MerchantMenuWorkspace } from './MerchantMenuWorkspace';
import { MerchantOpeningChecklist } from './MerchantOpeningChecklist';
import openingStyles from './MerchantOpeningChecklist.module.css';
import type { FoodDraftCache } from '@/features/food/foodState';
import {
  merchantWorkspaceHref,
  type MerchantWorkspaceSection,
  type MerchantWorkspaceQueue,
} from '@/lib/merchantWorkspaceNavigation';
import { isWebOnlineOrderingEnabled } from '@/lib/onlineOrdering';
import { PLATFORM_ORDERING_UNAVAILABLE_TEXT } from '@campus/shared/src/merchantMode';

import {
  createMerchantConfirmations,
  readFailureKind,
  workspaceKey,
  type DetailConfirmation,
  type DetailReadConfirmation,
  type MerchantConfirmations,
} from './merchantConfirmation';

type Detail = NuniMerchantWorkspaceDetail;
type SettingDraft = Omit<NuniMerchantSettingsInput, 'termsVersion' | 'expectedVersion'> & {
  agreed: boolean;
  baseVersion: number;
};
type MenuDraft = {
  name: string;
  description: string;
  price: string;
  stock: string;
  allergens: string;
};
type Action = 'settings' | 'menu' | 'activate' | 'availability';
type OperationDraft = {
  settings: SettingDraft | null;
  menu: MenuDraft[];
  menuReceipt: number | null;
  menuBlocked: boolean;
  uncertain: Action | null;
};
export type MerchantOperationDrafts = Map<string, OperationDraft>;
const newItem = (): MenuDraft => ({
  name: '',
  description: '',
  price: '',
  stock: '',
  allergens: '',
});
const modes = [
  ['pickup', '自取'],
  ['dine-in', '內用'],
  ['delivery', '外送'],
] as const;
const requirements: Record<string, string> = {
  settings: '確認營運設定與條款',
  menu: '建立有庫存的首次菜單',
  'online-payment': '確認線上付款資格或改用櫃檯付款',
};
const settingsOf = (detail: Detail): SettingDraft => ({
  serviceModes: detail.serviceModes,
  paymentMode: detail.paymentMode,
  agreed: detail.managerConfirmed && detail.termsVersion === 'merchant-terms-v1',
  baseVersion: detail.readinessVersion,
});
const settingsLine = (value: Pick<SettingDraft, 'serviceModes' | 'paymentMode'>) =>
  `${
    value.serviceModes
      .map((mode) => modes.find(([key]) => key === mode)?.[1] ?? mode)
      .join('、') || '未選擇服務'
  } · ${value.paymentMode === 'counter-only' ? '現場櫃檯付款' : '線上及櫃檯付款'}`;
const isUnknown = (failure: unknown) =>
  !(failure instanceof NuniError) ||
  failure.status === 0 ||
  failure.status === 408 ||
  failure.status >= 500;

const detailReadError = '無法確認門市目前的資料。草稿已保留，請重新讀取。';

const initialAccess = {
  entryVerified: false,
  orderEntryRevision: 0,
  loading: true,
  readUnavailable: false,
  entryConfirmation: null as DetailReadConfirmation | null,
};

type AccessAction =
  | { type: 'entry-reset'; orderEntryRevision?: number }
  | { type: 'read-started' | 'read-finished' | 'locked' }
  | { type: 'verified'; read: DetailReadConfirmation }
  | { type: 'read-failed'; hideDetail: boolean };

type DetailReadMode = 'regular' | 'after-write' | 'after-confirmed-write';

function accessReducer(state: typeof initialAccess, action: AccessAction): typeof initialAccess {
  switch (action.type) {
    case 'entry-reset':
      return {
        ...state,
        entryVerified: false,
        readUnavailable: false,
        entryConfirmation: null,
        orderEntryRevision: action.orderEntryRevision ?? state.orderEntryRevision,
      };
    case 'read-started':
      return { ...state, readUnavailable: false, loading: true, entryConfirmation: null };
    case 'read-finished':
      return { ...state, loading: false };
    case 'verified':
      return { ...state, entryVerified: true, entryConfirmation: action.read, readUnavailable: false };
    case 'locked':
      return { ...state, entryConfirmation: null };
    case 'read-failed':
      return {
        ...state,
        entryVerified: !action.hideDetail && state.entryVerified,
        entryConfirmation: null,
        readUnavailable: true,
      };
  }
}

export function MerchantOperations({
  context,
  tenantId,
  locationId,
  suspended,
  visible = true,
  drafts,
  foodDrafts,
  navigation,
  onBack,
  onExpired,
  captureSession,
  confirmedDetail,
  confirmations,
  confirmedListRow,
  receiptFloorFor,
  accessRevocation = 0,
  onChanged,
  onRevoked,
  onMenuConfirmed,
}: {
  context: string;
  tenantId: string;
  locationId: string;
  suspended: boolean;
  visible?: boolean;
  drafts: MerchantOperationDrafts;
  foodDrafts?: FoodDraftCache;
  navigation?: {
    section: MerchantWorkspaceSection;
    queue: MerchantWorkspaceQueue;
    backHref: string;
    onNavigate: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  };
  onBack?(): void;
  onExpired(): void;
  captureSession?(): () => boolean;
  confirmedDetail?: Detail | null;
  confirmations?: MerchantConfirmations;
  confirmedListRow?: NuniMerchantWorkspace;
  receiptFloorFor?(readinessVersion?: number): number;
  accessRevocation?: number;
  onChanged(detail: Detail, verifiedAccess: boolean, revision: number): DetailConfirmation | null | void;
  onMenuConfirmed?(detail: Detail, revision: number, createdItems: number): boolean;
  onRevoked?(showInList?: boolean): void;
}) {
  const draftKey = workspaceKey({ tenantId, locationId });
  const saved = drafts.get(draftKey);
  const operations = useMemo(
    () =>
      createMerchantOperations(
        (path, input, method) => browserRequest(path, context, input, method),
        { allowOmittedReadRequirements: true },
      ),
    [context],
  );
  const [loadedDetail, setDetail] = useState<Detail | null>(null);
  const [{ entryVerified, loading, readUnavailable, entryConfirmation, orderEntryRevision }, updateAccess] =
    useReducer(accessReducer, initialAccess);
  const detail = entryVerified ? (confirmedDetail === undefined ? loadedDetail : confirmedDetail) : null;
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{
    value: string;
    revision: number;
    readinessVersion?: number;
    statusChange?: true;
  } | null>(null);
  const [uncertain, setUncertain] = useState<Action | null>(saved?.uncertain ?? null);
  const [settings, setSettings] = useState<SettingDraft | null>(saved?.settings ?? null);
  const [menu, setMenu] = useState<MenuDraft[]>(saved?.menu ?? [newItem()]);
  const [menuConfirmed, setMenuConfirmed] = useState(false);
  // R119: field problems are shown only after a send attempt.
  const [menuTouched, setMenuTouched] = useState(false);
  // R118: the server refused the first menu; the draft stays.
  const [menuFailed, setMenuFailed] = useState(false);
  const [localConfirmations] = useState(() => createMerchantConfirmations(drafts));
  const observations = confirmations ?? localConfirmations;
  const menuReceiptSnapshot = useCallback(
    () => observations.menuReceiptFor(draftKey),
    [draftKey, observations],
  );
  const menuReceipt = useSyncExternalStore(
    observations.subscribeMenuReceiptChanges,
    menuReceiptSnapshot,
    () => null,
  );
  const nextRevision = observations.beginRequest;
  const statusReceiptVersion = notice?.statusChange ? notice.readinessVersion : undefined;
  const noticeFloor = receiptFloorFor
    ? receiptFloorFor(statusReceiptVersion)
    : localConfirmations.workspaceReceiptFloor(draftKey, statusReceiptVersion);
  const visibleNotice =
    detail &&
    notice &&
    notice.revision > noticeFloor &&
    (notice.readinessVersion === undefined || notice.readinessVersion === detail.readinessVersion)
      ? notice.value
      : null;
  const [menuBlocked, setMenuBlocked] = useState(saved?.menuBlocked ?? false);
  const [activationConfirmed, setActivationConfirmed] = useState(false);
  const [selectedOpeningStage, setSelectedOpeningStage] = useState<MerchantOpeningStageId | null>(null);
  const openingSettingsHeading = useRef<HTMLHeadingElement>(null);
  const openingMenuHeading = useRef<HTMLHeadingElement>(null);
  const openingReviewHeading = useRef<HTMLHeadingElement>(null);
  const focusOpeningStage = useRef(false);
  // 暫停接單先核對（R127/R128）；開放／暫停／恢復送出後記下動作，失敗時顯示「…未完成」。
  const [pauseReview, setPauseReview] = useState(false);
  const [availabilityFlow, setAvailabilityFlow] = useState<MerchantAvailabilityChange | null>(null);
  const [showOrders, setShowOrders] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const ordersOpen = navigation ? navigation.section === 'orders' : showOrders;
  const menuOpen = navigation ? navigation.section === 'menu' : showMenu;
  const overviewOpen = !ordersOpen && !menuOpen;
  const [menuVisited, setMenuVisited] = useState(false);
  if (menuOpen && !menuVisited) setMenuVisited(true);
  const [ordersVisited, setOrdersVisited] = useState(false);
  if (ordersOpen && !ordersVisited) setOrdersVisited(true);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const hasDetail = !!detail;
  useEffect(() => {
    if (hasDetail && document.activeElement === document.body) workspaceHeading.current?.focus();
  }, [hasDetail, navigation?.section]);
  const [localFoodDrafts] = useState<FoodDraftCache>(() => new Map());
  const active = useRef(false);
  const lock = useRef(false);
  const run = useRef(0);
  const accessRevision = useRef(0);
  const accessSnapshot = useCallback(() => {
    const confirmed = observations.detailReadConfirmation(draftKey);
    if (entryConfirmation && confirmed && confirmed.version === detail?.readinessVersion) {
      return 'confirmed';
    }
    return observations.canRecoverFromOrderRead(draftKey) ? 'orders-unavailable' : 'unconfirmed';
  }, [detail?.readinessVersion, draftKey, entryConfirmation, observations]);
  const access = useSyncExternalStore(
    observations.subscribeReadChanges,
    accessSnapshot,
    () => 'unconfirmed',
  );
  const entryReadRevision = useRef(0);
  const pendingAccessRead = useRef(0);
  const observedRevocation = useRef(accessRevocation);
  useLayoutEffect(() => {
    observedRevocation.current = accessRevocation;
  }, [accessRevocation]);
  const sessionRun = useRef(0);
  const opened = useRef(false);
  const visibleRef = useRef(visible);
  const entryRun = useRef(0);
  const needsOrderData = useCallback(
    () => observations.needsOrderData(draftKey, orderEntryRevision),
    [draftKey, observations, orderEntryRevision],
  );
  const orderDataPending = useSyncExternalStore(observations.subscribeReadChanges, needsOrderData, () => false);
  const hasPendingOrderRead = useCallback(
    () => observations.hasPendingOrderRead(draftKey),
    [draftKey, observations],
  );
  const orderReadPending = useSyncExternalStore(observations.subscribeReadChanges, hasPendingOrderRead, () => false);
  const readAfterWrite = useRef(false);
  const deferredWrite = useRef<{ revision: number; entry: number } | null>(null);
  const mutationRun = useRef(0);
  const changed = useRef(onChanged);
  const expire = useRef(onExpired);
  useLayoutEffect(() => {
    changed.current = onChanged;
    expire.current = onExpired;
  }, [onChanged, onExpired]);
  const invalidate = useCallback(() => {
    ++sessionRun.current;
    ++run.current;
    ++mutationRun.current;
    deferredWrite.current = null;
    pendingAccessRead.current = 0;
    entryReadRevision.current = 0;
  }, []);
  useLayoutEffect(() => {
    drafts.set(draftKey, {
      settings,
      menu,
      menuReceipt: drafts.get(draftKey)?.menuReceipt ?? null,
      menuBlocked,
      uncertain: busy ?? uncertain,
    });
  }, [drafts, draftKey, settings, menu, menuBlocked, busy, uncertain]);
  useLayoutEffect(() => {
    active.current = !suspended;
    return () => {
      active.current = false;
      invalidate();
    };
  }, [context, suspended, invalidate]);

  const captureReadSession = useCallback(() => {
    const session = sessionRun.current;
    const isSameSession = captureSession?.();
    return () => active.current && session === sessionRun.current && (isSameSession?.() ?? true);
  }, [captureSession]);

  const confirmDetail = useCallback(
    (next: Detail, verifiedAccess: boolean, revision: number) =>
      changed.current(next, verifiedAccess, revision) ??
      (confirmations ? null : localConfirmations.confirmDetail(next, revision, verifiedAccess)),
    [confirmations, localConfirmations],
  );

  const showDetail = useCallback(
    (merged: Detail) => {
      if (!confirmations) setDetail(merged);
      setMenuConfirmed(false);
      setActivationConfirmed(false);
    },
    [confirmations, setDetail, setMenuConfirmed, setActivationConfirmed],
  );

  const accept = (next: Detail, revision: number) => {
    const confirmation = confirmDetail(next, false, revision);
    // Receipts update the detail and notices. Only a GET can establish entry freshness.
    if (!confirmation?.won) return null;
    showDetail(confirmation.detail);
    return confirmation.detail;
  };

  const showRevocation = useCallback(
    (revoked: number, updateView: boolean, showInList = false) => {
      onRevoked?.(showInList);
      if (!confirmations) {
        setDetail(null);
        setNotice((current) => current && current.revision > revoked ? current : null);
      }
      if (updateView) {
        accessRevision.current = Math.max(accessRevision.current, revoked);
        updateAccess({ type: 'locked' });
        setError('目前無法取得這間門市的管理權限。請重新讀取，或返回我的門市。');
      }
    },
    [confirmations, onRevoked, setDetail, setNotice, setError, updateAccess],
  );

  const clearExpiredSession = useCallback(
    () => {
      localConfirmations.clearSession();
      setNotice(null);
      setDetail(null);
      updateAccess({ type: 'locked' });
      expire.current();
    },
    [localConfirmations, setNotice, setDetail, updateAccess],
  );

  const confirmEntry = useCallback(
    (detail: Detail, read: DetailReadConfirmation, reveal: boolean) => {
      const { revision } = read;
      if (
        revision < accessRevision.current ||
        !observations.canUseAccess(draftKey, read)
      ) return;
      accessRevision.current = revision;
      showDetail(detail);
      if (reveal) {
        entryReadRevision.current = revision;
        updateAccess({ type: 'verified', read });
        setError((current) => current === detailReadError ? '' : current);
      }
    },
    [draftKey, observations, showDetail, setError, updateAccess],
  );

  const rejectWorkspaceRead = useCallback(
    (
      isSameSession: () => boolean,
      failure: unknown,
      revision: number,
      updateView: boolean,
      source: 'detail' | 'orders' = 'detail',
    ) => {
      const result = observations.rejectRead(
        isSameSession, failure, revision, clearExpiredSession, { key: draftKey, source },
      );
      if ('revoked' in result && result.revoked !== undefined) {
        showRevocation(result.revoked, updateView);
        return true;
      }
      return result.kind === 'expired' || result.kind === 'retired';
    },
    [clearExpiredSession, draftKey, observations, showRevocation],
  );

  const checkAccess = useCallback(
    async (current: () => boolean, verifiesEntry = false) => {
      const isSameSession = captureReadSession();
      const revision = nextRevision();
      if (verifiesEntry) {
        accessRevision.current = Math.max(accessRevision.current, observedRevocation.current);
      }
      await operations.get(tenantId, locationId).then((next) => {
        if (!isSameSession()) return;
        const merged = confirmDetail(next, true, revision)?.detail ?? null;
        if (merged && verifiesEntry && current()) {
          // Keep the confirmed revision for a stale refresh fallback, while
          // the write or its pending refresh still controls entry access.
          confirmEntry(
            merged,
            { revision, version: next.readinessVersion },
            !readAfterWrite.current && !pendingAccessRead.current,
          );
        }
      }).catch((failure: unknown) => {
        rejectWorkspaceRead(isSameSession, failure, revision, current() && revision >= accessRevision.current);
      });
    },
    [captureReadSession, confirmDetail, confirmEntry, nextRevision, locationId, operations, rejectWorkspaceRead, tenantId],
  );

  const rememberWrite = useCallback((revision: number) => {
    if (revision > (deferredWrite.current?.revision ?? 0)) {
      observations.recordWrite(draftKey, revision);
      deferredWrite.current = { revision, entry: entryRun.current };
    }
    return deferredWrite.current;
  }, [draftKey, observations]);

  const read = useCallback(
    async (reconcile = true, mode: DetailReadMode = 'regular', writeRevision = 0) => {
      // A confirmed receipt may remain visible with the previously verified detail
      // during an outage. Only a successful read can restore the controls.
      // Hidden refreshes can confirm shared detail for the next visible entry
      // without consuming that entry's post-write reconciliation.
      const visible = visibleRef.current;
      const entry = entryRun.current;
      const reconciliation = rememberWrite(writeRevision);
      // The receipt's entry can refresh immediately, but only a later visible
      // entry can consume the deferred reconciliation.
      const deferred = visible && reconciliation !== null && entry > reconciliation.entry;
      const readMode = mode === 'regular' && deferred ? 'after-write' : mode;
      const hideDetail = readMode === 'after-write';
      readAfterWrite.current = false;
      const isSameSession = captureReadSession();
      const version = ++run.current;
      const current = () => isSameSession() && version === run.current;
      const revision = nextRevision();
      // A pending read may reconcile an intervening denial. Only an accepted
      // response can advance access past the revocation already being handled.
      pendingAccessRead.current = revision;
      accessRevision.current = Math.max(accessRevision.current, observedRevocation.current);
      updateAccess({ type: 'read-started' });
      await operations.get(tenantId, locationId).then((next) => {
        if (!isSameSession()) return;
        const merged = confirmDetail(next, true, revision)?.detail ?? null;
        if (!current()) return;
        const confirmation = { revision, version: next.readinessVersion };
        if (!merged || !observations.canUseAccess(draftKey, confirmation)) {
          // The deferred marker controls presentation. The shared confirmation
          // remains usable across entries until a newer write, version, or failure supersedes it.
          const retainedRevision = mode !== 'regular' && !deferred ? entryReadRevision.current : 0;
          const sharedRead = visible
            ? observations.reusableDetailRead(draftKey, retainedRevision)
            : undefined;
          const detail = sharedRead && observations.detailFor(draftKey);
          if (sharedRead && detail && sharedRead.revision >= accessRevision.current) {
            confirmEntry(detail, sharedRead, true);
            return;
          }
          updateAccess({ type: 'read-failed', hideDetail });
          setError(detailReadError);
          return;
        }
        confirmEntry(merged, confirmation, !readAfterWrite.current);
        // A count of zero cannot prove a non-idempotent menu request failed:
        // an existing menu may have no remaining sellable stock.
        if (reconcile) {
          setUncertain((current) =>
            current === 'menu' && merged.publishedMenuItems === 0 ? current : null,
          );
        }
        if (reconcile || !drafts.get(draftKey)?.uncertain) setError('');
      }).catch((failure: unknown) => {
        // Navigation retires view updates while the request still belongs to this session.
        if (rejectWorkspaceRead(isSameSession, failure, revision, current())) return;
        if (current()) {
          updateAccess({ type: 'read-failed', hideDetail });
          setError(detailReadError);
        }
      }).finally(() => {
        if (pendingAccessRead.current === revision) pendingAccessRead.current = 0;
        if (current()) {
          if (
            deferred && visibleRef.current &&
            entry === entryRun.current &&
            deferredWrite.current === reconciliation
          ) {
            deferredWrite.current = null;
          }
          updateAccess({ type: 'read-finished' });
        }
      });
    },
    [
      captureReadSession, operations, tenantId, locationId, confirmDetail, confirmEntry, drafts, draftKey,
      rejectWorkspaceRead, nextRevision, observations,
      rememberWrite, setError, setUncertain, updateAccess,
    ],
  );
  useLayoutEffect(() => {
    if (!suspended) {
      setUncertain(drafts.get(draftKey)?.uncertain ?? null);
      setBusy(null);
      lock.current = false;
      opened.current = false;
    }
  }, [suspended, drafts, draftKey]);
  const verifyEntry = useCallback((orderEntryRevision?: number) => {
    entryReadRevision.current = 0;
    updateAccess({ type: 'entry-reset', orderEntryRevision });
    let checkingAccess = true;
    if (lock.current) {
      // Verify access now, and refresh controls again after the write settles.
      readAfterWrite.current = true;
      void checkAccess(() => checkingAccess && active.current, true);
    } else {
      // Returning through history does not acknowledge an unknown write.
      void read(!opened.current);
      opened.current = true;
    }
    return () => {
      checkingAccess = false;
    };
  }, [checkAccess, read, updateAccess]);

  useLayoutEffect(() => {
    visibleRef.current = visible;
    if (!visible || suspended) {
      updateAccess({ type: 'entry-reset' });
      return;
    }
    ++entryRun.current;
    const retire = verifyEntry(nextRevision());
    return () => {
      retire();
      readAfterWrite.current = false;
      if (!lock.current) ++run.current;
    };
  }, [nextRevision, suspended, visible, verifyEntry]);

  // A retired read or the list can revoke data after the visible entry started verifying.
  // The entry's own denial already displays an error and allows a manual retry.
  useLayoutEffect(() => {
    if (
      visible && !suspended &&
      accessRevocation > Math.max(accessRevision.current, pendingAccessRead.current)
    ) {
      return verifyEntry();
    }
  }, [accessRevocation, loading, readUnavailable, suspended, visible, verifyEntry]);

  const orderReadFlight = useCallback(() => observations.orderReadScope(draftKey), [draftKey, observations]);
  const beginOrderRead = useCallback(() => {
    const isSameSession = captureSession?.() ?? captureReadSession();
    if (!isSameSession()) return null;
    const read = observations.beginOrderRead(draftKey, orderEntryRevision);
    return {
      settle: read.settle,
      confirm() {
        if (isSameSession()) read.confirm();
      },
      reject(failure: unknown) {
        rejectWorkspaceRead(isSameSession, failure, read.revision, active.current && visibleRef.current, 'orders');
      },
    };
  }, [captureReadSession, captureSession, draftKey, observations, orderEntryRevision, rejectWorkspaceRead]);

  function hasCurrentAccess() {
    return captureReadSession()() && visibleRef.current &&
      accessSnapshot() === 'confirmed' && !needsOrderData() && !hasPendingOrderRead();
  }

  async function mutate(
    action: Action,
    task: (current: () => boolean, revision: number) => Promise<void>,
  ) {
    // A background GET can fail before React commits the updated controls.
    if (
      !active.current || lock.current || loading || uncertain || !detail ||
      !hasCurrentAccess() ||
      ((action === 'menu' || (action === 'settings' && !detail.activated)) && !openingPlan?.preparing)
    ) return;
    const isSameSession = captureReadSession();
    if (!isSameSession()) return;
    lock.current = true;
    const mutation = ++mutationRun.current;
    const version = ++run.current;
    const current = () => isSameSession() && version === run.current;
    // Record the intent before issuing the request. Returning to the list or
    // renewing this account's session must not turn an unknown write into a retry.
    drafts.set(draftKey, {
      settings,
      menu,
      menuReceipt: drafts.get(draftKey)?.menuReceipt ?? null,
      menuBlocked: action === 'menu' || menuBlocked,
      uncertain: action,
    });
    if (action === 'menu') {
      setMenuBlocked(true);
      setMenuFailed(false);
    }
    setBusy(action);
    setError('');
    setNotice(null);
    setAvailabilityFlow(null);
    const revision = nextRevision();
    await task(current, revision).then(async () => {
      if (current()) {
        rememberWrite(revision);
        if (!visibleRef.current) await checkAccess(current);
        // A version-changing receipt invalidates the previous entry confirmation.
        else if (!readAfterWrite.current &&
          observations.detailFor(draftKey)?.readinessVersion !== entryConfirmation?.version &&
          !observations.detailReadConfirmation(draftKey)) {
          await read(false, 'after-confirmed-write', revision);
        }
      }
    }).catch(async (failure: unknown) => {
      if (!isSameSession()) return;
      if (readFailureKind(failure) === 'expired') {
        clearExpiredSession();
        return;
      }
      if (!current()) return;
      if (readFailureKind(failure) === 'denied') {
        const revoked = observations.revokePendingAction(draftKey, revision);
        if (revoked !== undefined) showRevocation(revoked, true, !visibleRef.current);
      } else if (failure instanceof NuniError && failure.status === 409) {
        if (action === 'menu') setMenuBlocked(true);
        // A conflict always requires post-write reconciliation, even on the same entry.
        await read(true, 'after-write', revision);
        if (isSameSession())
          setError((current) =>
            current || '門市資料已變更。請確認重新讀取的狀態，再決定下一步；草稿仍保留。',
          );
      } else if (isUnknown(failure)) {
        setUncertain(action);
        if (action === 'menu') setMenuBlocked(true);
        setError('尚未確認這次操作的結果。請先重新讀取門市狀態，不要重複送出。');
        await checkAccess(current);
      } else {
        if (action === 'menu') {
          setMenuBlocked(false);
          setMenuFailed(true);
        }
        setError('這次操作未被接受。請確認資料與門市的營運條件後再試。');
      }
    }).finally(() => {
      if (mutation === mutationRun.current) {
        lock.current = false;
        if (isSameSession()) {
          setBusy(null);
          if (readAfterWrite.current) void read(false, 'after-write', revision);
        }
      }
    });
  }

  function toggleAvailability(detail: Detail) {
    changeAvailability(detail.locationStatus === 'closed' ? 'resume' : 'pause');
  }

  function changeAvailability(change: 'pause' | 'resume') {
    void mutate('availability', async (current, revision) => {
      setAvailabilityFlow(change);
      const next = await operations.setAvailability(tenantId, locationId, change === 'resume');
      if (!current()) return;
      setAvailabilityFlow(null);
      const confirmed = accept(next, revision);
      if (confirmed)
        setNotice({
          value: availabilityNotice(change, confirmed),
          revision,
          readinessVersion: confirmed.readinessVersion,
          statusChange: true,
        });
    });
  }

  const activationRequirements = detail?.missingRequirements ??
    (detail && confirmedListRow?.readinessVersion === detail.readinessVersion
      ? confirmedListRow.missingRequirements
      : undefined);
  const openingPlan = detail ? getMerchantOpeningPlan(detail, {
    missingRequirements: activationRequirements,
    unsavedSettings: !!settings,
  }) : null;
  const openingRequirements = [...new Set([
    ...(activationRequirements ?? []),
    ...(openingPlan?.stages.filter((stage) => stage.id !== 'review' && !stage.complete).map((stage) => stage.id) ?? []),
  ])];
  const openingStage = selectedOpeningStage ?? openingPlan?.nextStage ?? 'review';
  function selectOpeningStage(stage: MerchantOpeningStageId) {
    if (stage === openingStage) {
      ({ settings: openingSettingsHeading, menu: openingMenuHeading, review: openingReviewHeading })[stage].current?.focus();
      return;
    }
    focusOpeningStage.current = true;
    setSelectedOpeningStage(stage);
  }
  function continueOpening() {
    // A step changes only after a confirmed write updates the saved workspace.
    focusOpeningStage.current = true;
    setSelectedOpeningStage(null);
  }
  useLayoutEffect(() => {
    if (!focusOpeningStage.current || !visible || suspended || !overviewOpen || busy || loading) return;
    const heading = {
      settings: openingSettingsHeading,
      menu: openingMenuHeading,
      review: openingReviewHeading,
    }[openingStage].current;
    if (!heading) return;
    focusOpeningStage.current = false;
    heading.focus();
  }, [openingStage, visible, suspended, overviewOpen, busy, loading]);

  if (!visible) return null;
  if (suspended) return <p role="status">正在重新確認帳號，門市資料暫時隱藏。</p>;
  const summary = detail ?? (!loading && (entryVerified || readUnavailable) ? confirmedListRow : null);
  const missingRequirements = summary?.missingRequirements
    ?.map((item) => requirements[item] ?? '請向場域管理者確認')
    .join('、');
  const draft = settings ?? (detail ? settingsOf(detail) : null);
  const settingsChanged =
    !!settings && !!detail && settings.baseVersion !== detail.readinessVersion;
  const blocked = !!busy || loading || !!uncertain || !detail;
  const locked = blocked || access !== 'confirmed';
  const displayedError = error || (!loading && entryVerified && access !== 'confirmed' ? detailReadError : '');
  const menuExists = menuReceipt !== null || !!detail?.publishedMenuItems;
  const menuProblems = menu.map((item) => ({
    name: item.name.trim() ? undefined : '請填寫品項名稱',
    price: /^\d+$/.test(item.price.trim()) && Number(item.price) >= 1 && Number(item.price) <= 10000000
      ? undefined : '請填 1–10,000,000 的整數元',
    stock:
      /^\d+$/.test(item.stock.trim()) && Number(item.stock) >= 1 && Number(item.stock) <= 100000
        ? undefined
        : '首次建立庫存須為 1–100,000',
  }));
  const menuHasProblems = menuProblems.some((item) => item.name || item.price || item.stock);
  const operational = !!detail && isMerchantWorkspaceOperational(detail);
  const canReadOrders = !blocked &&
    (access === 'confirmed' || (access === 'orders-unavailable' && !!entryConfirmation));
  const ordersSuspended = !ordersOpen || !operational || !canReadOrders;
  const readOrdersInOverview = !ordersOpen && orderDataPending && !blocked && access === 'confirmed';
  const writesLocked = locked || orderDataPending || orderReadPending;
  const preparationLocked = writesLocked || !openingPlan?.preparing;
  // A same-version list can report an activation blocker while a legacy detail
  // still needs its own stock count to determine whether to show the menu form.
  const canActivate =
    detail &&
    !detail.activated &&
    detail.managerConfirmed &&
    detail.publishedMenuItems > 0 &&
    (activationRequirements?.length ?? 0) === 0 &&
    detail.merchantStatus === 'suspended' &&
    detail.locationStatus === 'suspended' &&
    !detail.publicAccess &&
    openingPlan?.readyToActivate;
  const orderingEnabled = isWebOnlineOrderingEnabled();
  const canDowngrade =
    detail?.activated &&
    !detail.onlinePaymentAvailable &&
    detail.paymentMode === 'online-and-counter' &&
    detail.termsVersion === 'merchant-terms-v1';
  const sectionHref = (section: MerchantWorkspaceSection) =>
    merchantWorkspaceHref({
      tenantId,
      locationId,
      section,
      queue: navigation?.queue,
    });

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        {navigation ? (
          <Link
            className="btn"
            href={navigation.backHref}
            aria-disabled={!!busy || undefined}
            onClick={(event) => {
              if (busy) event.preventDefault();
              else navigation.onNavigate(event);
            }}
          >
            返回我的門市
          </Link>
        ) : (
          <Button onClick={onBack} disabled={!!busy}>
            返回我的門市
          </Button>
        )}
        <Button disabled={!!busy || loading} onClick={() => void read()}>
          重新讀取門市狀態
        </Button>
      </div>
      {(loading || (!entryVerified && busy)) && <p role="status">正在確認門市資料…</p>}
      {readOrdersInOverview && (
        <p role="status">正在核對訂單與班別，完成後即可操作門市。</p>
      )}
      {displayedError && <p role="alert">{displayedError}</p>}
      {!detail && summary && (
        <div role="status">
          <p>{merchantWorkspaceStateLabel(summary)}</p>
          {missingRequirements && <p>待完成：{missingRequirements}</p>}
        </div>
      )}
      {menuReceipt !== null && (
        <section role="status" className={styles.panel} aria-labelledby="merchant-menu-receipt">
          <h3 id="merchant-menu-receipt">首次菜單已建立</h3>
          <p>已建立 {menuReceipt} 項首次菜單。啟用前請再確認門市資料。</p>
          <SummaryList
            items={[
              { label: '建立後', value: '首次菜單已儲存' },
              { label: '處理狀態', value: '首次菜單已建立' },
            ]}
          />
        </section>
      )}
      {visibleNotice && <p role="status">{visibleNotice}</p>}
      {availabilityFlow && error && !busy && (
        // 錯誤原因已由上方的 alert 朗讀；這裡只補上「…未完成」與下一步，不再重複 alert。
        <section className={styles.panel} aria-labelledby="merchant-availability-failed">
          <h3 id="merchant-availability-failed">
            {writeFlowFailedTitle(availabilityFlow === 'activate' && !orderingEnabled
              ? '公開門市' : MERCHANT_AVAILABILITY_COPY[availabilityFlow].action)}
          </h3>
          <SummaryList
            items={[
              { label: WRITE_FLOW_COPY.statusLabel, value: WRITE_FLOW_COPY.failedStatus, tone: 'danger' },
            ]}
          />
          <div className={styles.toolbar}>
            <Button onClick={() => setAvailabilityFlow(null)}>{WRITE_FLOW_COPY.backToEdit}</Button>
            <Button
              variant="primary"
              disabled={loading}
              onClick={() => {
                setAvailabilityFlow(null);
                void read();
              }}
            >
              {WRITE_FLOW_COPY.checkStatus}
            </Button>
          </div>
        </section>
      )}
      {detail && draft && (
        <>
          <section className={`${styles.intro} ${menuOpen ? styles.menuIntro : ''}`} aria-label="門市現況">
            <h2 ref={workspaceHeading} tabIndex={-1}>
              {detail.merchantName}／{detail.locationName}
            </h2>
            <p>
              {detail.tenantName} · {detail.campusName}
            </p>
            <p>{merchantWorkspaceStateLabel(detail)}</p>
            {missingRequirements && <p>待完成：{missingRequirements}</p>}
          </section>

          {navigation && (
            <nav className={styles.workspaceNav} aria-label="門市工作">
              <Link
                href={sectionHref('overview')}
                aria-current={overviewOpen ? 'page' : undefined}
                onClick={navigation.onNavigate}
              >
                門市概況
              </Link>
              {locked ? (
                <span aria-disabled="true" aria-current={ordersOpen ? 'page' : undefined}>
                  訂單與收銀
                </span>
              ) : (
                <Link
                  href={sectionHref('orders')}
                  aria-current={ordersOpen ? 'page' : undefined}
                  onClick={navigation.onNavigate}
                >
                  訂單與收銀
                </Link>
              )}
              {locked || !operational ? (
                <span aria-disabled="true" aria-current={menuOpen ? 'page' : undefined}>菜單與庫存</span>
              ) : (
                <Link href={sectionHref('menu')} aria-current={menuOpen ? 'page' : undefined} onClick={navigation.onNavigate}>菜單與庫存</Link>
              )}
            </nav>
          )}

          {overviewOpen && !detail.activated && openingPlan && (
            <>
              <MerchantOpeningChecklist
                plan={openingPlan}
                selected={openingStage}
                disabled={!!busy || loading}
                onSelect={selectOpeningStage}
              />
              {!openingPlan.preparing && (
                <p role="alert">門市狀態需要確認，請重新讀取門市狀態；仍無法繼續時，請聯絡場域管理者。</p>
              )}
            </>
          )}

          {operational && overviewOpen && (
            <section className={styles.panel} aria-labelledby="merchant-daily-work-title">
              <h3 id="merchant-daily-work-title">門市工作台</h3>
              <p>開班、確認收款、準備餐點與核對取餐憑證。暫停新訂單時，仍可處理已收到的訂單。</p>
              {navigation && !locked ? (
                <Link
                  className="btn primary"
                  href={sectionHref('orders')}
                  onClick={navigation.onNavigate}
                >
                  處理訂單與收銀
                </Link>
              ) : (
                <Button
                  variant="primary"
                  disabled={locked}
                  aria-expanded={showOrders}
                  aria-controls="merchant-order-workspace"
                  onClick={() => { setShowMenu(false); setShowOrders((value) => !value); }}
                >
                  {showOrders ? '收起訂單工作台' : '處理訂單與收銀'}
                </Button>
              )}
              {navigation && !locked ? (
                <Link className="btn" href={sectionHref('menu')} onClick={navigation.onNavigate}>菜單與庫存</Link>
              ) : !navigation && (
                <Button disabled={locked} onClick={() => { setShowOrders(false); setShowMenu(true); }}>菜單與庫存</Button>
              )}
            </section>
          )}

          {menuOpen && (!operational || locked) && (
            <p role="status">{operational ? '正在確認門市，確認後即可管理菜單。' : '請先啟用門市並確認營運權限。'}</p>
          )}
          {!navigation && menuOpen && <Button onClick={() => setShowMenu(false)}>返回門市概況</Button>}

          {navigation &&
            ordersOpen &&
            (operational ? (
              locked && (
                <p role="status">
                  {loading || busy
                    ? '正在重新確認門市，確認後會接回訂單工作台。'
                    : '請重新讀取門市狀態，再開啟訂單工作台。'}
                </p>
              )
            ) : (
              <section className={styles.panel} aria-labelledby="merchant-orders-unavailable-title">
                <h3 id="merchant-orders-unavailable-title">這間門市尚未開放訂單工作台</h3>
                <p>
                  {detail.activated
                    ? '目前的門市狀態需要由場域管理者確認，請聯絡管理者恢復營運權限。'
                    : '請先確認門市狀態與營運條件。完成設定並啟用後，就能在這裡接單與收銀。'}
                </p>
                <Link
                  className="btn primary"
                  href={sectionHref('overview')}
                  onClick={navigation.onNavigate}
                >
                  查看門市概況
                </Link>
              </section>
            ))}

          {overviewOpen && !detail.activated && (
            <section className={styles.panel} aria-labelledby="merchant-settings-title" hidden={openingStage !== 'settings'}>
              <h3 id="merchant-settings-title" ref={openingSettingsHeading} tabIndex={-1}>1. 確認營運方式</h3>
              <form
                className={styles.form}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (preparationLocked || !draft.agreed || !draft.serviceModes.length || settingsChanged) return;
                  void mutate('settings', async (current, revision) => {
                    const next = await operations.updateSettings(tenantId, locationId, {
                      serviceModes: draft.serviceModes,
                      paymentMode: draft.paymentMode,
                      termsVersion: 'merchant-terms-v1',
                      expectedVersion: draft.baseVersion,
                    });
                    if (!current() || !accept(next, revision)) return;
                    setSettings(null);
                    continueOpening();
                    setNotice({
                      value: '營運設定已儲存。',
                      revision,
                      readinessVersion: next.readinessVersion,
                    });
                  });
                }}
              >
                {settingsChanged && (
                  <div role="alert">
                    <p>營運設定已有新版。你的草稿尚未儲存，請先選擇使用哪一份。</p>
                    <dl className={styles.summary}>
                      <div>
                        <dt>目前設定</dt>
                        <dd>{settingsLine(detail!)}</dd>
                      </div>
                      <div>
                        <dt>你的草稿</dt>
                        <dd>{settingsLine(draft)}</dd>
                      </div>
                    </dl>
                    <div className={styles.checks}>
                      <Button type="button" disabled={writesLocked} onClick={() => setSettings(null)}>
                        改用目前設定
                      </Button>
                      <Button
                        type="button"
                        disabled={writesLocked}
                        onClick={() =>
                          setSettings({ ...draft, baseVersion: detail.readinessVersion })
                        }
                      >
                        保留草稿，儲存時取代
                      </Button>
                    </div>
                  </div>
                )}
                <fieldset disabled={preparationLocked}>
                  <legend>提供哪些服務</legend>
                  <div className={styles.checks}>
                    {modes.map(([mode, label]) => (
                      <label key={mode}>
                        <input
                          type="checkbox"
                          checked={draft.serviceModes.includes(mode)}
                          onChange={(event) =>
                            setSettings({
                              ...draft,
                              serviceModes: event.target.checked
                                ? [...draft.serviceModes, mode]
                                : draft.serviceModes.filter((value) => value !== mode),
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <Select
                    label="付款方式"
                    value={draft.paymentMode}
                    options={[
                      { value: 'counter-only', label: '現場櫃檯付款' },
                      {
                        value: 'online-and-counter',
                        label: '線上及櫃檯付款',
                        disabled: !detail.onlinePaymentAvailable,
                      },
                    ]}
                    onChange={(event) =>
                      setSettings({
                        ...draft,
                        paymentMode: event.target.value as SettingDraft['paymentMode'],
                      })
                    }
                  />
                  {!detail.onlinePaymentAvailable && (
                    <SummaryList items={[{ label: '可用付款方式', value: '現場櫃檯付款' }]} />
                  )}
                  <label className={styles.confirmation}>
                    <input
                      type="checkbox"
                      checked={draft.agreed}
                      onChange={(event) => setSettings({ ...draft, agreed: event.target.checked })}
                    />
                    我確認營運資訊正確，並同意現行店家營運條款
                  </label>
                </fieldset>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    preparationLocked || settingsChanged || !draft.agreed || !draft.serviceModes.length
                  }
                >
                  儲存營運設定
                </Button>
              </form>
            </section>
          )}

          {overviewOpen && canDowngrade && (
            <section className={styles.panel}>
              <h3>改用現場付款</h3>
              <p>
                這間門市先前啟用了線上付款，目前尚未提供該服務。可保留原服務方式，改為現場櫃檯付款。
              </p>
              <Button
                disabled={writesLocked}
                onClick={() =>
                  void mutate('settings', async (current, revision) => {
                    const next = await operations.updateSettings(tenantId, locationId, {
                      serviceModes: detail.serviceModes,
                      paymentMode: 'counter-only',
                      termsVersion: 'merchant-terms-v1',
                      expectedVersion: detail.readinessVersion,
                    });
                    if (!current() || !accept(next, revision)) return;
                    setNotice({
                      value: '已改為現場櫃檯付款。',
                      revision,
                      readinessVersion: next.readinessVersion,
                    });
                  })
                }
              >
                確認改為櫃檯付款
              </Button>
            </section>
          )}

          {overviewOpen && !detail.activated && (
            <section className={styles.panel} aria-labelledby="merchant-menu-title" hidden={openingStage !== 'menu'}>
              <h3 id="merchant-menu-title" ref={openingMenuHeading} tabIndex={-1}>2. 建立首次菜單</h3>
              {menuExists ? (
                <>
                  <p>目前有 {detail.publishedMenuItems} 項有庫存的上架品項。首次菜單只能建立一次。</p>
                  {detail.publishedMenuItems === 0 && (
                    <p role="status">菜單已儲存，目前沒有可售品項。請重新讀取門市狀態；仍未恢復時，請聯絡場域管理者確認菜單與庫存。</p>
                  )}
                </>
              ) : (
                <>
                  {menuBlocked && (
                    <div role="status" data-testid="merchant-menu-unconfirmed">
                      <h4>確認首次菜單建立結果</h4>
                      <SummaryList
                        items={[
                          { label: '操作狀態', value: '禁止重複建立，先讀取既有菜單' },
                          { label: '處理狀態', value: '結果尚未確認', tone: 'warning' },
                        ]}
                      />
                    </div>
                  )}
                  {menuFailed && !menuBlocked && (
                    <div data-testid="merchant-menu-failed">
                      <h4>建立首次菜單未完成</h4>
                      <SummaryList
                        items={[
                          {
                            label: '處理狀態',
                            value: '資料未確認儲存，已保留本次填寫內容。',
                            tone: 'danger',
                          },
                        ]}
                      />
                    </div>
                  )}
                  {menuTouched && menuHasProblems && <h4>修正菜單欄位</h4>}
                  <form
                    className={styles.form}
                    onSubmit={(event) => {
                      event.preventDefault();
                      setMenuTouched(true);
                      if (preparationLocked || !menuConfirmed || menuBlocked || menuHasProblems) return;
                      void mutate('menu', async (current, revision) => {
                        const receipt = await operations.createInitialMenu(tenantId, locationId, {
                          items: menu.map((item) => ({
                            name: item.name.trim(),
                            description: item.description.trim(),
                            priceMinor: Number(item.price),
                            initialStock: Number(item.stock),
                            allergens: item.allergens
                              .split(/[、,，]/)
                              .map((value) => value.trim())
                              .filter(Boolean),
                          })),
                        });
                        if (!current()) return;
                        const accepted = onMenuConfirmed
                          ? onMenuConfirmed(detail, revision, receipt.createdItems)
                          : localConfirmations.confirmMenu(
                              draftKey, revision, receipt.createdItems, detail.readinessVersion,
                            );
                        setMenuConfirmed(false);
                        if (accepted) continueOpening();
                        const visible = visibleRef.current;
                        // Re-entered views refresh when the mutation settles.
                        if (!readAfterWrite.current && (visible || accepted)) {
                          await read(true, accepted ? 'after-confirmed-write' : 'after-write', revision);
                        }
                      });
                    }}
                  >
                    <fieldset disabled={preparationLocked || menuBlocked}>
                      {menu.map((item, index) => {
                        const change = (field: keyof MenuDraft, value: string) => {
                          setMenu((items) =>
                            items.map((current, i) =>
                              i === index ? { ...current, [field]: value } : current,
                            ),
                          );
                          setMenuConfirmed(false);
                        };
                        return (
                          <div className={styles.menuItem} key={index}>
                            <h4>品項 {index + 1}</h4>
                            <div className={styles.fields}>
                              <Input
                                label={`品項 ${index + 1} 名稱`}
                                required
                                maxLength={200}
                                value={item.name}
                                error={menuTouched ? menuProblems[index]?.name : undefined}
                                onChange={(e) => change('name', e.target.value)}
                              />
                              <Input
                                label={`品項 ${index + 1} 售價（元）`}
                                required
                                type="number"
                                min={1}
                                max={10000000}
                                step={1}
                                value={item.price}
                                error={menuTouched ? menuProblems[index]?.price : undefined}
                                onChange={(e) => change('price', e.target.value)}
                              />
                              <Input
                                label={`品項 ${index + 1} 初始庫存`}
                                required
                                type="number"
                                min={1}
                                max={100000}
                                step={1}
                                value={item.stock}
                                error={menuTouched ? menuProblems[index]?.stock : undefined}
                                onChange={(e) => change('stock', e.target.value)}
                              />
                              <Input
                                label={`品項 ${index + 1} 過敏原`}
                                hint="多項請以逗號分隔；沒有可留空"
                                value={item.allergens}
                                onChange={(e) => change('allergens', e.target.value)}
                              />
                            </div>
                            <Textarea
                              label={`品項 ${index + 1} 說明`}
                              maxLength={1000}
                              value={item.description}
                              onChange={(e) => change('description', e.target.value)}
                            />
                            {menu.length > 1 && (
                              <Button
                                type="button"
                                onClick={() => {
                                  setMenu((items) => items.filter((_, i) => i !== index));
                                  setMenuConfirmed(false);
                                }}
                              >
                                移除品項 {index + 1}
                              </Button>
                            )}
                          </div>
                        );
                      })}
                      <Button
                        type="button"
                        disabled={menu.length >= 100}
                        onClick={() => {
                          setMenu((items) => [...items, newItem()]);
                          setMenuConfirmed(false);
                        }}
                      >
                        新增一個品項
                      </Button>
                      {menu.some((item) => item.name.trim() || item.price.trim() || item.stock.trim()) && (
                        <section className={openingStyles.review} aria-labelledby="merchant-draft-menu-title">
                          <h4 id="merchant-draft-menu-title">核對菜單草稿</h4>
                          <p className={openingStyles.reviewState} role="status">尚未送出</p>
                          <ul className={openingStyles.previewList}>
                            {menu.map((item, index) => (
                              <li key={index}>
                                <h5>{item.name.trim() || `品項 ${index + 1} 尚未命名`}</h5>
                                <dl>
                                  <div><dt>售價</dt><dd>{menuProblems[index]?.price
                                    ? '尚未填妥'
                                    : `NT$${Number(item.price).toLocaleString('zh-TW')}`}</dd></div>
                                  <div><dt>初始庫存</dt><dd>{menuProblems[index]?.stock
                                    ? '尚未填妥'
                                    : `${Number(item.stock).toLocaleString('zh-TW')} 份`}</dd></div>
                                  <div><dt>過敏原</dt><dd>{item.allergens.split(/[、,，]/).map((value) => value.trim()).filter(Boolean).join('、') || '未填寫'}</dd></div>
                                  {item.description.trim() && <div><dt>餐點內容</dt><dd>{item.description.trim()}</dd></div>}
                                </dl>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                      <label className={styles.confirmation}>
                        <input
                          type="checkbox"
                          checked={menuConfirmed}
                          onChange={(event) => setMenuConfirmed(event.target.checked)}
                        />
                        我已確認品項、元售價、庫存與過敏原，知道首次菜單只能建立一次
                      </label>
                    </fieldset>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={preparationLocked || menuBlocked || !menuConfirmed}
                    >
                      確認建立菜單
                    </Button>
                  </form>
                </>
              )}
            </section>
          )}

          {overviewOpen && (
            <section className={styles.panel} aria-labelledby="merchant-activate-title" hidden={!detail.activated && openingStage !== 'review'}>
              <h3 id="merchant-activate-title" ref={openingReviewHeading} tabIndex={-1}>
                {detail.activated ? '接單狀態' : '3. 確認後啟用門市'}
              </h3>
              <dl className={styles.summary} aria-label="已儲存的門市資料">
                {!detail.activated && <>
                  <div><dt>品牌</dt><dd>{detail.merchantName}</dd></div>
                  <div><dt>門市</dt><dd>{detail.locationName}</dd></div>
                  <div><dt>營運場域</dt><dd>{detail.tenantName}</dd></div>
                  <div><dt>營運區域</dt><dd>{detail.campusName}</dd></div>
                </>}
                <div>
                  <dt>服務方式</dt>
                  <dd>
                    {detail.serviceModes
                      .map((mode) => modes.find(([value]) => value === mode)?.[1] ?? mode)
                      .join('、')}
                  </dd>
                </div>
                <div>
                  <dt>付款方式</dt>
                  <dd>
                    {detail.paymentMode === 'counter-only' ? '現場櫃檯付款' : '線上及櫃檯付款'}
                  </dd>
                </div>
                <div>
                  <dt>有庫存的上架品項</dt>
                  <dd>{detail.publishedMenuItems} 項</dd>
                </div>
              </dl>
              {!detail.activated ? (
                <>
                  {!isWebOnlineOrderingEnabled() ? (
                    // ui-gate: allow-helper-copy 平台尚未開放線上點餐時說明學生端實際結果
                    <p role="status">
                      {PLATFORM_ORDERING_UNAVAILABLE_TEXT}。啟用後學生可以看菜單，但不能在這裡下單。
                    </p>
                  ) : null}
                  {(!!settings || openingRequirements.length > 0) && (
                    <StatusView
                      kind="unavailable"
                      size="compact"
                      headingLevel={4}
                      title={MERCHANT_BLOCKED_TITLE}
                      details={merchantPrerequisiteRows({
                        missingRequirements: openingRequirements,
                        unsavedSettings: !!settings,
                      }).map((row) => ({
                        label: row.label,
                        value: row.detail ? `${row.value}・${row.detail}` : row.value,
                        tone: 'warning' as const,
                      }))}
                    />
                  )}
                  {settings && <p>營運設定還有未儲存的草稿，請先儲存或改用目前設定。</p>}
                  <label className={styles.confirmation}>
                    <input
                      type="checkbox"
                      disabled={writesLocked || !canActivate || !!settings}
                      checked={activationConfirmed}
                      onChange={(event) => setActivationConfirmed(event.target.checked)}
                    />
                    {orderingEnabled
                      ? '我已確認門市、營運方式及菜單，現在開店接單'
                      : '我已確認門市、營運方式及菜單，現在公開門市'}
                  </label>
                  <Button
                    disabled={writesLocked || !canActivate || !!settings || !activationConfirmed}
                    variant="primary"
                    onClick={() =>
                      void mutate('activate', async (current, revision) => {
                        setAvailabilityFlow('activate');
                        const next = await operations.activate(tenantId, locationId);
                        if (!current()) return;
                        setAvailabilityFlow(null);
                        const confirmed = accept(next, revision);
                        if (confirmed)
                          setNotice({
                            value: availabilityNotice('activate', confirmed),
                            revision,
                            readinessVersion: confirmed.readinessVersion,
                            statusChange: true,
                          });
                      })
                    }
                  >
                    {orderingEnabled ? '確認啟用門市' : '確認公開門市'}
                  </Button>
                </>
              ) : operational && detail.locationStatus === 'open' && pauseReview ? (
                <WriteConfirmPanel
                  headingLevel={3}
                  title={MERCHANT_AVAILABILITY_COPY.pause.confirmTitle ?? ''}
                  items={[
                    { label: '門市', value: detail.locationName },
                    { label: '變更', value: MERCHANT_AVAILABILITY_COPY.pause.change ?? '' },
                    { label: '未完成訂單', value: '原有訂單仍需處理' },
                  ]}
                  confirmLabel={MERCHANT_AVAILABILITY_COPY.pause.confirmLabel}
                  busy={!!busy}
                  onBack={() => setPauseReview(false)}
                  onConfirm={() => {
                    if (writesLocked) return;
                    setPauseReview(false);
                    changeAvailability('pause');
                  }}
                />
              ) : operational ? (
                <>
                  <p>
                    {detail.locationStatus === 'open'
                      ? isWebOnlineOrderingEnabled()
                        ? '目前開放接單。暫停後，已收到的訂單仍需處理。'
                        : `${PLATFORM_ORDERING_UNAVAILABLE_TEXT}。門市已啟用，學生目前只能看菜單。`
                      : '目前暫停接單。恢復前會重新確認菜單與付款設定。'}
                  </p>
                  <Button
                    disabled={writesLocked}
                    onClick={() => {
                      if (detail.locationStatus === 'open') {
                        setAvailabilityFlow(null);
                        setPauseReview(true);
                        return;
                      }
                      toggleAvailability(detail);
                    }}
                  >
                    {detail.locationStatus === 'open' ? '暫停接單' : '恢復接單'}
                  </Button>
                </>
              ) : (
                <StatusView kind="unavailable" size="compact" headingLevel={3} title="門市已由場域管理者停權" />
              )}
            </section>
          )}
        </>
      )}
      <div hidden={!menuOpen || !operational || locked}>
        {menuVisited && <MerchantMenuWorkspace
          key={`menu:${context}:${tenantId}:${locationId}`}
          context={context}
          tenantId={tenantId}
          locationId={locationId}
          cache={foodDrafts ?? localFoodDrafts}
          canSend={hasCurrentAccess}
          captureSession={captureSession ?? captureReadSession}
          accessConfirmed={!writesLocked}
          suspended={!menuOpen || !operational || locked}
          onExpired={onExpired}
          onRevoked={onRevoked}
          onSaved={() => void read()}
          showTitle={!navigation}
        />}
      </div>
      {/* The workspace owns pending receipts across its sections and access refreshes. */}
      <div id="merchant-order-workspace" hidden={ordersSuspended}>
        {(ordersVisited || readOrdersInOverview) && (
          <MerchantOrderDesk
            key={`${context}:${tenantId}:${locationId}`}
            context={context}
            tenantId={tenantId}
            locationId={locationId}
            cache={foodDrafts ?? localFoodDrafts}
            canSend={hasCurrentAccess}
            captureSession={captureSession}
            availability={navigation && detail && operational && ordersOpen ? {
              open: detail.locationStatus === 'open',
              revision: detail.readinessVersion,
              campusId: detail.campusId,
              onChange: () => toggleAvailability(detail),
            } : undefined}
            accessConfirmed={!writesLocked}
            suspended={ordersSuspended}
            readWhileSuspended={readOrdersInOverview}
            beginRead={beginOrderRead}
            readFlight={orderReadFlight}
            queue={navigation?.queue}
            queueHref={
              navigation && ((queue) =>
                merchantWorkspaceHref({ tenantId, locationId, section: 'orders', queue }))
            }
            onQueueChange={navigation?.onNavigate}
          />
        )}
      </div>
    </div>
  );
}

/**
 * 伺服器回傳的門市狀態符合這次變更時才顯示「門市已…接單」；
 * 其他結果照實寫出伺服器回傳的狀態。
 */
function availabilityNotice(change: MerchantAvailabilityChange, confirmed: Detail): string {
  if (change === 'activate' && !isWebOnlineOrderingEnabled() && merchantAvailabilityConfirmed(change, confirmed))
    return '門市已公開';
  if (merchantAvailabilityConfirmed(change, confirmed))
    return MERCHANT_AVAILABILITY_COPY[change].doneTitle;
  return `門市狀態已更新：${merchantWorkspaceStateLabel(confirmed)}。`;
}
