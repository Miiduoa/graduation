'use client';

import { AccountWorkChoices } from '@/components/AccountWorkChoices';
import { SiteShell } from '@/components/SiteShell';

export default function WorkPage() {
  return (
    <SiteShell title="切換工作" showAcademicNavigation={false}>
      <AccountWorkChoices returnPath="/profile/work" />
    </SiteShell>
  );
}
