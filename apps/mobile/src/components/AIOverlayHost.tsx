import React, { useSyncExternalStore } from 'react';
import { Modal } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import { aiOverlay, useAIOverlay } from '../app/useAIOverlay';
import { rootNavigationRef, subscribeSchoolNavigationReady } from '../app/rootNavigation';
import { isPublicNavigationReady, publicNavigationRef, subscribePublicNavigationReady } from '../app/publicNavigation';
import { CampusAssistantScreen } from '../screens/CampusAssistantScreen';

function subscribeNavigationReady(notify: () => void) {
  const school = subscribeSchoolNavigationReady(notify);
  const guest = subscribePublicNavigationReady(notify);
  return () => { school(); guest(); };
}
function navigationOwner() {
  return isPublicNavigationReady() ? 'public' : rootNavigationRef.isReady() ? 'school' : 'none';
}

type OverlayNavigationState = { routeNames: string[]; index?: number; routes?: { state?: unknown }[] };
/**
 * 公開殼層的根是五個分頁；助理只在目前分頁的公開堆疊內開頁（與先前單一公開堆疊相同），
 * 容器的 navigate 也會先交給目前分頁的堆疊處理。尚未掛載的分頁不算可用目的地。
 */
function publicStackState(root: OverlayNavigationState | undefined): OverlayNavigationState | undefined {
  const focused = root?.routes?.[root.index ?? 0]?.state as Partial<OverlayNavigationState> | undefined;
  return focused && Array.isArray(focused.routeNames) ? (focused as OverlayNavigationState) : root;
}

export function AIOverlayHost() {
  const overlay = useAIOverlay();
  const owner = useSyncExternalStore(subscribeNavigationReady, navigationOwner, () => 'none');
  const target = owner === 'public' ? publicNavigationRef : owner === 'school' ? rootNavigationRef : null;
  const stateOf = () => {
    const root = target?.getRootState() as OverlayNavigationState | undefined;
    return owner === 'public' ? publicStackState(root) : root;
  };
  if (!overlay.visible) return null;
  return (
    <Modal visible animationType="slide" onRequestClose={() => aiOverlay.close()}>
      <CampusAssistantScreen
        navigation={{
          goBack: () => aiOverlay.close(),
          ...(target ? {
            getState: stateOf,
            navigate: (name: string, params?: Record<string, unknown>) => {
              if (navigationOwner() !== owner || !target.isReady() ||
                  !stateOf()?.routeNames.some(route => route === name)) {
                throw new Error('Assistant destination is not available');
              }
              target.dispatch(CommonActions.navigate({ name, params }));
              aiOverlay.close();
            },
          } : {}),
        }}
        route={{ name: 'AIChat', params: { prompt: overlay.initialPrompt } }}
      />
    </Modal>
  );
}
