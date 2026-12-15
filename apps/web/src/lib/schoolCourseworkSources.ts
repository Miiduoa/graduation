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

/** Banner copy names the enabled source that actually failed. */
export function schoolCourseworkGapCopy(errors: readonly TronClassSyncError[]): string {
  const messages = [...new Set(errors.map(error => error.message.trim()).filter(Boolean))];
  if (messages.length === 1) return withStop(messages[0]);
   if (messages.length > 1) return messages.length + ' 項學校課務尚未完整讀取，請重新整理。';
  const areas = [...new Set(errors.map(error => areaLabel(error.area)))];
  if (areas.length === 1) return `${areas[0]}尚未完整取得。`;
  if (areas.length > 1) return `${areas.join('、')}尚未完整取得。`;
  return '部分學校課務尚未取得。';
}
