import { CommonActions, createNavigationContainerRef } from '@react-navigation/native';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import type { PublicTabName, PublicTabParamList } from './publicShell';

/** Separate from rootNavigationRef — PublicNavigation mounts its own container. */
export const publicNavigationRef = createNavigationContainerRef<PublicTabParamList>();

type PublicReadyListener = () => void;
const readyListeners = new Set<PublicReadyListener>();
let publicReady = false;

export function markPublicNavigationReady() {
  publicReady = true;
  for (const listener of [...readyListeners]) {
    try {
      listener();
    } catch {
      /* readiness adapters must not throw into NavigationContainer */
    }
  }
}

export function markPublicNavigationUnready() {
  publicReady = false;
}

export function subscribePublicNavigationReady(listener: PublicReadyListener) {
  readyListeners.add(listener);
  if (publicReady && publicNavigationRef.isReady()) listener();
  return () => {
    readyListeners.delete(listener);
  };
}

export function isPublicNavigationReady() {
  return publicReady && publicNavigationRef.isReady();
}

/**
 * 通知等外部入口開啟公開頁面時，走與學校殼層相同的分頁（例如行事曆在「課務」），
 * 並保留該分頁首頁作為返回點。根導覽不是公開殼層時（單獨掛載堆疊）直接開啟該頁。
 */
function navigatePublicScreen<Screen extends keyof PreAuthStackParamList>(
  tab: PublicTabName,
  screen: Screen,
  params: PreAuthStackParamList[Screen],
) {
  const root = publicNavigationRef.getRootState();
  if (root?.routeNames.includes(tab)) {
    publicNavigationRef.dispatch(
      CommonActions.navigate({ name: tab, params: { screen, params, initial: false } }),
    );
  } else {
    publicNavigationRef.dispatch(CommonActions.navigate({ name: screen, params }));
  }
}

export function publicNavigatePersonalCalendar(params?: { eventId?: string }) {
  if (!isPublicNavigationReady()) return false;
  navigatePublicScreen('PublicLearn', 'PersonalCalendar', params?.eventId ? { eventId: params.eventId } : undefined);
  return true;
}

export function publicNavigatePersonalTimetable(params: NonNullable<PreAuthStackParamList['PersonalTimetable']>) {
  if (!isPublicNavigationReady()) return false;
  navigatePublicScreen('PublicLearn', 'PersonalTimetable', params);
  return true;
}

export function publicNavigateNuniWorkspace(params: NonNullable<PreAuthStackParamList['NuniWorkspace']>) {
  if (!isPublicNavigationReady()) return false;
  navigatePublicScreen('PublicMe', 'NuniWorkspace', params);
  return true;
}

/** 在目前分頁開啟學校登入：登入完成後學校殼層會停在同一個分頁。 */
export function publicNavigateSchoolLogin() {
  if (!isPublicNavigationReady()) return false;
  publicNavigationRef.dispatch(CommonActions.navigate({ name: 'SSOLogin' }));
  return true;
}
