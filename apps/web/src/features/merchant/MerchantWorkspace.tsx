'use client';

import { ExternalMark } from '@/components/ExternalMark';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { CounterMerchantEntry } from '@/features/foodCounter/CounterMerchantEntry';
import { AccountDemoDiningPanel } from '@/features/food/AccountDemoDiningPanel';
import { NuniSignIn } from '@/components/NuniSignIn';
import { Button } from '@/components/ui/Button';
import { StatusView } from '@/components/ui/StatusView';
import { Input, Select } from '@/components/ui/Input';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import {
  matchMerchantApplicationWorkspaces,
  parseMerchantOverview,
  parseMerchantWorkspaces,
  merchantApplicationStateLabel,
  merchantWorkspaceStateLabel,
  parseMerchantApplication,
  validateMerchantApplicationInput,
  type MerchantOverviewView,
  type NuniMerchantApplicationInput,
  type NuniMerchantWorkspace,
} from '@campus/shared/src/nuniMerchant';
import {
  createMerchantOperations,
  type NuniMerchantWorkspaceDetail,
} from '@campus/shared/src/nuniMerchantOperations';
import {
  MERCHANT_NEEDS_INFORMATION_GUIDE,
  MERCHANT_NEEDS_INFORMATION_WITHOUT_NOTE,
  findNeedsInformationApplication,
  needsInformationDuplicateMessage,
  isMerchantWorkspacePreparing,
  merchantApplicationNextStep,
  merchantOverviewNextStep,
} from '@campus/shared/src/merchantJourney';
import styles from './MerchantWorkspace.module.css';
import {
  ApplicationSteps,
  MerchantApplicationReview,
  businessKinds,
  serviceModes,
  type ApplicationReview,
} from './MerchantApplicationReview';
import { MerchantOperations, type MerchantOperationDrafts } from './MerchantOperations';
import { clearAllFoodPendingForAccount } from '@/features/food/foodPersistence';
import type { FoodDraftCache } from '@/features/food/foodState';
import {
  merchantApplicationsHref,
  merchantLocationsHref,
  merchantWorkspaceHref,
  type MerchantWorkspaceLocation,
} from '@/lib/merchantWorkspaceNavigation';
import { useMerchantWorkspaceRoute } from '@/lib/useMerchantWorkspaceRoute';

import {
  createMerchantConfirmations,
  readFailureKind,
  workspaceKey,
  type MerchantOverview,
} from './merchantConfirmation';
type Draft = Omit<NuniMerchantApplicationInput, 'idempotencyKey'>;
const emptyDraft = (): Draft => ({
  tenantId: '',
  campusId: '',
  businessKind: 'company',
  legalName: '',
  brandName: '',
  businessRegistrationNumber: '',
  foodBusinessRegistrationNumber: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  locationName: '',
  operatingAddress: '',
  serviceModes: ['pickup'],
});
const requirementLabel: Record<string, string> = {
  settings: '確認營運設定與條款',
  menu: '建立菜單',
  'online-payment': '完成線上付款資格',
};
function expired(error: unknown) {
  return readFailureKind(error) === 'expired';
}

const merchantEntry = {
  overview: {
    path: '/merchant',
    title: '店家工作台',
    subtitle: undefined,
  },
  apply: {
    path: '/merchant/apply',
    title: '店家進駐申請',
    subtitle: undefined,
  },
  workspace: {
    path: '/merchant/workspace',
    title: '我的門市與申請',
    subtitle: undefined,
  },
} as const;

export function MerchantWorkspace({ view = 'overview' }: { view?: MerchantOverviewView }) {
  return (
    <Suspense fallback={<p role="status">正在確認工作位置…</p>}>
      <MerchantWorkspaceContent view={view} />
    </Suspense>
  );
}

