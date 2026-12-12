'use client';

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { findSchoolById, findSchoolsByCode, normalizeSchoolCode } from '@campus/shared/src/schools';
import {
  discardActiveCampusDrafts,
  hasCampusDraftActivity,
} from './CampusDraftProvider';
import { ConfirmModal } from './ui/Modal';

export type BrowseSchool = {
  id: string;
  name: string;
  shortName?: string;
  code?: string;
  aliases?: readonly string[];
  domains?: readonly string[];
  status?: 'open' | 'not-open';
};

export type SelectedSchoolProviderProps = {
  ownerKey: string | null;
  identityReady?: boolean;
  accountSchoolId?: string | null;
  accountSchoolPending?: boolean;
  loading: boolean;
  schools: readonly BrowseSchool[];
  catalogStatus: 'loading' | 'ready' | 'error';
  catalogError?: string;
  onRetryCatalog?: () => void;
  children: ReactNode;
};

type SelectionContext = {
  schools: readonly BrowseSchool[];
  selectedSchool: BrowseSchool | null;
  selectedSchoolId: string | null;
  selectSchool: (id: string | null) => void;
  loading: boolean;
  catalogStatus: SelectedSchoolProviderProps['catalogStatus'];
  catalogError?: string;
  onRetryCatalog?: () => void;
  selectionError: string | null;
  /** Explicit URL/code asked for a campus that is not in the live directory. */
  requestedUnavailable: boolean;
};

/**
 * Resolve browsing campus from the URL, then saved preference.
 * Precedence: campus (incl. all) > schoolId > unique legacy school code > preference.
 * Live catalog membership is required; bundled codes only map a unique id.
 */
export function resolveBrowseQuerySchoolId(
  catalog: readonly BrowseSchool[],
  query: { campus?: string | null; schoolId?: string | null; school?: string | null },
  savedSchoolId: string | null,
): string | null {
  const campus = query.campus?.trim();
  if (campus === 'all') return null;
  if (campus) return campus;

  const schoolId = query.schoolId?.trim();
  if (schoolId === 'all') return null;
  if (schoolId) return schoolId;

  const code = normalizeSchoolCode(query.school);
  if (code) {
    const live = catalog.filter(
      (school) => normalizeSchoolCode(school.code) === code || school.id.toUpperCase() === code,
    );
    if (live.length === 1) return live[0].id;
    if (live.length > 1) return `__ambiguous__:${code}`;

    const bundled = findSchoolsByCode(code);
    if (bundled.length === 1) return bundled[0].id;
    // Ambiguous or unknown explicit codes must not fall through to a saved preference.
    return `__unresolved__:${code}`;
  }

  return savedSchoolId;
}

const SelectedSchoolContext = createContext<SelectionContext | null>(null);

export function schoolPreferenceKey(ownerKey: string | null) {
  return `campus.browse-school.v1:${ownerKey === null ? 'guest' : `account:${encodeURIComponent(ownerKey)}`}`;
}

function storedSelection(value: string | null): string | null | undefined {
  if (!value) return undefined;
  try {
    const stored: unknown = JSON.parse(value);
    if (stored && typeof stored === 'object' && 'schoolId' in stored) {
      if (stored.schoolId === null || typeof stored.schoolId === 'string') return stored.schoolId;
    }
  } catch {
    // Invalid or old browser preferences do not establish a school selection.
  }
  return undefined;
}

