import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { getDormWorkflowConfig } from '../services/dormitoryCloud';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { AICard, AIButton } from '../ui/aiFirst';
import { DormWorkflow } from '../components/dorm/DormWorkflow';
import { DORM_ACCESS_DENIED_COPY, isDormAccessDeniedError } from '@campus/shared/src/dormWorkflow';

/** dorm_staff remains a staff subtype; confirmed service capabilities add to the existing workspace. */
export function DormStaffHome({
  fallback,
  onOpen,
}: {
  fallback: (dormSection?: React.ReactNode) => React.ReactNode;
  onOpen: (route: string) => void;
}) {
  const { school } = useSchool();
  const { user } = useAuth();
  const capabilityKey = JSON.stringify([user?.uid, school.id]);
  const [capability, setCapability] = useState<{
    key: string;
    available: boolean;
    /** 讀不到資格時要說明原因：被伺服器拒絕（資格）與暫時讀不到（網路／服務）分開。 */
    failure?: 'denied' | 'error';
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const available = capability?.key === capabilityKey ? capability.available : false;
  const failure = capability?.key === capabilityKey ? capability.failure : undefined;
  useEffect(() => {
    let active = true;
    setCapability(null);
    if (!user?.uid) {
      setCapability({ key: capabilityKey, available: false });
      return;
    }
    void getDormWorkflowConfig(school.id)
      .then((config) => {
        if (active)
          setCapability({
            key: capabilityKey,
            available: config.enabled && (config.repairs || config.packages),
          });
      })
      .catch((error: unknown) => {
        if (active)
          setCapability({
            key: capabilityKey,
            available: false,
            failure: isDormAccessDeniedError(error) ? 'denied' : 'error',
          });
      });
    return () => {
      active = false;
    };
  }, [school.id, user?.uid, capabilityKey, attempt]);
  const retry = () => setAttempt((value) => value + 1);
  if (available !== true)
    return (
      <>
        {fallback(capability?.key !== capabilityKey || !user?.uid ? undefined : failure === 'denied' ? (
          <AICard title={DORM_ACCESS_DENIED_COPY.staff.title}>
            <Text>{DORM_ACCESS_DENIED_COPY.staff.body}</Text>
            <AIButton label={DORM_ACCESS_DENIED_COPY.recheck} variant="ghost" onPress={retry} />
            <AIButton label="需要服務請到宿舍頁" variant="ghost" onPress={() => onOpen('Dormitory')} />
          </AICard>
        ) : failure === 'error' ? (
          <AICard>
            <Text>暫時無法確認宿舍輔導員工作台，請確認網路後重試。</Text>
            <AIButton label="重新確認" variant="ghost" onPress={retry} />
          </AICard>
        ) : (
          <AICard>
            <Text>此頁供宿舍輔導員使用；你的帳號目前沒有輔導員工作台；需要服務請到宿舍頁。</Text>
            <AIButton label="需要服務請到宿舍頁" onPress={() => onOpen('Dormitory')} />
          </AICard>
        ))}
      </>
    );
  return (
    <>
      {fallback(
        <>
          <DormWorkflow schoolId={school.id} uid={user?.uid} initialStaff />
          <AICard>
            <AIButton label="宿舍服務" onPress={() => onOpen('Dormitory')} />
          </AICard>
        </>,
      )}
    </>
  );
}