function MerchantWorkspaceContent({ view }: { view: MerchantOverviewView }) {
  const entry = merchantEntry[view];
  const auth = useNuniSession();
  const navigation = useMerchantWorkspaceRoute(view !== 'apply');
  const locationKey =
    navigation.location.status === 'selected'
      ? `${navigation.location.tenantId}:${navigation.location.locationId}`
      : null;
  const previousLocationRef = useRef(locationKey);
  const returnLocationRef = useRef<string | null>(null);
  const [cleanupError, setCleanupError] = useState('');
  const [operationScope, setOperationScope] = useState<{
    accountId: string | null;
    locations: MerchantOperationDrafts;
    food: FoodDraftCache;
  }>(() => ({ accountId: null, locations: new Map(), food: new Map() }));
  const confirmedAccount = auth.pendingLogout
    ? null
    : (auth.session?.platformAccountId ??
      (!auth.loading && !auth.error ? null : operationScope.accountId));
  useLayoutEffect(() => {
    returnLocationRef.current = null;
    previousLocationRef.current = null;
  }, [confirmedAccount]);
  useLayoutEffect(() => {
    if (previousLocationRef.current && !locationKey)
      returnLocationRef.current = previousLocationRef.current;
    previousLocationRef.current = locationKey;
  }, [locationKey, confirmedAccount]);
  if (confirmedAccount !== operationScope.accountId) {
    // An unavailable session is not proof of logout. Keep uncertain write intent
    // hidden until this account returns, or discard it for a confirmed identity change.
    // Confirmed logout clears only food's durable pending keys for this account.
    if (operationScope.accountId && !confirmedAccount) {
      try {
        clearAllFoodPendingForAccount(operationScope.accountId);
      } catch {
        setCleanupError('未能清除這個分頁的訂餐重試紀錄，關閉分頁即可清除。');
      }
    }
    setOperationScope({ accountId: confirmedAccount, locations: new Map(), food: new Map() });
    return null;
  }
  const nativeWorkspace =
    auth.session && navigation.hydrated ? (
      <AccountWorkspace
        key={`${auth.session.platformAccountId}:${auth.session.context}`}
        view={view}
        location={navigation.location}
        showApplications={navigation.showApplications}
        showLocations={navigation.showLocations}
        onNavigate={navigation.navigate}
        returnLocationRef={returnLocationRef}
        context={auth.session.context}
        operationDrafts={operationScope.locations}
        foodDrafts={operationScope.food}
        suspended={auth.loading}
        onSwitchAccount={auth.logout}
        onExpired={auth.refresh}
      />
    ) : null;
  return (
    <SiteShell
      title={navigation.location.status === 'selected'
        ? navigation.location.section === 'menu' ? '菜單與庫存' : '店家工作台'
        : entry.title}
      subtitle={
        navigation.location.status === 'selected' ? undefined : entry.subtitle
      }
    >
      {cleanupError ? <p role="alert">{cleanupError}</p> : null}
      {navigation.location.status !== 'selected' && (
        <nav className={styles.entryNav} aria-label="店家開店與管理">
          <Link href="/merchant/start">開店流程</Link>
          <Link href="/merchant/apply" aria-current={view === 'apply' ? 'page' : undefined}>
            申請開店
          </Link>
          <Link
            href={merchantApplicationsHref}
            aria-current={navigation.showApplications ? 'page' : undefined}
            onClick={view === 'apply' ? undefined : navigation.navigate}
          >
            申請紀錄
          </Link>
          <Link
            href={merchantLocationsHref}
            aria-current={navigation.showLocations ? 'page' : undefined}
            onClick={view === 'apply' ? undefined : navigation.navigate}
          >
            我的門市
          </Link>
        </nav>
      )}
      {navigation.location.status !== 'selected' ? <CounterMerchantEntry /> : null}
      {!navigation.hydrated ? (
        <p role="status">正在確認工作位置…</p>
      ) : auth.session && !auth.pendingLogout && !auth.error ? (
        nativeWorkspace
      ) : (
        <NuniSignIn
          returnUrl={
            navigation.location.status === 'selected'
              ? merchantWorkspaceHref(navigation.location)
              : navigation.showApplications
                ? merchantApplicationsHref
                : navigation.showLocations
                  ? merchantLocationsHref
                  : entry.path
          }
        />
      )}
    </SiteShell>
  );
}

function MerchantListLoader({
  load,
  invalidate,
  restoreFocus,
  children,
}: {
  load: () => Promise<void>;
  invalidate: () => void;
  restoreFocus: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    void load();
    return invalidate;
  }, [load, invalidate]);
  useEffect(restoreFocus, [restoreFocus]);
  return children;
}

