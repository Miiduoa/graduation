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
    /** Whether the school turned the dorm workflow on (R461D when it did not). */
    enabled?: boolean;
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
  const serviceEnabled = capability?.key === capabilityKey ? capability.enabled : undefined;
  const openResidentService = () => onOpen('Dormitory');
  if (available !== true)
    return (
      <>
        {fallback(
          capability?.key !== capabilityKey || !user?.uid ? undefined : failure === 'error' ? (
            // R462D
            <StatePanel
              kind="error"
              title="無法讀取宿舍紀錄"
              rows={[{ label: '資料狀態', value: '目前無法確認最新工單與權限' }]}
              primaryAction={{ label: '重新讀取', onPress: retry }}
            />
          ) : failure !== 'denied' && serviceEnabled === false ? (
            // R461D
            <StatePanel
              kind="unavailable"
              title="本校宿舍服務尚未開通"
              rows={[{ label: '服務狀態', value: '校方尚未啟用此項宿舍工作流程。' }]}
            />
          ) : (
            // R460D: refused by the server, or signed in without a counselor assignment.
            <StatePanel
              kind="unavailable"
              title="沒有此棟工作權限"
              rows={[{ label: '存取狀態', value: '此帳號尚未取得此棟宿舍輔導員授權。' }]}
              primaryAction={{ label: '重新確認權限', onPress: retry }}
            >
              <EntryGroup>
                <EntryRow
                  name="宿舍服務"
                  icon="home-outline"
                  onPress={openResidentService}
                  accessibilityHint="報修、包裹與外宿申請"
                />
              </EntryGroup>
            </StatePanel>
          ),
        )}
      </>
    );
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
