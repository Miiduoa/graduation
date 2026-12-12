'use client';

import { RequireAdmin } from '@/components/RequireAdmin';
import { RoleMatrixWorkspace } from './RoleMatrixWorkspace';

export default function RoleMatrixPage() {
  return (
    <RequireAdmin>
      <RoleMatrixWorkspace />
    </RequireAdmin>
  );
}
