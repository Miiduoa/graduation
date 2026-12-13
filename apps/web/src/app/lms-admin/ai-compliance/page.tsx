'use client';

import { useMemo } from 'react';

import { RequireAdmin } from '@/components/RequireAdmin';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import {
  DataPolicyPanel,
  type DataPolicy,
  type DataPolicyClient,
  type UsageRow,
} from './DataPolicyPanel';

function browserDataPolicyClient(): DataPolicyClient {
  return {
    async readPolicy() {
      const { data, error } = await getBrowserSupabase()
        .from('ai_compliance_policies')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();
      return { data: (data ?? null) as DataPolicy | null, error };
    },
    async readUsage() {
      const { data, error } = await getBrowserSupabase().rpc('admin_ai_quota_overview');
      return { data: (data ?? null) as UsageRow[] | null, error };
    },
    async savePolicy(input) {
      // .select() returns the updated row; an empty result means RLS or a missing row blocked the write.
      const { data, error } = await getBrowserSupabase()
        .from('ai_compliance_policies')
        .update(input)
        .eq('id', 'default')
        .select('updated_at')
        .maybeSingle();
      return { data: (data ?? null) as { updated_at: string } | null, error };
    },
    async purgeExpired() {
      const { data, error } = await getBrowserSupabase().rpc('admin_purge_expired_ai');
      return { data, error };
    },
  };
}

export default function AiCompliancePage() {
  const client = useMemo(() => browserDataPolicyClient(), []);
  return (
    <RequireAdmin>
      <DataPolicyPanel client={client} />
    </RequireAdmin>
  );
}
