import type { ClubPortalView } from './clubPortal';

/**
 * Figma R562–R565 (club.export): the CSV covers only the roster and events that
 * are already loaded. When either list still has a next page, the export asks
 * first whether to load the rest (R565 名冊仍有資料尚未載入).
 */
export type ClubExportPhase = 'confirm' | 'partial' | 'exporting' | 'done' | 'failed';

export type ClubExportScope = {
  /** Another page of members or events is still on the server. */
  hasMore: boolean;
  members: number;
  events: number;
};

export function clubExportScope(view: ClubPortalView | null | undefined): ClubExportScope {
  return {
    hasMore: !!(view?.memberCursor || view?.eventCursor),
    members: view?.members?.length ?? 0,
    events: view?.events?.length ?? 0,
  };
}

/** The phase to open the export flow in. */
export function initialClubExportPhase(view: ClubPortalView | null | undefined): ClubExportPhase {
  return clubExportScope(view).hasMore ? 'partial' : 'confirm';
}

/** Summary rows shared by the confirm, receipt and failure states. */
export function clubExportSummary(
  view: ClubPortalView | null | undefined,
  schoolName: string,
): { label: string; value: string }[] {
  const scope = clubExportScope(view);
  return [
    { label: '學校', value: schoolName },
    { label: '社團', value: view?.club?.name ?? '' },
    { label: '資料範圍', value: `已載入社員 ${scope.members} 位、活動 ${scope.events} 場` },
    { label: '格式', value: 'CSV' },
  ];
}
