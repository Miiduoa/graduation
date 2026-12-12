'use client';

import { Suspense } from 'react';
import { AssignmentsPage } from '@/features/assignments/AssignmentsPage';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AssignmentsPage />
    </Suspense>
  );
}
