import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { getDormWorkflowConfig } from '../services/dormitoryCloud';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { AICard, AIButton } from '../ui/aiFirst';
import { DormWorkflow } from '../components/dorm/DormWorkflow';
import { isDormAccessDeniedError } from '@campus/shared/src/dormWorkflow';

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
    retryable?: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const available = capability?.key === capabilityKey ? capability.available : false;
  const retryable = capability?.key === capabilityKey && capability.retryable;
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
            retryable: !isDormAccessDeniedError(error),
          });
      });
    return () => {
      active = false;
    };
  }, [school.id, user?.uid, capabilityKey, attempt]);
  const retry = () => setAttempt((value) => value + 1);
  if (!available) {
    return fallback(retryable ? (
      <AICard>
        <Text>暫時無法確認宿舍輔導員工作台，請確認網路後重試。</Text>
        <AIButton label="重新確認" variant="ghost" onPress={retry} />
      </AICard>
    ) : undefined);
  }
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
