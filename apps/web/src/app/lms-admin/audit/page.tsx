'use client';

import { useMemo } from 'react';
import { RequireAdmin } from '@/components/RequireAdmin';
import { AuditLogWorkspace, type AuditLogSource } from '@/features/lmsAdmin/AuditLogWorkspace';
import type { AuditRow } from '@/features/lmsAdmin/lmsAuditView';
import { getBrowserSupabase } from '@/lib/supabase-browser';

export default function AuditLogsPage() {
  const source = useMemo<AuditLogSource>(
    () => ({
      async loadRows() {
        const { data, error } = await getBrowserSupabase()
          .from('audit_logs')
          .select('id, actor_id, action, entity_type, entity_id, payload, created_at')
          .order('created_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        return (data ?? []) as AuditRow[];
      },
      async loadNames(ids) {
        const { data, error } = await getBrowserSupabase()
          .from('profiles')
          .select('id, display_name')
          .in('id', ids);
        if (error) throw error;
        return (data ?? []) as Array<{ id: string; display_name: string | null }>;
      },
    }),
    [],
  );
  return (
    <RequireAdmin>
      <AuditLogWorkspace source={source} />
    </RequireAdmin>
  );
}
