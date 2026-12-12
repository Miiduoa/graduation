'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { useNuniSession } from '@/features/nuni/Session';
import { adminLoginHref, currentPageReturnPath } from '@/features/platform/constants';
import {
  navGroups,
  readAdminLocation,
  sectionMeta,
  tryParseAdminHash,
  writeAdminLocation,
  type AdminLocation,
  type SchoolLifecycleFilter,
} from './adminNav';
import { AdminAudit } from './AdminAudit';
import { AdminBoards } from './AdminBoards';
import { AdminOverview } from './AdminOverview';
import { AdminSchoolReviewResult } from './AdminSchoolReviewResult';
import { AdminReports } from './AdminReports';
import { AdminSchoolReview } from './AdminSchoolReview';
import { AdminSchools } from './AdminSchools';
import { SCHOOL_ADMIN_PATH } from './AdminSchoolPeople';
import { AdminHeader } from './AdminHeader';
import { AdminMerchants } from './AdminMerchants';
import { merchantProgramLoader } from './AdminMerchantGuide';
import { AdminStoreStaff } from './AdminStoreStaff';
import { AdminMerchantReview } from './AdminMerchantReview';
import { AdminAffiliationReview } from './AdminAffiliationReview';
import { OpsCapabilitiesContext } from './capabilities';
import { useAdminResource } from './hooks';
import { NO_CAPABILITIES, parseCapabilitySet } from './operationsApi';
import common from '@/app/servicePages.module.css';
import styles from './Admin.module.css';
import desk from './ManagementDesk.module.css';

export function AdminWorkspace() {
  const auth = useNuniSession();
  return (
    <div
      onClickCapture={(event) => {
        if (
          auth.session?.isPlatformOperator &&
          (event.target as Element).closest?.('a[href="#page-content"]')
        ) {
          event.preventDefault();
          document.getElementById('page-content')?.focus();
        }
      }}
    >
      <SiteShell
        header={<AdminHeader />}
        title={auth.session?.isPlatformOperator ? undefined : '平台管理'}
      >
        {auth.session?.isPlatformOperator ? (
          <Workspace
            key={`${auth.session.platformAccountId}:${auth.session.context}`}
            context={auth.session.context}
            suspended={auth.loading || auth.pendingLogout}
          />
        ) : auth.loading ? (
          <p role="status" className={common.loading}>
            正在確認管理權限…
          </p>
        ) : (
          <section className={`${common.stateCard} ${styles.gateCard}`}>
            <p className={styles.eyebrow}>平台管理員</p>
            <h2>{auth.session ? '沒有管理權限' : '請先登入管理員帳號'}</h2>
            <p>
              {auth.error ||
                (auth.session
                  ? '這個帳號不是平台管理員。如果你是學校管理員，請改到學校管理頁。'
                  : '登入後會確認你的平台管理權限。')}
            </p>
            <div className={common.actions}>
              <Link className={styles.link} href={adminLoginHref(currentPageReturnPath('/admin'))}>
                前往管理員登入
              </Link>
              {auth.session && (
                <Link className={styles.link} href={SCHOOL_ADMIN_PATH}>
                  前往學校管理頁
                </Link>
              )}
              {auth.error && <Button onClick={() => void auth.refresh()}>重新確認</Button>}
            </div>
          </section>
        )}
      </SiteShell>
    </div>
  );
}

