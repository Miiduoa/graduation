import React, { useEffect, useState } from 'react';
import { getDormWorkflowConfig } from '../services/dormitoryCloud';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { AICard, AIButton } from '../ui/aiFirst';
import { DormWorkflow } from '../components/dorm/DormWorkflow';
import { isDormAccessDeniedError } from '@campus/shared/src/dormWorkflow';
import { DORM_STAFF_ACCESS_STATES } from '@campus/shared/src/dormPackageDesk';
import { StatePanel } from '../ui/kit';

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
    /** 學校尚未開通宿舍工作流程（R461）；已開通但此帳號沒有工作權限則是 R460。 */
    enabled?: boolean;
    /** 讀不到資格時要說明原因：被伺服器拒絕（資格）與暫時讀不到（網路／服務）分開。 */
    failure?: 'denied' | 'error';
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const available = capability?.key === capabilityKey ? capability.available : false;
  const failure = capability?.key === capabilityKey ? capability.failure : undefined;
  const enabled = capability?.key === capabilityKey ? capability.enabled : undefined;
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
            enabled: config.enabled,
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
        {fallback(capability?.key !== capabilityKey || !user?.uid ? undefined : failure === 'error' ? (
          <StatePanel
            kind="error"
            title="無法確認輔導員工作台"
            message="請確認網路後重試。"
            primaryAction={{ label: '重新確認', onPress: retry }}
            testID="dorm-staff-check-failed"
          />
        ) : (() => {
          const state = failure === 'denied' || enabled !== false
            ? DORM_STAFF_ACCESS_STATES.denied
            : DORM_STAFF_ACCESS_STATES.unavailable;
          return (
            <StatePanel
              kind="unavailable"
              title={state.title}
              rows={[state.row]}
              primaryAction={{ label: state.action, onPress: retry }}
              secondaryAction={{
                label: '前往宿舍服務',
                onPress: () => onOpen('Dormitory'),
                accessibilityHint: '需要報修、查包裹或申請外宿，請到宿舍服務',
              }}
              testID="dorm-staff-access"
            />
          );
        })())}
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
