'use client';

import { Suspense } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import styles from './campus.module.css';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton } from '@/components/ServiceDirectory';

export default function LifePage() {
  const selection = useOptionalSelectedSchool();
  const school = selection?.catalogStatus === 'ready' && !selection.loading
    ? selection.selectedSchool?.name
    : null;
  return (
    <SiteShell title="校園">
      <Suspense fallback={<ServiceDirectorySkeleton label="正在載入生活服務…" />}>
        <ServiceDirectory journey="life">
          {school && <p className={styles.school}><CampusIcon name="map" size={20} />{school}</p>}
        </ServiceDirectory>
      </Suspense>
    </SiteShell>
  );
}
