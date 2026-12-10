import { Suspense } from 'react';
import { ExploreExperiences, ExploreExperiencesSkeleton } from '@/components/ExploreExperiences';
import { SiteShell } from '@/components/SiteShell';

export default function ExplorePage() {
  return (
    <SiteShell title="探索">
      <Suspense fallback={<ExploreExperiencesSkeleton />}>
        <ExploreExperiences />
      </Suspense>
    </SiteShell>
  );
}
