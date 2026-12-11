/** Navigation carries an entry intent only; school courses are verified in the workspace. */
export type TronClassWorkspaceParams = { tab?: 'attendance' } | undefined;

export function tronClassWorkspaceEntryTab(params: unknown): 'attendance' | 'homework' {
  return params !== null && typeof params === 'object' && !Array.isArray(params) &&
    'tab' in params && params.tab === 'attendance'
    ? 'attendance'
    : 'homework';
}

export function tronClassWorkspaceReturnPath(tab: unknown): string {
  return tab === 'attendance' ? '/tronclass?tab=attendance' : '/tronclass';
}