function Workspace({ context, suspended }: { context: string; suspended: boolean }) {
  const [location, setLocation] = useState<AdminLocation>(readAdminLocation);
  const [menuOpen, setMenuOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousSection = useRef(location.section);
  const locationRef = useRef(location);
  const draftRef = useRef<{ tenantId: string | null; dirty: boolean }>({
    tenantId: null,
    dirty: false,
  });
  useLayoutEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    writeAdminLocation(locationRef.current, 'replace');
    const sync = () => {
      const parsed =
        window.location.pathname !== '/admin'
          ? readAdminLocation()
          : tryParseAdminHash(window.location.hash);
      if (parsed) {
        if (
          draftRef.current.dirty &&
          (parsed.section !== locationRef.current.section ||
            parsed.schoolId !== locationRef.current.schoolId ||
            parsed.reviewId !== locationRef.current.reviewId ||
            parsed.reportId !== locationRef.current.reportId ||
            parsed.schoolsCreate !== locationRef.current.schoolsCreate ||
            parsed.boardsCreate !== locationRef.current.boardsCreate)
        ) {
          if (!window.confirm('目前有尚未儲存或送出的內容。確定要離開並捨棄變更嗎？')) {
            writeAdminLocation(locationRef.current, 'replace');
            return;
          }
          draftRef.current = { tenantId: null, dirty: false };
        }
        locationRef.current = parsed;
        setLocation(parsed);
        setMenuOpen(false);
        writeAdminLocation(parsed, 'replace');
        return;
      }
      // Skip-link / content anchors must not wipe the workbench location.
      writeAdminLocation(locationRef.current, 'replace');
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  useEffect(() => {
    if (previousSection.current !== location.section) {
      previousSection.current = location.section;
      headingRef.current?.focus();
    }
  }, [location.section]);

  useEffect(() => {
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      if (!draftRef.current.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const guardLink = (event: MouseEvent) => {
      if (
        !draftRef.current.dirty ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (event.target as Element).closest?.('a[href]');
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.hasAttribute('download') ||
        (anchor.target && anchor.target !== '_self') ||
        anchor.getAttribute('href') === '#page-content' ||
        anchor.href === window.location.href
      )
        return;
      if (!window.confirm('目前有尚未儲存或送出的內容。確定要離開並捨棄變更嗎？')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        draftRef.current = { tenantId: null, dirty: false };
      }
    };
    window.addEventListener('beforeunload', preventAccidentalExit);
    document.addEventListener('click', guardLink, true);
    return () => {
      window.removeEventListener('beforeunload', preventAccidentalExit);
      document.removeEventListener('click', guardLink, true);
    };
  }, []);

  const go = useCallback((patch: Partial<AdminLocation>, mode: 'push' | 'replace' = 'push') => {
    const previousLocation = locationRef.current;
    if (
      draftRef.current.dirty &&
      ((patch.section !== undefined && patch.section !== previousLocation.section) ||
        (patch.schoolId !== undefined && patch.schoolId !== previousLocation.schoolId) ||
        (patch.reviewId !== undefined && patch.reviewId !== previousLocation.reviewId) ||
        (patch.reportId !== undefined && patch.reportId !== previousLocation.reportId) ||
        (patch.schoolsCreate !== undefined &&
          patch.schoolsCreate !== previousLocation.schoolsCreate) ||
        (patch.boardsCreate !== undefined && patch.boardsCreate !== previousLocation.boardsCreate))
    ) {
      if (!window.confirm('目前有尚未儲存或送出的內容。確定要離開並捨棄變更嗎？')) return false;
      draftRef.current = { tenantId: null, dirty: false };
    }
    const previous = previousLocation;
    const next: AdminLocation = {
      ...previous,
      ...patch,
      overviewCompleted:
        patch.overviewCompleted ??
        ((patch.section ?? previous.section) === previous.section && previous.overviewCompleted),
      schoolId:
        patch.schoolId !== undefined
          ? patch.schoolId
          : patch.section && patch.section !== 'schools'
            ? null
            : previous.schoolId,
      schoolsCreate:
        (patch.section && patch.section !== 'schools') || patch.schoolId
          ? false
          : patch.schoolsCreate !== undefined
            ? patch.schoolsCreate
            : previous.schoolsCreate,
      reportId:
        patch.section && patch.section !== 'reports'
          ? null
          : patch.reportId !== undefined
            ? patch.reportId
            : previous.reportId,
      reviewId:
        patch.section && patch.section !== previous.section
          ? (patch.reviewId ?? null)
          : patch.reviewId !== undefined
            ? patch.reviewId
            : previous.reviewId,
      boardsCreate:
        patch.section && patch.section !== 'boards'
          ? false
          : patch.boardsCreate !== undefined
            ? patch.boardsCreate
            : previous.boardsCreate,
    };
    locationRef.current = next;
    setLocation(next);
    writeAdminLocation(next, mode);
    setMenuOpen(false);
    return true;
  }, []);

  const loadMerchantPrograms = useMemo(() => merchantProgramLoader(context), [context]);
  // Newer operations appear only when the deployed API says it has them.
  const capabilities =
    useAdminResource('capabilities', context, parseCapabilitySet, !suspended).value ??
    NO_CAPABILITIES;
  const onContentDraftChange = useCallback((dirty: boolean) => {
    draftRef.current = { tenantId: null, dirty };
  }, []);
  const onSchoolDraftChange = useCallback((tenantId: string, dirty: boolean) => {
    draftRef.current = { tenantId, dirty };
  }, []);

  const meta = sectionMeta[location.section];

  return (
    <OpsCapabilitiesContext.Provider value={capabilities}>
      {suspended && (
        <p role="status" className={common.loading}>
          正在重新確認管理權限…
        </p>
      )}
      {/* Unstyled wrapper: author CSS on .workbench must not override [hidden]. */}
      <div hidden={suspended}>
        <div className={styles.workbench}>
          <aside className={styles.sidebar}>
            <div className={styles.brandBlock}>
              <p className={styles.sidebarTitle}>平台營運</p>
              <p className={styles.muted}>已使用平台管理員帳號登入</p>
            </div>
            <button
              type="button"
              className={styles.mobileMenuToggle}
              aria-expanded={menuOpen}
              aria-controls="admin-navigation"
              onClick={() => setMenuOpen((value) => !value)}
            >
              <span>管理選單</span>
              <span>
                {meta.label} <span aria-hidden="true">{menuOpen ? '−' : '+'}</span>
              </span>
            </button>
            <nav
              id="admin-navigation"
              className={`${styles.sideNav} ${menuOpen ? styles.menuOpen : ''}`}
              aria-label="平台管理項目"
            >
              {navGroups.map((group) => (
                <div className={styles.navGroup} key={group.label}>
                  <p className={styles.navGroupLabel}>{group.label}</p>
                  {group.sections.map((section) => (
                    <button
                      type="button"
                      className={styles.navItem}
                      key={section}
                      aria-pressed={location.section === section}
                      aria-current={location.section === section ? 'page' : undefined}
                      onClick={() =>
                        go({
                          section,
                          schoolId: null,
                          schoolsCreate: false,
                          reportId: null,
                          reviewId: null,
                          boardsCreate: false,
                        })
                      }
                    >
                      {sectionMeta[section].label}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </aside>

          <div className={styles.workspace}>
            {location.section === 'overview' ? (
              <header className={desk.header}>
                <h1 ref={headingRef} tabIndex={-1}>
                  平台管理
                </h1>
                <Button
                  variant="primary"
                  aria-controls="platform-review"
                  onClick={() => document.getElementById('platform-review')?.focus()}
                >
                  查看審核佇列
                </Button>
              </header>
            ) : (
              <header className={styles.workspaceHeader}>
                <div className={styles.sectionIntro}>
                  <div className={styles.breadcrumb}>
                    <span className={styles.eyebrow}>平台管理 / {meta.label}</span>
                    <button
                      type="button"
                      className={styles.linkButton}
                      onClick={() => go({ section: 'overview' })}
                    >
                      回工作總覽
                    </button>
                  </div>
                  <h1 ref={headingRef} tabIndex={-1} className={styles.workspaceTitle}>
                    {meta.heading}
                  </h1>
                </div>
                {meta.description ? <p className={styles.sectionDescription}>{meta.description}</p> : null}
              </header>
            )}

            {location.section === 'overview' ? (
              <AdminOverview
                context={context}
                suspended={suspended}
                completedView={location.overviewCompleted}
                onNavigate={(section, patch) => go({ section, ...patch })}
              />
            ) : location.section === 'school-review' && location.reviewId?.startsWith('result:') ? (
              <AdminSchoolReviewResult
                applicationId={location.reviewId.slice('result:'.length)}
                context={context}
                suspended={suspended}
                onBack={() => go({ section: 'overview', overviewCompleted: true })}
                onManageSchool={(schoolId) =>
                  go({ section: 'schools', schoolId, schoolQuery: '', schoolLifecycle: 'all' })
                }
              />
            ) : location.section === 'school-review' ? (
              <AdminSchoolReview
                context={context}
                suspended={suspended}
                onDraftChange={onContentDraftChange}
                selectedId={location.reviewId}
                onSelect={(reviewId) => go({ section: 'school-review', reviewId })}
                onAddSchool={() => go({ section: 'schools', schoolId: null, schoolsCreate: true })}
                onManageSchool={(schoolId) =>
                  go({ section: 'schools', schoolId, schoolQuery: '', schoolLifecycle: 'all' })
                }
              />
            ) : location.section === 'schools' ? (
              <AdminSchools
                context={context}
                suspended={suspended}
                selectedId={location.schoolId}
                search={location.schoolQuery}
                lifecycle={location.schoolLifecycle}
                creating={location.schoolsCreate}
                onCreate={(schoolsCreate) => go({ section: 'schools', schoolsCreate })}
                onCreated={(schoolId) =>
                  go({
                    section: 'schools',
                    schoolId,
                    schoolsCreate: false,
                    schoolQuery: '',
                    schoolLifecycle: 'all',
                  })
                }
                onSelect={(schoolId) => go({ section: 'schools', schoolId })}
                onReview={(reviewId) => go({ section: 'school-review', reviewId })}
                onAudit={(auditTenantId, auditSchoolName) =>
                  go({ section: 'audit', auditTenantId, auditSchoolName, auditQuery: '' })
                }
                onDraftChange={onSchoolDraftChange}
                onSearch={(schoolQuery) =>
                  go({ section: 'schools', schoolQuery, schoolId: null }, 'replace')
                }
                onLifecycle={(schoolLifecycle: SchoolLifecycleFilter) =>
                  go({ section: 'schools', schoolLifecycle }, 'replace')
                }
              />
            ) : location.section === 'merchants' ? (
              !suspended && (
                <AdminMerchantReview
                  context={context}
                  suspended={suspended}
                  onDraftChange={onContentDraftChange}
                  selectedId={location.reviewId}
                  onSelect={(reviewId) => go({ section: 'merchants', reviewId })}
                  onDirectory={() => go({ section: 'merchant-directory' })}
                  onSchools={() => go({ section: 'schools', schoolId: null })}
                  loadPrograms={loadMerchantPrograms}
                />
              )
            ) : location.section === 'merchant-directory' ? (
              <AdminMerchants
                context={context}
                suspended={suspended}
                onReview={() => go({ section: 'merchants', reviewId: null })}
                onSchool={(schoolId) =>
                  go({ section: 'schools', schoolId, schoolQuery: '', schoolLifecycle: 'all' })
                }
              />
            ) : location.section === 'store-staff' ? (
              <AdminStoreStaff context={context} suspended={suspended} />
            ) : location.section === 'affiliation' ? (
              !suspended && (
                <AdminAffiliationReview
                  context={context}
                  suspended={suspended}
                  onDraftChange={onContentDraftChange}
                  selectedId={location.reviewId}
                  onSelect={(reviewId) => go({ section: 'affiliation', reviewId })}
                />
              )
            ) : location.section === 'boards' ? (
              <AdminBoards
                context={context}
                suspended={suspended}
                creating={location.boardsCreate}
                onDraftChange={onContentDraftChange}
                onCreating={(boardsCreate) => go({ section: 'boards', boardsCreate })}
              />
            ) : location.section === 'reports' ? (
              <AdminReports
                context={context}
                suspended={suspended}
                selectedId={location.reportId}
                state={location.reportState}
                onDraftChange={onContentDraftChange}
                onSelect={(reportId) => go({ section: 'reports', reportId })}
                onState={(reportState) =>
                  go({ section: 'reports', reportState, reportId: null }, 'replace')
                }
              />
            ) : (
              <AdminAudit
                context={context}
                suspended={suspended}
                query={location.auditQuery}
                tenantId={location.auditTenantId}
                schoolName={location.auditSchoolName}
                onClearSchool={() => go({ auditTenantId: '', auditSchoolName: '' }, 'replace')}
                onQuery={(auditQuery) => go({ section: 'audit', auditQuery }, 'replace')}
              />
            )}
          </div>
        </div>
      </div>
    </OpsCapabilitiesContext.Provider>
  );
}
