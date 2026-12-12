import type { NavigationAction, NavigationState, Router } from '@react-navigation/native';

/**
 * Older notification, assistant and shortcut actions address 校園 below 助理
 * and 訊息 below 我的. Resolve these two envelopes once, at the school tab
 * boundary, so returning to the primary tab resumes the very same stack.
 */
export function primaryNavigationAction<T extends NavigationAction>(action: T): T {
  if (action.type !== 'NAVIGATE') return action;
  const payload = action.payload as
    | {
        name?: unknown;
        params?: { screen?: unknown; params?: unknown };
      }
    | undefined;
  const screen = payload?.params?.screen;
  if (
    !(payload?.name === '助理' && screen === '校園') &&
    !(payload?.name === '我的' && screen === '訊息')
  )
    return action;
  return {
    ...action,
    payload: { ...payload, name: screen, params: payload.params?.params },
  };
}

export function primaryTabRouter<State extends NavigationState, Action extends NavigationAction>(
  router: Router<State, Action>,
): Partial<Router<State, Action>> {
  return {
    getStateForAction: (state, action, options) =>
      router.getStateForAction(state, primaryNavigationAction(action), options),
  };
}
