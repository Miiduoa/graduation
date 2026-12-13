type ParentStack = {
  canGoBack?: () => boolean;
  goBack?: () => void;
  getState?: () => {
    type?: string;
    history?: ReadonlyArray<{ type: string; key?: string }>;
    routes?: ReadonlyArray<{
      name?: string;
      key?: string;
      state?: { index?: number; routes?: ReadonlyArray<{ name?: string }> };
    }>;
  };
};

function asParentStack(value: unknown): ParentStack | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return value as ParentStack;
}

/** 只在上一頁確實是 MeHome 時顯示返回，兼容分頁及舊版巢狀堆疊。 */
export function meHomePopFromMessages(
  navigation: { getParent?: () => unknown } | null | undefined,
): (() => void) | null {
  const parent = asParentStack(navigation?.getParent?.());
  const state = parent?.getState?.();
  if (!parent || !state?.routes) return null;
  if (state.type === 'tab') {
    const previous = state.history?.filter((item) => item.type === 'route').at(-2);
    const me = state.routes.find((route) => route.name === '我的');
    const stack = me?.state;
    if (!previous?.key || previous.key !== me?.key || stack?.routes?.[stack.index ?? 0]?.name !== 'MeHome') {
      return null;
    }
  } else if (!state.routes.some((route) => route.name === 'MeHome')) return null;
  if (!parent.canGoBack?.() || typeof parent.goBack !== 'function') return null;
  const goBack = parent.goBack;
  return () => goBack();
}
