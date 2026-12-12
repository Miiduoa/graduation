'use client';

import { RequireAdmin } from '@/components/RequireAdmin';
import { PushLogsWorkspace } from './PushLogsWorkspace';

/** 推播發送紀錄與待處理推播（平台管理員）。 */
export default function PushLogsPage() {
  return (
    <RequireAdmin>
      <PushLogsWorkspace />
    </RequireAdmin>
  );
}
