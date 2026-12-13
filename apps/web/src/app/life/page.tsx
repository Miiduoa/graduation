'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import styles from './campus.module.css';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton, type SupplementalService } from '@/components/ServiceDirectory';
import {
  CAMPUS_HOME_NAMES,
  CAMPUS_HOME_SECTIONS,
  CampusServiceList,
  searchCampusHome,
} from '@/components/campus/CampusServiceList';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';
import { campusEntries } from './services/catalog';

const campusEntryCount = CAMPUS_HOME_SECTIONS.reduce((total, section) => total + section.services.length, 0);

/**
 * 校園分頁（Figma M20）：一個搜尋，下面是「生活」和「校務」兩組入口。
 * 搜尋同時找共用服務目錄、這一頁自己的入口（含舊名稱）和完整校園目錄（/life/services），
 * 結果用這一頁的名稱；只有搜尋中才顯示筆數。
 */
function campusSearchExtras(schoolId: string | null, query: string): SupplementalService[] {
  return [
    // 全部服務是目錄頁本身，共用服務清單裡沒有它，所以這裡標明免登入。
    ...searchCampusHome(query).map((service) => ({
      name: service.name,
      href: service.href,
      access: service.href === '/life/services' ? ('public' as const) : undefined,
    })),
    ...campusEntries(schoolId, undefined, query).map((entry) => ({ name: entry.name, href: entry.path })),
  ];
}

function CampusDirectory({ school }: { school: string | null | undefined }) {
  const scope = useCampusNavigationSearch(useSearchParams());
  const params = new URLSearchParams(scope);
  const schoolId = params.get('campus') || params.get('schoolId');
  return (
    <ServiceDirectory
      journey="life"
      idleContent={(onVisit) => <CampusServiceList scope={scope} onVisit={onVisit} />}
      idleCount={campusEntryCount}
      supplementalResults={(query) => campusSearchExtras(schoolId, query)}
      serviceNames={CAMPUS_HOME_NAMES}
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
