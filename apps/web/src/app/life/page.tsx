'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import styles from './campus.module.css';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton } from '@/components/ServiceDirectory';
import { CAMPUS_HOME_SECTIONS, CampusServiceList } from '@/components/campus/CampusServiceList';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';
import { campusEntries } from './services/catalog';

const campusEntryCount = CAMPUS_HOME_SECTIONS.reduce((total, section) => total + section.services.length, 0);

/**
 * 校園分頁（Figma M20）：一個搜尋，下面是「生活」和「校務」兩組入口。
 * 搜尋同時找共用服務目錄和完整校園目錄（/life/services），只有搜尋中才顯示筆數。
 */
function CampusDirectory({ school }: { school: string | null | undefined }) {
  const scope = useCampusNavigationSearch(useSearchParams());
  const params = new URLSearchParams(scope);
  const schoolId = params.get('campus') || params.get('schoolId');
  return (
    <ServiceDirectory
      journey="life"
      idleContent={<CampusServiceList scope={scope} />}
      idleCount={campusEntryCount}
      supplementalResults={(query) =>
        campusEntries(schoolId, undefined, query).map((entry) => ({ name: entry.name, href: entry.path }))
      }
    >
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
