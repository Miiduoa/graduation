import { Suspense } from 'react';
import { ExploreExperiences } from '@/components/ExploreExperiences';
import { SiteShell } from '@/components/SiteShell';

export default function ExplorePage() {
  return (
    <SiteShell title="探索" subtitle="點選主題可將問題帶進 nuni，也可以直接開啟校園服務。">
      <Suspense fallback={<p role="status">正在準備探索內容…</p>}>
        <ExploreExperiences />
      </Suspense>
    </SiteShell>
  );
}
