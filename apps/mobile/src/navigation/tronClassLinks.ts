import { safeNavigate } from '../utils/safeNavigate';

/** A course, or one homework in it, to open in the TronClass workspace. */
export type TronClassWorkspaceTarget = { courseId: number; homeworkId?: number };

function positiveId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/**
 * Route params come from other screens and links: anything but positive safe
 * integers is ignored, and the workspace then opens on its front page.
 */
export function tronClassWorkspaceTarget(params: unknown): TronClassWorkspaceTarget | null {
  if (!params || typeof params !== 'object') return null;
  const { courseId, homeworkId } = params as Record<string, unknown>;
  const course = positiveId(courseId);
  if (!course) return null;
  if (homeworkId === undefined) return { courseId: course };
  const homework = positiveId(homeworkId);
  return homework ? { courseId: course, homeworkId: homework } : null;
}

/**
 * Opens the TronClass workspace from any tab. With a target, the workspace
 * selects that course and opens the homework once the connection is ready.
 */
export function openTronClassWorkspace(
  navigation: Parameters<typeof safeNavigate>[0],
  target?: TronClassWorkspaceTarget,
): boolean {
  return safeNavigate(navigation, 'TronClassWorkspace', tronClassWorkspaceTarget(target) ?? undefined, {
    crossTabInitialRoute: 'destination',
    fallbackMessage: '「玩課雲課務」目前無法開啟，請返回後再試一次。',
  });
}
