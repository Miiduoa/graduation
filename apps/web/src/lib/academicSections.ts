import { STUDENT_ACADEMIC_SECTIONS } from '@campus/shared/src/academicSections';
import { campusServicePathname } from './campusNavigationLinks';

/** 課務次級導覽：主 Tab／AcademicNav／服務目錄共用同一套名稱（來源：packages/shared）。 */
export const ACADEMIC_SECTIONS = STUDENT_ACADEMIC_SECTIONS.map((section) => ({
  path: section.webPath,
  label: section.label,
})) as ReadonlyArray<{
  readonly path: (typeof STUDENT_ACADEMIC_SECTIONS)[number]['webPath'];
  readonly label: (typeof STUDENT_ACADEMIC_SECTIONS)[number]['label'];
}>;

/** 校方學習平臺入口；各校平臺名稱在選定校園後顯示。 */
export const ACADEMIC_LMS_SECTIONS = [
  { path: '/school-courses', label: '校方課程' },
  { path: '/school-lms', label: '校方作業與教材' },
] as const;

/**
 * 靜宜玩課雲的 nuni 工作區。啟用時取代唯讀的「校方作業與教材」，
 * 讓校方作業在課務導覽只有一個入口。
 */
export const ACADEMIC_TRONCLASS_SECTION = { path: '/tronclass', label: '玩課雲課務' } as const;
export const TRONCLASS_SCHOOL_ID = 'pu';

/** 尚未開通工作區時，課務導覽仍可顯示連接入口。與工作區同一路徑，不會同時出現。 */
export const TRONCLASS_SECTION = { path: '/tronclass', label: '連接 TronClass' } as const;

export type AcademicSectionPath =
  | (typeof ACADEMIC_SECTIONS)[number]['path']
  | (typeof ACADEMIC_LMS_SECTIONS)[number]['path']
  | typeof ACADEMIC_TRONCLASS_SECTION.path
  | '/import';

/**
 * 課務導覽的校方平臺入口。玩課雲工作區只屬於靜宜；選了其他校園時不顯示，
 * 但正在該頁時一定保留，避免目前頁面從導覽消失。
 */
export function academicLmsSections(options: {
  pathname: string;
  tronClassEnabled: boolean;
  schoolLmsEnabled: boolean;
  campus: string | null;
}): ReadonlyArray<{ readonly path: AcademicSectionPath; readonly label: string }> {
  const { pathname, tronClassEnabled, schoolLmsEnabled, campus } = options;
  const tronClassCampus = !campus || campus === 'all' || campus === TRONCLASS_SCHOOL_ID;
  const showTronClass =
    pathname === ACADEMIC_TRONCLASS_SECTION.path || (tronClassEnabled && tronClassCampus);
  const showReadonlyLms =
    schoolLmsEnabled && (!showTronClass || pathname === ACADEMIC_LMS_SECTIONS[1].path);
  return [
    ...(showTronClass ? [ACADEMIC_TRONCLASS_SECTION] : []),
    ACADEMIC_LMS_SECTIONS[0],
    ...(showReadonlyLms ? [ACADEMIC_LMS_SECTIONS[1]] : []),
  ];
}

export function academicNavigationPath(
  pathname: string | null | undefined,
): AcademicSectionPath | null {
  if (!pathname) return null;
  if (campusServicePathname(pathname) === '/clubs') return null;
  if (pathname === '/credit-planner/review') return '/credit-planner';
  if (pathname.startsWith('/school-lms/')) return '/school-lms';
  if (pathname === '/tronclass' || pathname.startsWith('/tronclass/')) return '/tronclass';
  // School course and group workspaces provide their own navigation. Highlighting
  // Google Classroom here would send their return flow to a different account/source.
  if (
    pathname === '/classroom' ||
    pathname.startsWith('/classroom/course/') ||
    pathname === '/classroom/material-bookmarks'
  )
    return '/classroom';
  if (ACADEMIC_SECTIONS.some((section) => section.path === pathname)) {
    return pathname as AcademicSectionPath;
  }
  if (ACADEMIC_LMS_SECTIONS.some((section) => section.path === pathname)) {
    return pathname as AcademicSectionPath;
  }
  if (pathname === '/import') return '/import';
  return null;
}
