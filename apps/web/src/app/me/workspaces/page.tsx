'use client';

import { AccountWorkChoices } from '@/components/AccountWorkChoices';
import { SiteShell } from '@/components/SiteShell';

/** Both entry points read the same verified teaching, store and school memberships. */
export default function WorkspacesPage() {
  return (
    <SiteShell title="切換工作" showAcademicNavigation={false}>
      <AccountWorkChoices returnPath="/me/workspaces" />
    </SiteShell>
  );
}
