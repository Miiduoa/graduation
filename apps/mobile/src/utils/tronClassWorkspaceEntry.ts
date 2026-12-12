/** Navigation carries an entry intent only; school courses are verified in the workspace. */
export type TronClassWorkspaceParams = {
  tab?: 'attendance';
  /** Opaque, short-lived device intent; a raw course ID is never an entry grant. */
  timetableEntry?: string;
} | undefined;

export function tronClassWorkspaceEntryTab(params: unknown): 'attendance' | 'homework' {
  return params !== null && typeof params === 'object' && !Array.isArray(params) &&
    'tab' in params && params.tab === 'attendance'
    ? 'attendance'
    : 'homework';
}

export function tronClassWorkspaceReturnPath(tab: unknown): string {
  return tab === 'attendance' ? '/tronclass?tab=attendance' : '/tronclass';
}
