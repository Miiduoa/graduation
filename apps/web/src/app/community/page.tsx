'use client';

/**
 * /community: the campus feed now lives in 交流 (`/connect?tab=campus`).
 * Secondary community areas (看板, 限時與打卡, 學習夥伴) keep their `?tab=` links.
 */
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CommunityAccess } from './_components/CommunityAccess';
import { BoardsTab } from './_components/BoardsTab';
import { RealtimeTab } from './_components/RealtimeTab';
import { StudyBuddyTab } from './_components/StudyBuddyTab';
import { SiteShell } from '@/components/SiteShell';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import styles from './community.module.css';

type SecondaryTab = 'boards' | 'realtime' | 'buddy';

const SECONDARY: Record<SecondaryTab, string> = {
  boards: '校園看板',
  realtime: '限時與打卡',
  buddy: '學習夥伴',
};

function secondaryTabFor(value: string | null | undefined): SecondaryTab | null {
  return value && Object.hasOwn(SECONDARY, value) ? (value as SecondaryTab) : null;
}

/** `/connect?tab=campus` keeping the campus scope of the original link. */
function connectFeedHref(search: string): string {
  const next = new URLSearchParams(search);
  next.delete('tab');
  next.set('tab', 'campus');
  return `/connect?${next.toString()}`;
}

export default function CommunityPage() {
  const searchParams = useSearchParams();
  const tab = secondaryTabFor(searchParams?.get('tab'));
  if (!tab) return <RedirectToConnect search={searchParams?.toString() ?? ''} />;
  return <CommunitySecondary tab={tab} />;
}

function RedirectToConnect({ search }: { search: string }) {
  const router = useRouter();
  const target = connectFeedHref(search);
  useEffect(() => {
    router.replace(target);
  }, [router, target]);
  return (
    <SiteShell title="交流">
      <p role="status">
        正在前往 <Link href={target}>交流</Link>…
      </p>
    </SiteShell>
  );
}

function CommunitySecondary({ tab }: { tab: SecondaryTab }) {
  const { schoolId, schoolName, schoolSearch, ready, requiresSchoolSelection } =
    useBrowsingSchoolPageContext();
  return (
    <SiteShell title={SECONDARY[tab]} schoolName={ready ? schoolName : undefined}>
      {ready ? (
        <CommunityAccess>
          <div className={styles.content} key={schoolId}>
            {tab === 'boards' && <BoardsTab schoolId={schoolId} schoolSearch={schoolSearch} />}
            {tab === 'realtime' && <RealtimeTab schoolId={schoolId} />}
            {tab === 'buddy' && <StudyBuddyTab schoolId={schoolId} />}
          </div>
        </CommunityAccess>
      ) : (
        <>
          {requiresSchoolSelection && (
            <section className={styles.status}>
              <Link className="btn primary" href="/social?campus=all">
                前往公開交流
              </Link>
            </section>
          )}
          <SchoolScopePlaceholder />
        </>
      )}
    </SiteShell>
  );
}
