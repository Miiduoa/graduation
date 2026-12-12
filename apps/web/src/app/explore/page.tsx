import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ExploreExperiences, ExploreExperiencesSkeleton } from '@/components/ExploreExperiences';
import { SiteShell } from '@/components/SiteShell';

export const metadata: Metadata = { title: '探索' };

export default function ExplorePage() {
  return (
    <SiteShell title="探索">
      <Suspense fallback={<ExploreExperiencesSkeleton />}>
        <ExploreExperiences />
      </Suspense>
    </SiteShell>
  );
}
