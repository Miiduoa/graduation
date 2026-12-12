import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import { clubRosterCsv } from '@campus/shared/src/clubExport';
import { callClubPortal } from './clubPortalService';

export const canManageClub = (view: ClubPortalView) =>
  view.status === 'active' && (view.role === 'owner' || view.role === 'admin');

export async function exportClubDesk(
  uid: string, schoolId: string, groupId: string, current: () => boolean,
) {
  const read = async (page = {}) => {
    const view = await callClubPortal(uid, schoolId, { action: 'read', groupId, ...page });
    if (!current() || view.club?.id !== groupId || (!canManageClub(view) && !view.office)) {
      throw new Error('社團權限已變更，請重新讀取社團資料。');
    }
    if (!Array.isArray(view.members) || !Array.isArray(view.events)) {
      throw new Error('社團名冊仍未完整載入。');
    }
    return view;
  };
  const first = await read();
  const members = [...(first.members ?? [])];
  const events = [...(first.events ?? [])];
  const seen = new Set<string>();
  for (const key of ['memberCursor', 'eventCursor'] as const) {
    let cursor = first[key];
    while (cursor) {
      const index = key + ':' + cursor;
      if (seen.has(index)) throw new Error('名冊仍有資料尚未載入，請重新整理。');
      seen.add(index);
      const next = await read({ [key]: cursor });
      if (next.role !== first.role || next.office !== first.office) throw new Error('社團權限已變更。');
      if (key === 'memberCursor') members.push(...(next.members || []));
      else events.push(...(next.events || []));
      cursor = next[key];
    }
  }
  if (!current()) return;
  const csv = clubRosterCsv({ ...first, members, events });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = first.club!.name + '-名冊與活動.csv';
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