export function SelectedSchoolProvider({
  ownerKey,
  identityReady = true,
  accountSchoolId,
  accountSchoolPending = false,
  loading,
  schools,
  catalogStatus,
  catalogError,
  onRetryCatalog,
  children,
}: SelectedSchoolProviderProps) {
  const pathname = usePathname() || '/';
  const params = useSearchParams();
  const router = useRouter();
  const storageKey = schoolPreferenceKey(ownerKey);
  const scope = useMemo(() => ({ storageKey, loading }), [storageKey, loading]);
  const activeScope = useRef<typeof scope | null>(null);
  const pendingDetailSchool = useRef<{
    storageKey: string;
    id: string | null;
    from: string;
    to: string;
    detailParam?: string;
  } | null>(null);
  const [preference, setPreference] = useState<{
    scope: typeof scope;
    schoolId: string | null | undefined;
    storageError: string | null;
  } | null>(null);
  // Hide previous identity state immediately without remounting page content or losing drafts.
  const currentPreference = preference?.scope === scope ? preference : null;
  const hydrated = currentPreference !== null;
  const savedSchoolId = currentPreference?.schoolId;
  const storageError = currentPreference?.storageError ?? null;

  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => {
      activeScope.current = null;
    };
  }, [scope]);

  useEffect(() => {
    if (!loading) {
      let schoolId: string | null | undefined;
      let storageError: string | null = null;
      try {
        schoolId = storedSelection(localStorage.getItem(storageKey));
      } catch {
        storageError = '此瀏覽器無法儲存校園偏好，仍可使用網址切換校園。';
      }
      // Read this browser-only preference after hydration so server markup stays account-neutral.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPreference({ scope, schoolId, storageError });
    }
    const changed = (event: StorageEvent) => {
      if (!loading && (event.key === storageKey || event.key === null)) {
        const schoolId = storedSelection(event.newValue);
        setPreference((current) =>
          current?.scope === scope
            ? { ...current, schoolId }
            : current,
        );
      }
    };
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('storage', changed);
    };
  }, [loading, storageKey, scope]);

  const catalog = useMemo(() => {
    const seen = new Set<string>();
    return schools.filter((school) => {
      if (!school.id || !school.name || school.id === 'all' || seen.has(school.id)) return false;
      seen.add(school.id);
      return true;
    });
  }, [schools]);
  const requestedId = resolveBrowseQuerySchoolId(
    catalog,
    {
      campus: params?.get('campus'),
      schoolId: params?.get('schoolId'),
      school: params?.get('school'),
    },
    // 帳號學校僅作為公開瀏覽預設，仍須存在於目前目錄。
    savedSchoolId !== undefined
      ? savedSchoolId
      : (catalog.find((school) => school.id === accountSchoolId)?.id ?? null),
  );
  const hasQuerySelection = Boolean(
    params?.get('campus')?.trim() || params?.get('schoolId')?.trim() || normalizeSchoolCode(params?.get('school')),
  );
  // 偏好先完成 hydration；只有缺少網址與偏好時才等待帳號瀏覽預設。
  const selectionLoading = loading || !hydrated ||
    (accountSchoolPending && !hasQuerySelection && savedSchoolId === undefined);
  const ready = !selectionLoading && catalogStatus === 'ready';
  const selectedSchool = ready
    ? (catalog.find((school) => school.id === requestedId) ?? null)
    : null;
  const unavailable = ready && requestedId !== null && selectedSchool === null;
  const [pendingSchoolId, setPendingSchoolId] = useState<string | null | undefined>(undefined);
  const confirmationScope = useMemo(() => ({ scope, identityReady }), [scope, identityReady]);
  const [pendingScope, setPendingScope] = useState(confirmationScope);
  if (pendingScope !== confirmationScope) {
    setPendingScope(confirmationScope);
    setPendingSchoolId(undefined);
  }
  const pendingSwitch = pendingScope === confirmationScope && pendingSchoolId !== undefined;

  useEffect(() => {
    const pending = pendingDetailSchool.current;
    if (!pending) return;
    if (!identityReady || pending.storageKey !== storageKey || (pathname !== pending.from && pathname !== pending.to)) {
      pendingDetailSchool.current = null;
      return;
    }
    if (pathname !== pending.to || !ready || unavailable || requestedId !== pending.id ||
        (pending.detailParam && params?.has(pending.detailParam))) return;
    pendingDetailSchool.current = null;
    let storageError: string | null = null;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ schoolId: pending.id }));
    } catch {
      storageError = '此瀏覽器無法儲存校園偏好，仍可使用網址切換校園。';
    }
    // Keep the old campus and detail together until the router opens the new campus directory.
    setPreference({ scope, schoolId: pending.id, storageError });
  }, [identityReady, params, pathname, ready, requestedId, scope, storageKey, unavailable]);

  function canCommitSchool(id: string | null) {
    return (
      activeScope.current === scope &&
      ready &&
      (id === null || catalog.some((school) => school.id === id))
    );
  }

  function commitSchool(id: string | null): boolean {
    if (!canCommitSchool(id)) return false;
    setPendingSchoolId(undefined);
    const leaveEventDetail =
      /^\/events\/[^/]+\/?$/.test(pathname) &&
      ((selectedSchool?.id ?? null) !== id || unavailable);
    const next = new URLSearchParams(leaveEventDetail ? undefined : params?.toString());
    const itemParam = pathname === '/life/services' ? 'pickup' :
      pathname === '/map/accessibility' ? 'facility' : undefined;
    const leaveItemDetail = itemParam !== undefined && next.has(itemParam);
    if (leaveItemDetail) next.delete(itemParam);
    if (pathname === '/map' && selectedSchool?.id !== id) {
      next.delete('route');
      next.delete('focus');
      next.delete('query');
      next.delete('q');
      next.delete('room');
    }
    if (id) {
      next.set('schoolId', id);
      next.set('campus', id);
      const code = catalog.find((school) => school.id === id)?.code || findSchoolById(id)?.code;
      if (code) next.set('school', code);
      else next.delete('school');
    } else {
      next.delete('schoolId');
      next.delete('school');
      next.set('campus', 'all');
    }
    const targetPath = leaveEventDetail ? '/events' : pathname;
    const fragment = leaveEventDetail || leaveItemDetail ? '' : window.location.hash;
    if (leaveEventDetail || leaveItemDetail) {
      pendingDetailSchool.current = { storageKey, id, from: pathname, to: targetPath, detailParam: itemParam };
    } else {
      pendingDetailSchool.current = null;
      let storageError: string | null = null;
      try {
        localStorage.setItem(storageKey, JSON.stringify({ schoolId: id }));
      } catch {
        storageError = '此瀏覽器無法儲存校園偏好，仍可使用網址切換校園。';
      }
      setPreference({ scope, schoolId: id, storageError });
    }
    router.replace(`${targetPath}?${next.toString()}${fragment}`, { scroll: false });
    return true;
  }

  function selectSchool(id: string | null) {
    // An unresolved URL/preference also has selectedSchool=null, but it is not an
    // intentional all-campus selection. Let an explicit choice clear that request.
    const changesDraftScope = id !== (selectedSchool?.id ?? null);
    if (!canCommitSchool(id) || (!changesDraftScope && !unavailable)) return;
    // Clearing an unavailable request to all campuses keeps the existing null
    // draft scope. Only a real scope change should offer to discard its draft.
    if (changesDraftScope && hasCampusDraftActivity()) {
      setPendingSchoolId(id);
      return;
    }
    commitSchool(id);
  }

  return (
    <SelectedSchoolContext.Provider
      value={{
        schools: catalog,
        selectedSchool,
        selectedSchoolId: selectedSchool?.id ?? null,
        selectSchool,
        loading: selectionLoading,
        catalogStatus,
        catalogError,
        onRetryCatalog,
        selectionError: unavailable ? '先前選擇的校園不在目前目錄，請重新選擇。' : storageError,
        requestedUnavailable: unavailable,
      }}
    >
      {children}
      <ConfirmModal
        isOpen={pendingSwitch}
        onClose={() => setPendingSchoolId(undefined)}
        onConfirm={() => {
          if (pendingScope !== confirmationScope || pendingSchoolId === undefined) return;
          if (
            pendingSchoolId !== null &&
            !catalog.some((school) => school.id === pendingSchoolId)
          ) {
            setPendingSchoolId(undefined);
            return;
          }
          // 先確認可換校再捨棄草稿；無法 commit 時關閉確認、草稿保留。
          if (!canCommitSchool(pendingSchoolId)) {
            setPendingSchoolId(undefined);
            return;
          }
          discardActiveCampusDrafts();
          commitSchool(pendingSchoolId);
        }}
        title="切換校園？"
        message="目前校園還有未送出的草稿。保留在原校可繼續編輯；捨棄後才會切換到新校園，草稿不會帶到另一所學校。"
        confirmText="捨棄草稿並切換"
        cancelText="保留在原校"
        variant="warning"
      />
    </SelectedSchoolContext.Provider>
  );
}

export function useSelectedSchool() {
  const context = useContext(SelectedSchoolContext);
  if (!context) throw new Error('useSelectedSchool must be used within SelectedSchoolProvider');
  return context;
}

/** 沒有 SelectedSchoolProvider 時回傳 null（例如單獨測試頁面）。 */
export function useOptionalSelectedSchool() {
  return useContext(SelectedSchoolContext);
}
