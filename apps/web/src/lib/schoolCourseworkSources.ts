import type { TronClassSyncError } from './tronClassIntegrationTypes';

function areaLabel(area: TronClassSyncError['area']): string {
  switch (area) {
    case 'courses':
      return '課程清單';
    case 'homework':
      return '作業';
    case 'announcements':
      return '公告';
    case 'materials':
      return '教材';
    default: {
      const unseen: never = area;
      return unseen;
    }
  }
}

function withStop(message: string): string {
  return message.endsWith('。') ? message : `${message}。`;
}

function isCurrentScope(error: TronClassSyncError): boolean {
  return error.courseScope !== 'past' && error.courseScope !== 'non_course';
}

function isCountedKind(error: TronClassSyncError): boolean {
  return error.kind !== 'unsupported';
}

function isSiteWide(error: TronClassSyncError): boolean {
  return error.courseId === null || error.area === 'courses';
}

function isBudgetProgress(error: TronClassSyncError): boolean {
  return error.courseId === null && /^已讀 \d+／共 \d+ 門/.test(error.message);
}

/** Failures the courses tab should surface: site-wide sources, or current-term course reads. */
export function schoolCourseworkNoticeErrors(
  errors: readonly TronClassSyncError[],
): TronClassSyncError[] {
  return errors.filter((error) => {
    if (isBudgetProgress(error)) return false;
    if (isSiteWide(error)) return Boolean(error.message.trim());
    if (!isCurrentScope(error) || !isCountedKind(error)) return false;
    return error.kind === 'transient' || error.kind === undefined;
  });
}

function homeworkCourseErrors(errors: readonly TronClassSyncError[]): TronClassSyncError[] {
  const seen = new Set<number>();
  const result: TronClassSyncError[] = [];
  for (const error of schoolCourseworkNoticeErrors(errors)) {
    if (error.area !== 'homework' || error.courseId === null) continue;
    if (seen.has(error.courseId)) continue;
    seen.add(error.courseId);
    result.push(error);
  }
  return result;
}

export function schoolCourseworkHomeworkDetails(errors: readonly TronClassSyncError[]): {
  labels: string[];
  extra: number;
} {
  const names = homeworkCourseErrors(errors).map(
    (error) => error.courseName?.trim() || error.message.trim(),
  );
  return { labels: names.slice(0, 5), extra: Math.max(0, names.length - 5) };
}

/** Banner copy names the enabled source that actually failed. */
export function schoolCourseworkGapCopy(errors: readonly TronClassSyncError[]): string {
  const visible = schoolCourseworkNoticeErrors(errors);
  if (visible.length === 0) return '';

  const siteMessages = [
    ...new Set(
      visible
        .filter(
          (error) =>
            isSiteWide(error) || (error.area === 'announcements' && error.courseId === null),
        )
        .map((error) => error.message.trim())
        .filter(Boolean),
    ),
  ];
  const homework = homeworkCourseErrors(visible);
  const other = visible.filter(
    (error) =>
      !isSiteWide(error) &&
      error.area !== 'homework' &&
      !(error.area === 'announcements' && error.courseId === null),
  );

  const parts: string[] = siteMessages.map(withStop);
  if (homework.length === 1) {
    const name = homework[0].courseName?.trim();
    parts.push(withStop(name ? `${name}的作業暫時讀不到` : homework[0].message));
  } else if (homework.length > 1) {
    parts.push(`有 ${homework.length} 門課的作業暫時讀不到，請重試。`);
  }
  if (other.length) {
    const messages = [...new Set(other.map((error) => error.message.trim()).filter(Boolean))];
    if (messages.length) parts.push(messages.map(withStop).join(''));
    else {
      const areas = [...new Set(other.map((error) => areaLabel(error.area)))];
      parts.push(withStop(`${areas.join('、')}尚未完整取得`));
    }
  }
  if (parts.length > 1) return `${parts.length} 項學校課務尚未完整讀取，請重新整理。`;
  if (parts.length === 1) return parts[0];
  const areas = [...new Set(visible.map((error) => areaLabel(error.area)))];
  if (areas.length === 1) return `${areas[0]}尚未完整取得。`;
  if (areas.length > 1) return `${areas.join('、')}尚未完整取得。`;
  return '';
}