function AccountWorkspace({
  view,
  location,
  showApplications,
  showLocations,
  onNavigate,
  returnLocationRef,
  context,
  operationDrafts,
  foodDrafts,
  suspended,
  onExpired,
  onSwitchAccount,
}: {
  view: MerchantOverviewView;
  location: MerchantWorkspaceLocation;
  showApplications: boolean;
  showLocations: boolean;
  onNavigate: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  returnLocationRef: React.RefObject<string | null>;
  context: string;
  operationDrafts: MerchantOperationDrafts;
  foodDrafts: FoodDraftCache;
  suspended: boolean;
  onExpired: () => Promise<void>;
  onSwitchAccount: () => Promise<void>;
}) {
  const [
    {
      overview,
      details,
      verifiedListedRows,
      listedWorkspaceTenants,
      applicationsKnown,
      manageableWorkspaces,
      revocations,
    },
    setWorkspaceSnapshot,
  ] = useState({
    overview: null as MerchantOverview | null,
    details: new Map<string, NuniMerchantWorkspaceDetail>(),
    verifiedListedRows: new Map<string, NuniMerchantWorkspace>(),
    revocations: { list: 0, details: new Map<string, number>() },
    listedWorkspaceTenants: undefined as ReadonlySet<string> | undefined,
    applicationsKnown: false,
    manageableWorkspaces: new Set<string>(),
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [invalidSession, setInvalidSession] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [review, setReview] = useState<ApplicationReview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const applicationHeading = useRef<HTMLHeadingElement>(null);
  const reviewing = !!review;
  const previousStep = useRef(reviewing);
  useEffect(() => {
    if (previousStep.current !== reviewing) applicationHeading.current?.focus();
    previousStep.current = reviewing;
  }, [reviewing]);
  const [applyingAgain, setApplyingAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receivedApplicationId, setReceivedApplicationId] = useState<string | null>(null);
  const notice = receivedApplicationId
    ? '申請已收件。審核通過後仍需完成營運設定，才會開放店家服務。'
    : '';
  const [submitError, setSubmitError] = useState('');
  const [pending, setPending] = useState<NuniMerchantApplicationInput | null>(null);
  const selectedLocation = location.status === 'selected' ? location : null;
  const locationKey = selectedLocation
    ? `${selectedLocation.tenantId}:${selectedLocation.locationId}`
    : null;
  const [visitedLocations, setVisitedLocations] = useState<
    Map<string, Pick<NonNullable<typeof selectedLocation>, 'tenantId' | 'locationId'>>
  >(() => new Map());
  if (selectedLocation && locationKey && !visitedLocations.has(locationKey)) {
    // Keep the owner of each in-flight write mounted across history entries.
    const { tenantId, locationId } = selectedLocation;
    setVisitedLocations(new Map(visitedLocations).set(locationKey, { tenantId, locationId }));
  }
  const locationLinks = useRef(new Map<string, HTMLAnchorElement>());
  const locationsHeading = useRef<HTMLHeadingElement>(null);
  const applicationsHeading = useRef<HTMLHeadingElement>(null);
  const listPath = view === 'overview' ? '/merchant' : '/merchant/workspace';
  const [hasVerifiedLocation, setHasVerifiedLocation] = useState(false);
  const [listHref, setListHref] = useState<string | null>(null);
  if (location.status === 'list') {
    const href = showApplications
      ? merchantApplicationsHref
      : showLocations
        ? merchantLocationsHref
        : listPath;
    if (href !== listHref) setListHref(href);
  }
  const generation = useRef(0);
  const [confirmed] = useState(() => createMerchantConfirmations(operationDrafts));
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const enabled = useRef(false);
  const sessionGeneration = useRef(0);
  useLayoutEffect(() => {
    enabled.current = !suspended && !invalidSession;
    return () => {
      enabled.current = false;
      ++sessionGeneration.current;
    };
  }, [suspended, invalidSession]);
  const invalidate = useCallback(() => {
    ++generation.current;
  }, []);
  const publishOverview = useCallback(() => {
    const nextOverview = confirmed.overview();
    setReceivedApplicationId((id) =>
      id && nextOverview?.applications.some((row) => row.applicationId === id) ? id : null,
    );
    setWorkspaceSnapshot({
      overview: nextOverview,
      details: confirmed.verifiedDetails(),
      verifiedListedRows: confirmed.verifiedListedRows(),
      revocations: confirmed.workspaceRevocations(),
      listedWorkspaceTenants: confirmed.listedWorkspaceTenants(),
      applicationsKnown: confirmed.hasApplicationList(),
      manageableWorkspaces: new Set(
        nextOverview?.workspaces.map(workspaceKey).filter(confirmed.canEnterWorkspace),
      ),
    });
  }, [confirmed]);
  useLayoutEffect(
    () => confirmed.subscribeReadChanges(publishOverview),
    [confirmed, publishOverview],
  );
  const onWorkspaceRevoked = useCallback((showInList?: boolean) => {
    if (showInList) setDetailError('目前無法取得部分門市的管理權限，請重新載入。');
    publishOverview();
  }, [publishOverview]);
  const clearOverview = useCallback(() => {
    confirmed.clearSession();
    publishOverview();
  }, [confirmed, publishOverview]);
  const expire = useCallback(() => {
    if (!mounted.current || !enabled.current) return;
    enabled.current = false;
    ++sessionGeneration.current;
    invalidate();
    clearOverview();
    setInvalidSession(true);
    setReview(null);
    setAcknowledged(false);
    setApplyingAgain(false);
    setDraft(emptyDraft());
    setPending(null);
    setSubmitError('');
    void onExpired();
  }, [clearOverview, invalidate, onExpired]);
  const captureSession = useCallback(() => {
    const session = sessionGeneration.current;
    return () => mounted.current && enabled.current && session === sessionGeneration.current;
  }, []);
  const load = useCallback(async () => {
    const run = ++generation.current;
    const listRevision = confirmed.beginRequest();
    // Navigation can retire the loader while its observations still belong to this session.
    const isSameSession = captureSession();
    const isCurrent = () => isSameSession() && run === generation.current;
    setLoading(true);
    setLoadError('');
    setDetailError('');
    const denied = (error: unknown) => readFailureKind(error) === 'denied';
    const targets = new Map<string, Pick<NuniMerchantWorkspaceDetail, 'tenantId' | 'locationId'>>();
    const addTargets = (items: Iterable<Pick<NuniMerchantWorkspaceDetail, 'tenantId' | 'locationId'>>) => {
      for (const item of items) targets.set(workspaceKey(item), item);
    };
    function observeFailure<T>(request: Promise<T>, onFailure?: (error: unknown) => void) {
      return request.catch((error: unknown) => {
        if (isSameSession()) {
          if (expired(error)) expire();
          else onFailure?.(error);
        }
        throw error;
      });
    }

    try {
      const [programs, submitted, stores] = await Promise.allSettled([
        observeFailure(
          view === 'workspace'
            ? Promise.resolve([])
            : browserRequest('merchant-onboarding-programs', context).then(
                (value) => parseMerchantOverview({ ...nuniRecord(value), applications: [] }).programs,
              ),
        ),
        observeFailure(
          browserRequest('merchant-applications', context).then((value) => {
            if (isSameSession()) {
              confirmed.mergeApplications(
                parseMerchantOverview({ ...nuniRecord(value), programs: [] }).applications,
                listRevision,
              );
              publishOverview();
            }
          }),
          (error) => {
            if (denied(error) && confirmed.rejectApplications(listRevision)) {
              publishOverview();
            }
          },
        ),
        // Confirm the list as soon as it settles, independently of application progress.
        (view === 'apply'
          ? Promise.resolve([])
          : browserRequest('merchant-workspaces', context).then((value) =>
              parseMerchantWorkspaces(value, { preserveMissingReadiness: true }),
            )
        ).then((rows) => {
          if (isSameSession()) {
            confirmed.mergeWorkspaceList(rows, listRevision);
            publishOverview();
          }
        }).catch((error: unknown) => {
          const result = confirmed.rejectRead(isSameSession, error, listRevision, expire);
          if (result.kind === 'denied' || result.kind === 'unavailable') publishOverview();
          throw error;
        }),
      ]);
      if (!isCurrent()) return;
      if (programs.status === 'fulfilled') confirmed.setPrograms(programs.value);
      else if (denied(programs.reason)) confirmed.setPrograms();

      let accessDenied = false;
      let detailUnavailable = false;
      const operations = createMerchantOperations(
        (path, input, method) => browserRequest(path, context, input, method),
        { allowOmittedReadRequirements: true },
      );
      addTargets(confirmed.knownWorkspaces());
      addTargets(visitedLocations.values());

      await Promise.all(
        [...targets.values()].map(async (item) => {
          const key = workspaceKey(item);
          if (
            !confirmed.needsAccessRefresh(key) &&
            submitted.status === 'fulfilled' &&
            stores.status === 'fulfilled' &&
            !operationDrafts.get(key)?.uncertain
          )
            return;
          const revision = confirmed.beginRequest();
          try {
            const detail = await operations.get(item.tenantId, item.locationId);
            if (!isSameSession()) return;
            confirmed.confirmDetail(detail, revision, true);
            publishOverview();
          } catch (error) {
            const result = confirmed.rejectRead(isSameSession, error, revision, expire, { key, source: 'detail' });
            if ('revoked' in result && result.revoked !== undefined) {
              accessDenied = true;
              publishOverview();
            }
            if (result.kind === 'unavailable') detailUnavailable = true;
          }
        }),
      );
      if (!isCurrent()) return;
      publishOverview();
      if ([programs, submitted, stores].some((result) => result.status === 'rejected'))
        setLoadError('目前無法確認店家資料，請重新載入。');
      if (accessDenied) {
        setDetailError('目前無法取得部分門市的管理權限，請重新載入。');
      } else if (detailUnavailable) {
        setDetailError((current) => current || '目前無法更新部分門市資料，請重新載入。');
      }
    } catch (error) {
      if (isCurrent()) {
        if (expired(error)) expire();
        else setLoadError('目前無法確認店家資料，請重新載入。');
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [captureSession, context, expire, operationDrafts, publishOverview, view, confirmed, visitedLocations]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      invalidate();
    };
  }, [invalidate]);
  useEffect(() => {
    if (view !== 'apply' || suspended || invalidSession) return;
    void load();
    return invalidate;
  }, [view, suspended, invalidSession, load, invalidate]);
  const revealApplications = showApplications && location.status === 'list' && !!overview;
  useEffect(() => {
    if (revealApplications && document.activeElement === document.body)
      applicationsHeading.current?.focus();
  }, [revealApplications]);
  const hasOverview = !!overview;
  const restoreListFocus = useCallback(() => {
    if (!hasOverview || showApplications || !returnLocationRef.current) return;
    const target = locationLinks.current.get(returnLocationRef.current) ?? locationsHeading.current;
    if (!target) return;
    returnLocationRef.current = null;
    // Do not move focus away from a control the person chose while waiting for the list.
    if (document.activeElement === document.body) target.focus();
  }, [hasOverview, returnLocationRef, showApplications]);

  const selected = overview?.programs.find((item) => item.tenantId === draft.tenantId);
  /** 開放申請場域自己寫的說明；讀不到場域清單時不顯示。 */
  const programNote = (tenantId: string) =>
    overview?.programs.find((item) => item.tenantId === tenantId)?.note ?? '';
  const update = (field: keyof Draft, value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const campus = selected?.campuses.find(item => item.id === draft.campusId);
  const programChanged = !!review && !pending && (
    review.programName !== selected?.name ||
    review.programNote !== selected?.note ||
    review.campusName !== campus?.name
  );
  const submissionBlocked = loading || (!!loadError && !pending);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!enabled.current || busyRef.current || !overview || submissionBlocked) return;
    if (!pending && !acknowledged) {
      setSubmitError('請先核對資料並確認已閱讀服務條款。');
      return;
    }
    if (programChanged) return;
    setSubmitError('');
    setReceivedApplicationId(null);
    let payload: NuniMerchantApplicationInput;
    try {
      payload =
        pending ??
        review?.payload ??
        validateMerchantApplicationInput({
          ...draft,
          businessRegistrationNumber: draft.businessRegistrationNumber?.trim() || undefined,
          foodBusinessRegistrationNumber: draft.foodBusinessRegistrationNumber?.trim() || undefined,
          idempotencyKey: `merchant-apply-${crypto.randomUUID()}`,
        });
      if (!pending && (!selected || !campus)) {
        setSubmitError('請選擇目前開放的場域與營運區域。');
        return;
      }
      // 同一間門市待補件時，再送一份只會多一筆重複申請，不會補進原申請。
      // 重試同一份未確認的申請（pending）沿用原 idempotency key，不在此限。
      const duplicate = pending
        ? undefined
        : findNeedsInformationApplication(overview.applications, payload);
      if (duplicate) {
        setReview(null);
        setSubmitError(needsInformationDuplicateMessage(duplicate));
        return;
      }
      if (!review) {
        if (selected && campus) {
          setReview({
            payload,
            programName: selected.name,
            campusName: campus.name,
            programNote: selected.note,
          });
        }
        return;
      }
    } catch {
      setSubmitError('請確認必填資料、聯絡方式，並至少選擇一種服務方式。');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setPending(payload);
    const revision = confirmed.beginRequest();
    const isSameSession = captureSession();
    try {
      const application = parseMerchantApplication(
        await browserRequest('merchant-applications', context, payload),
      );
      if (!isSameSession()) return;
      if (
        application.tenantId !== payload.tenantId ||
        application.brandName !== payload.brandName ||
        application.locationName !== payload.locationName
      ) throw new NuniError(502, 'INVALID_RESPONSE');
      const accepted = confirmed.confirmApplication(application, revision);
      publishOverview();
      setPending(null);
      setDraft(emptyDraft());
      setReview(null);
      setAcknowledged(false);
      if (accepted) setReceivedApplicationId(application.applicationId);
    } catch (error) {
      if (!isSameSession()) return;
      if (expired(error)) expire();
      else if (
        !pending &&
        error instanceof NuniError &&
        [400, 403, 404, 409, 422].includes(error.status)
      ) {
        setPending(null);
        setReview(null);
        setAcknowledged(false);
        setSubmitError(
          error.status === 409
            ? '申請資料已有紀錄或狀態已變更，請先重新載入查看申請。'
            : '申請未被接受，請確認資料與場域是否仍開放後再試。',
        );
      } else {
        setSubmitError('尚未確認是否收件。資料已保留，請重試同一份申請；重試不會另建一筆。');
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const onWorkspaceChanged = useCallback(
    (detail: NuniMerchantWorkspaceDetail, verifiedAccess: boolean, revision: number) => {
      if (!mounted.current || !enabled.current) return null;
      const confirmation = confirmed.confirmDetail(detail, revision, verifiedAccess);
      if (confirmation) setHasVerifiedLocation(true);
      publishOverview();
      return confirmation;
    },
    [publishOverview, confirmed],
  );

  const onMenuConfirmed = useCallback(
    (detail: NuniMerchantWorkspaceDetail, revision: number, createdItems: number) => {
      if (!mounted.current || !enabled.current) return false;
      const accepted = confirmed.confirmMenu(
        workspaceKey(detail), revision, createdItems, detail.readinessVersion,
      );
      if (accepted) publishOverview();
      return accepted;
    },
    [confirmed, publishOverview],
  );

  const withOperations = (content?: ReactNode) => (
    <>
      {[...visitedLocations].map(([key, store]) => (
        <MerchantOperations
          key={key}
          context={context}
          drafts={operationDrafts}
          foodDrafts={foodDrafts}
          tenantId={store.tenantId}
          locationId={store.locationId}
          visible={key === locationKey}
          suspended={suspended}
          navigation={
            selectedLocation && key === locationKey
              ? {
                  section: selectedLocation.section,
                  queue: selectedLocation.queue,
                  backHref: listHref ?? (hasVerifiedLocation ? merchantLocationsHref : listPath),
                  onNavigate,
                }
              : undefined
          }
          onExpired={expire}
          captureSession={captureSession}
          confirmedDetail={details.get(key) ?? null}
          confirmations={confirmed}
          confirmedListRow={verifiedListedRows.get(key)}
          receiptFloorFor={(version) => confirmed.workspaceReceiptFloor(key, version)}
          accessRevocation={revocations.details.get(key) ?? revocations.list}
          onChanged={onWorkspaceChanged}
          onMenuConfirmed={onMenuConfirmed}
          onRevoked={onWorkspaceRevoked}
        />
      ))}
      {content}
    </>
  );
  if (suspended)
    return withOperations(
      selectedLocation ? null : <p role="status">正在核對帳號資料，店家資料暫時隱藏。</p>,
    );
  if (invalidSession)
    return (
      <section className={styles.panel}>
        <p role="alert">登入或帳號已變更，這次店家資料與草稿已清除。</p>
        <Button onClick={() => {
          confirmed.restoreSettledReceipts();
          setInvalidSession(false);
        }}>
          重新載入店家資料
        </Button>
      </section>
    );
  if (selectedLocation) return withOperations();
  if (location.status === 'invalid')
    return withOperations(
      <section className={styles.panel} role="alert" aria-label="無法開啟這間門市">
        {/* R105D layout. This branch is a malformed store link, not a permission refusal. */}
        <StatusView
          kind="unavailable"
          title="無法開啟這間門市"
          details={[{ label: '存取狀態', value: '門市連結無法辨識，請從我的門市重新選擇。' }]}
        />
        <Link className="btn primary" href="/merchant/workspace" onClick={onNavigate}>
          查看我的門市
        </Link>
      </section>,
    );
  const hasApplicationDraft =
    Object.entries(draft).some(
      ([field, value]) => field !== 'businessKind' && typeof value === 'string' && value.trim(),
    ) ||
    draft.businessKind !== 'company' ||
    draft.serviceModes.length !== 1 ||
    draft.serviceModes[0] !== 'pickup';
  const receipt = overview?.applications.find((row) => row.applicationId === receivedApplicationId);
  if (view === 'apply' && notice && receipt) {
    return (
      <section className={styles.panel}>
        <h2>已收到進駐申請</h2>
        <p role="status">{notice}</p>
        <p>{receipt.brandName}／{receipt.locationName} · {merchantApplicationStateLabel(receipt.state)}</p>
        <p>申請編號：{receipt.applicationId}</p>
        <time dateTime={receipt.submittedAt}>
          {new Date(receipt.submittedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
        </time>
        <div className={styles.entryActions}>
          <Link href={merchantApplicationsHref}>查看收件進度</Link>
        </div>
      </section>
    );
  }
  if (
    view === 'apply' &&
    !applyingAgain &&
    !hasApplicationDraft &&
    !pending &&
    !loading &&
    !loadError &&
    overview?.applications.length
  ) {
    // 待補件不是再送一份申請能解決的：補件要回覆原申請，新申請只會變成重複的一筆。
    const needsInformation = overview.applications.filter(
      (item) => item.state === 'needs-information',
    );
    return needsInformation.length ? (
      <section className={styles.panel}>
        <h2>你有 {needsInformation.length} 筆申請需要補件</h2>
        {MERCHANT_NEEDS_INFORMATION_GUIDE.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <div className={styles.entryActions}>
          <Link className="btn primary" href={merchantApplicationsHref}>
            查看審核說明
          </Link>
          <Button onClick={() => setApplyingAgain(true)}>申請不同地點的門市</Button>
        </div>
      </section>
    ) : (
      <section className={styles.panel}>
        <h2>這個帳號已有進駐申請</h2>
        <div className={styles.entryActions}>
          <Link className="btn primary" href={merchantApplicationsHref}>
            查看申請進度
          </Link>
          <Button onClick={() => setApplyingAgain(true)}>申請另一間門市</Button>
        </div>
      </section>
    );
  }
  const workspaceListEmpty = listedWorkspaceTenants?.size === 0;
  const hasMerchantRecords = !!(
    listedWorkspaceTenants?.size || overview?.workspaces.length || overview?.applications.length
  );
  const nextStep =
    overview &&
    (overview.workspaces.length > 0 ||
      (workspaceListEmpty && applicationsKnown && (hasMerchantRecords || !loadError)))
      ? merchantOverviewNextStep(overview)
      : null;
  const preparingLocations = overview?.workspaces.filter(
    (item) => isMerchantWorkspacePreparing(item) && manageableWorkspaces.has(workspaceKey(item)),
  ) ?? [];
  const nextLocation = nextStep?.section === 'locations' && preparingLocations.length === 1
    ? preparingLocations[0]
    : null;
  const list = (
    <div className={styles.stack}>
      {view === 'overview' &&
        workspaceListEmpty &&
        applicationsKnown &&
        !loadError &&
        !hasMerchantRecords && (
        <section className={styles.intro}>
          <Link href="/merchant/workspace">申請進度</Link>
        </section>
      )}
      <div className={styles.toolbar}>
        {view === 'apply' ? (
          <Link href={merchantApplicationsHref}>申請進度</Link>
        ) : (
          <h2>我的門市</h2>
        )}
        <Button onClick={() => void load()} disabled={loading || busy}>
          重新載入
        </Button>
      </div>
      {loading && <p role="status">正在載入店家資料…</p>}
      {loadError ? <p role="alert">{loadError}</p> : detailError ? <p role="status">{detailError}</p> : null}
      {notice && <p role="status">{notice}</p>}
      {overview && (
        <div className={styles.stack} hidden={view === 'apply' && submissionBlocked}>
          {view !== 'apply' && nextStep && (view === 'workspace' || hasMerchantRecords) &&
            (nextStep.section !== 'locations' || manageableWorkspaces.size > 0) && (
            <section className={styles.nextTask} aria-labelledby="merchant-next-step-title">
              <h3 id="merchant-next-step-title">{nextStep.title}</h3>
              <p>{nextStep.description}</p>
              {nextStep.section === 'apply' ? (
                <Link href="/merchant/apply">開始進駐申請</Link>
              ) : nextLocation ? (
                <Link
                  href={merchantWorkspaceHref(nextLocation)}
                  onClick={onNavigate}
                >
                  繼續開店設定
                </Link>
              ) : (
                <a href={`#merchant-${nextStep.section}-title`}>
                  {nextStep.section === 'locations' ? '選擇門市' : '查看申請進度'}
                </a>
              )}
            </section>
          )}
          {view !== 'apply' && (
            <section className={styles.panel} aria-labelledby="merchant-locations-title">
              <h3 id="merchant-locations-title" tabIndex={-1} ref={locationsHeading}>
                已授權門市
              </h3>
              {overview.workspaces.length === 0 ? (
                workspaceListEmpty && (
                  <>
                    <p>
                      這個帳號目前沒有已核准的門市。如果你是店員，請向門市負責人確認工作帳號與接單方式。
                    </p>
                    {view === 'workspace' && (
                      <Button onClick={() => void onSwitchAccount()}>登出並切換店家帳號</Button>
                    )}
                  </>
                )
              ) : (
                <ul className={styles.list}>
                  {overview.workspaces.map((item) => (
                    <li key={`${item.tenantId}:${item.locationId}`}>
                      <h4>
                        {item.merchantName}／{item.locationName}
                      </h4>
                      <p>
                        {item.tenantName} · {item.campusName}
                      </p>
                      <p>{merchantWorkspaceStateLabel(item)}</p>
                      <p>{item.publicAccess ? '允許公開瀏覽' : '尚未公開'}</p>
                      {item.missingRequirements.length > 0 && (
                        <p>
                          待完成：
                          {item.missingRequirements
                            .map(
                              (requirement) => requirementLabel[requirement] ?? '確認其他營運條件',
                            )
                            .join('、')}
                        </p>
                      )}
                      {manageableWorkspaces.has(workspaceKey(item)) && (
                        <Link
                          className="btn"
                          ref={(node) => {
                            const key = `${item.tenantId}:${item.locationId}`;
                            if (node) locationLinks.current.set(key, node);
                            else locationLinks.current.delete(key);
                          }}
                          href={merchantWorkspaceHref({
                            tenantId: item.tenantId,
                            locationId: item.locationId,
                          })}
                          onClick={onNavigate}
                        >
                          {item.activated ? '管理門市' : '繼續開店設定'}：{item.locationName}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {view !== 'apply' && (
            <section className={styles.panel} aria-labelledby="merchant-applications-title">
              <h3 id="merchant-applications-title" tabIndex={-1} ref={applicationsHeading}>
                申請進度
              </h3>
              {overview.applications.length === 0 ? (
                applicationsKnown && (listedWorkspaceTenants !== undefined || !loadError) && (
                  <p>你還沒有送出進駐申請。</p>
                )
              ) : (
                <ul className={styles.list}>
                  {overview.applications.map((item) => (
                    <li key={item.applicationId}>
                      <h4>
                        {item.brandName}／{item.locationName}
                      </h4>
                      <p>
                        {merchantApplicationStateLabel(item.state)} ·{' '}
                        {new Date(item.submittedAt).toLocaleDateString('zh-TW', {
                          timeZone: 'Asia/Taipei',
                        })}
                      </p>
                      {item.reviewerNote && <p>審核說明：{item.reviewerNote}</p>}
                      {item.state !== 'approved' && (
                        <p>{merchantApplicationNextStep(item.state)}</p>
                      )}
                      {item.state === 'needs-information' && (
                        <div className={styles.stack}>
                          {!item.reviewerNote && <p>{MERCHANT_NEEDS_INFORMATION_WITHOUT_NOTE}</p>}
                          {MERCHANT_NEEDS_INFORMATION_GUIDE.map((line) => (
                            <p key={line}>{line}</p>
                          ))}
                          {programNote(item.tenantId) ? (
                            <p>受理場域說明：{programNote(item.tenantId)}</p>
                          ) : null}
                        </div>
                      )}
                      {item.state === 'approved' && (
                        <ApprovedApplicationLocations
                          application={item}
                          workspaces={overview.workspaces.map((workspace) => ({
                            ...workspace,
                            applicationId:
                              workspace.applicationId ??
                              details.get(workspaceKey(workspace))?.applicationId,
                          }))}
                          listKnown={listedWorkspaceTenants !== undefined}
                          canManage={(workspace) => manageableWorkspaces.has(workspaceKey(workspace))}
                          onNavigate={onNavigate}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {view === 'workspace' ||
          (view === 'overview' &&
            hasMerchantRecords &&
            !pending &&
            !submitError &&
            !hasApplicationDraft) ? (
            <div className={styles.entryActions}>
              <Link href="/merchant/apply">申請新門市</Link>
            </div>
          ) : loadError && !pending && !hasApplicationDraft ? null : (
            <section className={styles.panel} aria-labelledby="merchant-apply-title">
              <h3 id="merchant-apply-title" tabIndex={-1} ref={applicationHeading}>
                {review ? '核對進駐申請' : '申請進駐'}
              </h3>
              {(review || overview.programs.length > 0) && <ApplicationSteps reviewing={reviewing} />}
              {review ? (
                <form onSubmit={(event) => void submit(event)} className={styles.form} aria-busy={busy}>
                  <MerchantApplicationReview review={review} />
                  {programChanged && <p role="alert">場域或營運區域已變更，請返回修改並重新核對。</p>}
                  {submitError && <p role="alert">{submitError}</p>}
                  <div className={styles.entryActions}>
                    {!pending && (
                      <Button type="button" onClick={() => {
                        setReview(null);
                        if (programChanged) setAcknowledged(false);
                        setSubmitError('');
                      }}>返回修改</Button>
                    )}
                    <Button type="submit" variant="primary" loading={busy}
                      disabled={submissionBlocked || programChanged}>
                      {busy ? '正在確認收件…' : pending ? '重試同一份申請' : '送出進駐申請'}
                    </Button>
                  </div>
                </form>
              ) : overview.programs.length === 0 ? (
                <StatusView kind="unavailable" title="目前未開放進駐申請" />
              ) : (
                <form
                  onSubmit={(event) => void submit(event)}
                  onChange={(event) => {
                    if (event.target !== event.currentTarget.elements.namedItem('acknowledged'))
                      setAcknowledged(false);
                    setSubmitError('');
                  }}
                  className={styles.form}
                  aria-busy={busy}
                >
                  <fieldset disabled={busy || !!pending}>
                    <legend>申請地點</legend>
                    <Select
                      label="申請場域"
                      value={draft.tenantId}
                      required
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          tenantId: event.target.value,
                          campusId: '',
                        }))
                      }
                      placeholder="請選擇場域"
                      options={overview.programs.map((item) => ({
                        value: item.tenantId,
                        label: item.name,
                      }))}
                    />
                    {selected?.note && <p>{selected.note}</p>}
                    <Select
                      label="校區／營運區域"
                      value={draft.campusId}
                      required
                      onChange={(event) => update('campusId', event.target.value)}
                      disabled={!selected}
                      placeholder="請選擇營運區域"
                      options={
                        selected?.campuses.map((item) => ({
                          value: item.id,
                          label: item.name,
                        })) ?? []
                      }
                    />
                  </fieldset>
                  <fieldset disabled={busy || !!pending}>
                    <legend>營業資料</legend>
                    <Select
                      label="營業型態"
                      value={draft.businessKind}
                      onChange={(event) => update('businessKind', event.target.value)}
                      options={Object.entries(businessKinds).map(([value, label]) => ({ value, label }))}
                    />
                    <div className={styles.fields}>
                      <Input
                        label="登記名稱／負責單位"
                        value={draft.legalName}
                        required
                        maxLength={200}
                        onChange={(event) => update('legalName', event.target.value)}
                      />
                      <Input
                        label="對外品牌名稱"
                        value={draft.brandName}
                        required
                        maxLength={200}
                        onChange={(event) => update('brandName', event.target.value)}
                      />
                      <Input
                        label="統一編號或商業登記號"
                        hint="無則留白"
                        value={draft.businessRegistrationNumber ?? ''}
                        minLength={3}
                        maxLength={40}
                        onChange={(event) =>
                          update('businessRegistrationNumber', event.target.value)
                        }
                      />
                      <Input
                        label="食品業者登錄字號"
                        hint="不適用時留白，由審核員確認"
                        value={draft.foodBusinessRegistrationNumber ?? ''}
                        minLength={3}
                        maxLength={60}
                        onChange={(event) =>
                          update('foodBusinessRegistrationNumber', event.target.value)
                        }
                      />
                      <Input
                        label="門市／櫃位名稱"
                        value={draft.locationName}
                        required
                        maxLength={200}
                        onChange={(event) => update('locationName', event.target.value)}
                      />
                      <Input
                        label="實際營業地址或校內位置"
                        value={draft.operatingAddress}
                        required
                        minLength={3}
                        maxLength={300}
                        onChange={(event) => update('operatingAddress', event.target.value)}
                      />
                    </div>
                  </fieldset>
                  <fieldset disabled={busy || !!pending}>
                    <legend>聯絡方式</legend>
                    <div className={styles.fields}>
                      <Input
                        label="聯絡人"
                        value={draft.contactName}
                        required
                        maxLength={120}
                        onChange={(event) => update('contactName', event.target.value)}
                        autoComplete="name"
                      />
                      <Input
                        label="聯絡信箱"
                        type="email"
                        value={draft.contactEmail}
                        required
                        maxLength={254}
                        onChange={(event) => update('contactEmail', event.target.value)}
                        autoComplete="email"
                      />
                      <Input
                        label="聯絡電話"
                        type="tel"
                        value={draft.contactPhone}
                        required
                        minLength={6}
                        maxLength={30}
                        onChange={(event) => update('contactPhone', event.target.value)}
                        autoComplete="tel"
                      />
                    </div>
                  </fieldset>
                  <fieldset disabled={busy || !!pending}>
                    <legend>預計服務方式（至少選一項）</legend>
                    <div className={styles.checks}>
                      {(['pickup', 'dine-in', 'delivery'] as const).map((mode) => (
                        <label key={mode}>
                          <input
                            type="checkbox"
                            checked={draft.serviceModes.includes(mode)}
                            onChange={(event) =>
                              setDraft((current) => ({
                                ...current,
                                serviceModes: event.target.checked
                                  ? [...current.serviceModes, mode]
                                  : current.serviceModes.filter((item) => item !== mode),
                              }))
                            }
                          />
                          {serviceModes[mode]}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className={styles.confirmation}>
                    <input type="checkbox" name="acknowledged" required checked={acknowledged}
                      onChange={(event) => setAcknowledged(event.target.checked)} />
                    <span>我已核對資料，並閱讀
                      <Link href="/terms" target="_blank" rel="noopener noreferrer">nuni 服務條款<ExternalMark glyph={false} /></Link>。
                    </span>
                  </label>
                  {submitError && <p role="alert">{submitError}</p>}
                  <Button type="submit" variant="primary" disabled={submissionBlocked}>
                    核對進駐申請
                  </Button>
                </form>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
  if (view === 'apply') return list;
  const nativeList = (
    <MerchantListLoader load={load} invalidate={invalidate} restoreFocus={restoreListFocus}>
      {list}
    </MerchantListLoader>
  );
  return withOperations(
    view === 'overview' || showApplications || showLocations || hasVerifiedLocation ? (
      nativeList
    ) : (
      <AccountDemoDiningPanel
        view="merchant"
        entryOnly={view === 'overview'}
        fallback={nativeList}
      />
    ),
  );
}

/** 核准申請對應的門市：只依 tenant＋location（或門市回報的申請編號）配對，不用 tenant 猜。 */
function ApprovedApplicationLocations({
  application,
  workspaces,
  listKnown,
  canManage,
  onNavigate,
}: {
  application: { tenantId: string; applicationId: string; locationId?: string };
  workspaces: Array<NuniMerchantWorkspace & { applicationId?: string }>;
  listKnown: boolean;
  canManage: (workspace: NuniMerchantWorkspace) => boolean;
  onNavigate: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const match = matchMerchantApplicationWorkspaces(application, workspaces);
  return (
    <div className={styles.stack}>
      <p>店家已核准。選擇這筆申請的已授權門市，繼續設定菜單與營運資訊。</p>
      {match.kind === 'matched' ? (
        match.workspaces.filter(canManage).map((workspace) => (
          <Link
            className="btn"
            key={workspaceKey(workspace)}
            href={merchantWorkspaceHref({
              tenantId: workspace.tenantId,
              locationId: workspace.locationId,
            })}
            onClick={onNavigate}
          >
            {workspace.activated ? '前往管理門市' : '前往開店設定'}：{workspace.locationName}
          </Link>
        ))
      ) : !listKnown ? null : match.kind === 'not-listed' ? (
        <p>這筆申請的門市尚未出現在清單，請重新載入；若仍未出現，請聯絡受理單位。</p>
      ) : (
        <p>
          無法確認這筆申請對應哪一間門市。請在「已授權門市」依門市名稱選擇；找不到時請聯絡受理單位。
        </p>
      )}
    </div>
  );
}
