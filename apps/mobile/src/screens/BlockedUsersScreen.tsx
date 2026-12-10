import React from 'react';
import { AIDetailScreen, AIEmptyState } from '../ui/aiFirst';
import { useAuth } from '../state/auth';
import { BlockedUsersList, BlockedUsersStatus } from '../components/BlockedUsersList';

type Props = { navigation?: { goBack?: () => void } };

/** 設定 →「已封鎖的對象」：列出自己封鎖的人，並可逐一移除封鎖。 */
export function BlockedUsersScreen({ navigation }: Props) {
  const auth = useAuth();
  const uid = auth.user?.uid ?? '';
  return (
    <AIDetailScreen
      testID="blocked-users-screen"
      title="已封鎖的對象"
      onBack={() => navigation?.goBack?.()}
    >
      {auth.loading ? (
        <BlockedUsersStatus text="正在確認登入狀態…" />
      ) : !uid ? (
        <AIEmptyState title="登入後才能查看封鎖名單" />
      ) : (
        <BlockedUsersList key={uid} myUid={uid} />
      )}
    </AIDetailScreen>
  );
}

export default BlockedUsersScreen;
