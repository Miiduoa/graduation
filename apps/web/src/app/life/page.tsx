'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import styles from './campus.module.css';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton } from '@/components/ServiceDirectory';
import { CampusServiceGrid } from '@/components/campus/CampusServiceGrid';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';

/** 校園分頁（Figma M26）：搜尋與 10 個服務方塊；搜尋時改列完整目錄的相符項目。 */
function CampusDirectory({ school }: { school: string | null | undefined }) {
  const scope = useCampusNavigationSearch(useSearchParams());
  return (
    <ServiceDirectory journey="life" idleContent={<CampusServiceGrid scope={scope} />}>
      {school && <p className={styles.school}><CampusIcon name="map" size={20} />{school}</p>}
    </ServiceDirectory>
  );
}

export default function LifePage() {
  const selection = useOptionalSelectedSchool();
  const school = selection?.catalogStatus === 'ready' && !selection.loading
    ? selection.selectedSchool?.name
    : null;
  return (
    <SiteShell title="校園">
      <Suspense fallback={<ServiceDirectorySkeleton label="正在載入校園服務…" />}>
        <CampusDirectory school={school} />
      </Suspense>
    </SiteShell>
  );
}
