'use client';

/**
 * 切換工作 (Figma M49, narrow widths): the current personal space, then every space the
 * signed-in session has confirmed a role for. Desktop also offers the sidebar switcher.
 * Each destination still checks the role on its own.
 */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useNuniSession } from '@/features/nuni/Session';
import { StatusView } from '@/components/ui/StatusView';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import { SectionHeading } from '@/components/ui/Headings';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { buttonClassName } from '@/components/ui/Button';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { workspaceChoices, WORKSPACE_LABELS } from '@/lib/desktopWorkspaces';
import styles from './workspaces.module.css';

export default function WorkspacesPage() {
  const { user, loading } = useAuth();
  const nuni = useNuniSession();
  const selection = useOptionalSelectedSchool();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const platformReady = !nuni.loading && !nuni.pendingLogout && !nuni.error && !!nuni.session;
  const choices = workspaceChoices({
    current: 'student',
    hasSchoolRole: platformReady && !!nuni.session?.schoolRoles?.length,
    isPlatformOperator: platformReady && !!nuni.session?.isPlatformOperator,
  }).filter((choice) => choice.id !== 'student');
  const schoolName = selection?.selectedSchool?.name;

  return (
    <SiteShell title="切換工作">
      <div className={styles.page}>
        <SummaryCard titleAccessory={<StatusPill label="目前使用" tone="brand" icon={false} />}>
          <p className={styles.name}>{WORKSPACE_LABELS.student}</p>
          {schoolName ? <p className={styles.school}>{schoolName}</p> : null}
          <Link
            className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
            href={href('/')}
          >
            回到今天
          </Link>
        </SummaryCard>
        {loading || nuni.loading ? (
          <StatusView kind="loading" size="inline" title="正在確認工作身分" />
        ) : nuni.error ? (
          <StatusView
            kind="error"
            size="inline"
            title="目前無法核對工作身分"
            retryLabel="重新核對"
            onRetry={() => void nuni.refresh()}
          />
        ) : choices.length ? (
          <section aria-labelledby="workspace-list-title" className={styles.page}>
            <SectionHeading id="workspace-list-title" title="工作區" />
            <EntryGroup label="工作區">
              {choices.map((choice) => (
                <EntryRow
                  key={choice.id}
                  href={href(choice.href)}
                  name={choice.label}
                  icon={<CampusIcon name="services" />}
                />
              ))}
            </EntryGroup>
          </section>
        ) : !user && !platformReady ? (
          <StatusView
            kind="unavailable"
            size="inline"
            title="登入後才能切換工作"
            action={{ label: '登入', href: href('/login?returnUrl=%2Fme%2Fworkspaces') }}
          />
        ) : null}
      </div>
    </SiteShell>
  );
}
