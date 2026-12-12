import React, { useEffect, useState } from 'react';
import { getDormWorkflowConfig } from '../services/dormitoryCloud';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { EntryGroup, EntryRow, StatePanel } from '../ui/kit';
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
  const openResidentService = () => onOpen('Dormitory');
  // Ordinary staff (unassigned, denied or dorm workflow off) keep their own home untouched;
  // only a temporary lookup failure is reported, with a retry (R462D).
  if (!available) {
    return (
      <>
        {fallback(
          retryable ? (
            <StatePanel
              kind="error"
              title="無法讀取宿舍紀錄"
              rows={[{ label: '資料狀態', value: '目前無法確認最新工單與權限' }]}
              primaryAction={{ label: '重新讀取', onPress: retry }}
            />
          ) : undefined,
        )}
      </>
    );
  }
  return (
    <>
      {fallback(
        <>
          <DormWorkflow schoolId={school.id} uid={user?.uid} initialStaff />
          <EntryGroup>
            <EntryRow name="宿舍服務" icon="home-outline" onPress={openResidentService} />
          </EntryGroup>
        </>,
      )}
    </>
  );
}
