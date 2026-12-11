'use client';

import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { ServiceLink, ServiceSection } from './ServiceWorkspace';

export function AllServiceLinks() {
  const params = useSearchParams();
  const search = useCampusNavigationSearch(params);
  return (
    <ServiceSection title="探索校園">
      <ServiceLink href={campusServiceHref('/explore', search)} icon="search">
        探索
      </ServiceLink>
      <ServiceLink href={campusServiceHref('/life', search)}>校園生活</ServiceLink>
      <ServiceLink href={campusServiceHref('/connect', search)} icon="people">
        社群與交流
      </ServiceLink>
    </ServiceSection>
  );
}
