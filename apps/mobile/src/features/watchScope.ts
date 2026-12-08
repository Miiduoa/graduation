import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatchWindow';
import { getAuthInstance, isFirebaseMockMode } from '../firebase';

export type WatchScope = { uid: string; schoolId: string; isCurrent: () => boolean };
export class WatchRuleError extends Error {}

export function assertWatchScope(scope: WatchScope) {
  if (
    !scope.isCurrent() ||
    isFirebaseMockMode() ||
    getAuthInstance().currentUser?.uid !== scope.uid
  )
    throw new WatchRuleError('學校帳號或校園已變更，請重新讀取。');
  const school = lectureWatchSchoolId(scope.schoolId);
  if (!school || !scope.uid || scope.uid.includes('/'))
    throw new WatchRuleError('請先登入學校帳號並選擇校園。');
  return school;
}
